/** Measure every stage at every word length on every image. Writes results/*.csv. Run: npm run results */
import { readFileSync, writeFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { testChart, zonePlate } from '../src/engine/images.ts';
import { type SweepRow, SWEEP_BITS, bitsFor, sweeper } from '../src/engine/pipeline.ts';
import { plane } from '../src/engine/plane.ts';
import { DEFAULTS, type State, settings } from '../src/state.ts';

const IMAGES = ['camera', 'coins', 'brick', 'chart', 'zone'];
const load = (name: string) => name === 'chart' ? testChart() : name === 'zone' ? zonePlate()
  : plane(256, 256, Float64Array.from(readFileSync(new URL(`../public/images/${name}.gray`, import.meta.url))));

if (!isMainThread) {
  const { image, filter } = workerData as { image: string; filter: State['filter'] };
  const run = sweeper(load(image), settings({ ...DEFAULTS, filter }));
  parentPort!.postMessage(SWEEP_BITS.map(run));
} else {
  const sweep = (image: string, filter: State['filter']) => new Promise<SweepRow[]>((done, fail) => {
    new Worker(new URL(import.meta.url), { workerData: { image, filter } }).once('message', done).once('error', fail);
  });
  const f = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : 'exact');
  const all = await Promise.all(IMAGES.flatMap((image) => (['low', 'high'] as const).map(async (filter) => ({ image, filter, rows: await sweep(image, filter) }))));
  const words = ['image,bits,conv_psnr_db,gradient_psnr_db,edge_pixels_differ,edge_pixels_total'];
  const fft = ['image,filter,bits,fft_half_psnr_db,fft_block_psnr_db'];
  for (const { image, filter, rows } of all) {
    for (const r of rows) {
      if (filter === 'low') words.push([image, r.bits, f(r.conv), f(r.gradient), r.edgesDiffer, r.edgesTotal].join(','));
      fft.push([image, filter, r.bits, f(r.fftHalf), f(r.fftBlock)].join(','));
    }
    const need = (k: 'conv' | 'gradient' | 'fftBlock' | 'fftHalf') => bitsFor(rows, k, 50);
    console.log(image.padEnd(7), filter.padEnd(5), 'bits for 50 dB: convolution', need('conv'), '| gradient', need('gradient'), '| FFT half', need('fftHalf'), '| FFT block', need('fftBlock'));
  }
  writeFileSync(new URL('../results/word-length.csv', import.meta.url), words.join('\n') + '\n');
  writeFileSync(new URL('../results/fft-scaling.csv', import.meta.url), fft.join('\n') + '\n');
}
