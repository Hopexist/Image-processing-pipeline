/** Measure every stage at every word length on every image. Writes results/*.csv. Run: npm run results */
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import type { Centre, Scaling } from '../src/engine/fixed.ts';
import { testChart, zonePlate } from '../src/engine/images.ts';
import { type LimitCell, MAP_BITS, SWEEP_BITS, type SweepRow, bitsFor, fourierSweeper, limiter, runConvolution, runEdges, sweeper } from '../src/engine/pipeline.ts';
import { factorise, multiplications } from '../src/engine/kernels.ts';
import { plane } from '../src/engine/plane.ts';
import { DEFAULTS, type State, settings } from '../src/state.ts';

const IMAGES = ['camera', 'coins', 'brick', 'chart', 'zone'];
const FILTERS = ['low', 'high'] as const;
const CENTRES: Centre[] = ['none', 'mid', 'mean'];
const SCALINGS: Scaling[] = ['half', 'block', 'guard'];
const SIZES = ['root', 'sum', 'mix'] as const;
const SPLIT = ['gauss', 'box', 'sobelx'] as const;
const load = (name: string) => name === 'chart' ? testChart() : name === 'zone' ? zonePlate()
  : plane(256, 256, Float64Array.from(readFileSync(new URL(`../public/images/${name}.gray`, import.meta.url))));

/** Each task runs in a worker, by name, and returns plain data. */
const tasks = {
  words: ({ image }: { image: string }): SweepRow[] => SWEEP_BITS.map(sweeper(load(image), settings(DEFAULTS))),
  /** One list of PSNR by word length for each scaling. */
  fourier: ({ image, ...patch }: { image: string } & Partial<State>): number[][] => {
    const run = fourierSweeper(load(image), settings({ ...DEFAULTS, ...patch, image: DEFAULTS.image }));
    return SCALINGS.map((scaling) => SWEEP_BITS.map((bits) => run(bits, scaling)));
  },
  /** PSNR by word length, in one pass and in two. */
  split: ({ image, kernel }: { image: string; kernel: State['kernel'] }): number[][] => {
    const img = load(image);
    return [0, 1].map((split) => SWEEP_BITS.map((bits) => runConvolution(img, settings({ ...DEFAULTS, kernel, split, bits })).error.psnr));
  },
  /** The gradient and the edges at each word length, for one way to get the size of the gradient. */
  sizes: ({ image, size }: { image: string; size: State['size'] }) => {
    const img = load(image);
    return SWEEP_BITS.map((bits) => {
      const { error, agreement } = runEdges(img, settings({ ...DEFAULTS, size, bits }));
      return { bits, psnr: error.psnr, ...agreement };
    });
  },
  limits: ({ image, coef, ...patch }: { image: string; coef: number } & Partial<State>): LimitCell[] => {
    const run = limiter(load(image), settings({ ...DEFAULTS, ...patch, image: DEFAULTS.image }));
    return MAP_BITS.map((bits) => run(bits, coef));
  },
};
type Tasks = typeof tasks;

if (!isMainThread) {
  parentPort!.on('message', ({ name, input }: { name: keyof Tasks; input: never }) => parentPort!.postMessage(tasks[name](input)));
} else {
  const idle = Array.from({ length: availableParallelism() }, () => new Worker(new URL(import.meta.url), { workerData }));
  const all = [...idle];
  const queue: (() => void)[] = [];
  const run = async <K extends keyof Tasks>(name: K, input: Parameters<Tasks[K]>[0]): Promise<ReturnType<Tasks[K]>> => {
    if (!idle.length) await new Promise<void>((go) => queue.push(go));
    const worker = idle.pop()!;
    const out = await new Promise<ReturnType<Tasks[K]>>((done, fail) => {
      worker.removeAllListeners().once('message', done).once('error', fail);
      worker.postMessage({ name, input });
    });
    idle.push(worker);
    queue.shift()?.();
    return out;
  };
  const f = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : 'exact');
  const write = (file: string, lines: string[]) => writeFileSync(new URL(`../results/${file}`, import.meta.url), lines.join('\n') + '\n');
  /** Shortest word that reaches 50 dB, given a PSNR per word length. */
  const need = (psnr: number[]) => bitsFor(SWEEP_BITS.map((bits, i) => ({ bits, fftHalf: psnr[i] })), 'fftHalf', 50);

  const [sweeps, sizes, splits, fouriers, limits] = await Promise.all([
    Promise.all(IMAGES.map((image) => run('words', { image }))),
    Promise.all(IMAGES.flatMap((image) => SIZES.map(async (size) => ({ image, size, rows: await run('sizes', { image, size }) })))),
    Promise.all(IMAGES.flatMap((image) => SPLIT.map(async (kernel) => ({ image, kernel, psnr: await run('split', { image, kernel }) })))),
    Promise.all(IMAGES.flatMap((image) => FILTERS.flatMap((filter) => CENTRES.map(async (centre) => ({ image, filter, centre, psnr: await run('fourier', { image: image as State['image'], filter, centre }) }))))),
    // Plain halving, and the best of the FFTs above.
    Promise.all(IMAGES.flatMap((image) => MAP_BITS.map(async (coef) => ({
      image,
      plain: await run('limits', { image: image as State['image'], coef }),
      best: await run('limits', { image: image as State['image'], coef, scaling: 'guard', centre: 'mean' }),
    })))),
  ]);
  for (const w of all) void w.terminate();

  write('word-length.csv', ['image,bits,conv_psnr_db,gradient_psnr_db,edge_pixels_differ,edge_pixels_total',
    ...IMAGES.flatMap((image, i) => sweeps[i].map((r) => [image, r.bits, f(r.conv), f(r.gradient), r.edgesDiffer, r.edgesTotal].join(',')))]);
  IMAGES.forEach((image, i) => console.log(image.padEnd(7), 'bits for 50 dB: convolution', bitsFor(sweeps[i], 'conv', 50), '| gradient', bitsFor(sweeps[i], 'gradient', 50)));

  const ops = ['conv', 'gradient', 'fftHalf', 'fftBlock', 'fftGuard'] as const;
  write('predicted-noise.csv', ['image,bits,' + ['conv', 'gradient', 'fft_half', 'fft_block', 'fft_guard'].map((o) => `${o}_measured_db,${o}_model_db`).join(','),
    ...IMAGES.flatMap((image, i) => sweeps[i].map((r) => [image, r.bits, ...ops.flatMap((o) => [f(r[o]), f(r.predicted[o]!)])].join(',')))]);
  write('fft-scaling.csv', ['image,filter,subtract,bits,fft_half_psnr_db,fft_block_psnr_db,fft_guard_psnr_db',
    ...fouriers.flatMap(({ image, filter, centre, psnr }) => SWEEP_BITS.map((bits, b) => [image, filter, centre, bits, ...psnr.map((p) => f(p[b]))].join(',')))]);
  write('gradient-size.csv', ['image,size,bits,gradient_psnr_db,edge_pixels_both,edge_pixels_missed,edge_pixels_added',
    ...sizes.flatMap(({ image, size, rows }) => rows.map((r) => [image, size, r.bits, f(r.psnr), r.both, r.onlyFloat, r.onlyFixed].join(',')))]);
  for (const { image, size, rows } of sizes) console.log(image.padEnd(7), size.padEnd(4), ...[8, 10, 12, 16, 24].map((b) => rows[b - 6]).map((r) => `| ${r.bits} bits ${f(r.psnr)} dB, missed ${r.onlyFloat}, added ${r.onlyFixed}, of ${r.both + r.onlyFloat}`));
  const count = (kernel: State['kernel']) => {
    const whole = settings({ ...DEFAULTS, kernel }).kernel;
    const { row, col } = factorise(whole)!;
    return [multiplications(whole), multiplications(row) + multiplications(col)];
  };
  write('separable.csv', ['image,kernel,bits,one_pass_psnr_db,two_pass_psnr_db,one_pass_multiplications,two_pass_multiplications',
    ...splits.flatMap(({ image, kernel, psnr }) => SWEEP_BITS.map((bits, i) => [image, kernel, bits, f(psnr[0][i]), f(psnr[1][i]), ...count(kernel)].join(',')))]);
  for (const { image, kernel, psnr } of splits) console.log(image.padEnd(7), kernel.padEnd(6), 'multiplications', count(kernel).join(' to '), '| bits for 50 dB', psnr.map(need).join(' to '), '| dB at 16', psnr.map((p) => f(p[10])).join(' to '));
  write('coefficient-length.csv', ['image,data_bits,coef_bits,conv_psnr_db,fft_half_psnr_db,fft_guard_mean_psnr_db',
    ...limits.flatMap(({ image, plain, best }) => plain.map((p, i) => [image, p.bits, p.coef, f(p.conv), f(p.fft), f(best[i].fft)].join(',')))]);
  for (const { image, filter, centre, psnr } of fouriers) {
    console.log(image.padEnd(7), filter.padEnd(5), centre.padEnd(5), ...SCALINGS.map((s, i) => `| ${s} ${String(need(psnr[i])).padEnd(2)} bits, ${f(psnr[i][10])} dB at 16`));
  }
}
