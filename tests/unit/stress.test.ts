import { describe, expect, it } from 'vitest';
import type { FixedPlane, FixedSpectrum } from '../../src/engine/fixed.ts';
import { cHeader, exportConvolution, exportFourier } from '../../src/engine/export.ts';
import { SWEEP_BITS, runConvolution, runEdges, runFourier, sweeper } from '../../src/engine/pipeline.ts';
import { type Plane, plane } from '../../src/engine/plane.ts';
import { DEFAULTS, type State, parseCustom, settings } from '../../src/state.ts';

const N = 32;
const image = (at: (x: number, y: number) => number): Plane => plane(N, N, Float64Array.from({ length: N * N }, (_, i) => at(i % N, Math.floor(i / N))));
let seed = 1;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const IMAGES: Record<string, Plane> = {
  black: image(() => 0),
  white: image(() => 255),
  'flat grey': image(() => 128),
  'black and white noise': image(() => (random() < 0.5 ? 0 : 255)),
  noise: image(() => Math.floor(random() * 256)),
  checkerboard: image((x, y) => ((x + y) % 2) * 255),
  'one white pixel': image((x, y) => (x === 9 && y === 20 ? 255 : 0)),
};
const custom = (size: number, at: (i: number) => number) => Array.from({ length: size * size }, (_, i) => at(i)).join(' ');
const KERNELS: Record<string, Partial<State>> = {
  zero: { kernel: 'custom', custom: custom(3, () => 0) },
  'as large as it goes': { kernel: 'custom', custom: custom(7, () => 1000) },
  'all negative': { kernel: 'custom', custom: custom(7, () => -1000) },
  'alternating signs': { kernel: 'custom', custom: custom(5, (i) => (i % 2 ? -1000 : 1000)) },
  tiny: { kernel: 'custom', custom: custom(3, () => 1e-9) },
  'large beside tiny': { kernel: 'custom', custom: custom(3, (i) => (i === 4 ? 1000 : 1e-6)) },
  'widest blur': { kernel: 'gauss', sigma: 3 },
  'narrowest blur': { kernel: 'gauss', sigma: 0.4 },
};

/** Whole codes that fit their word. */
function sound(p: Pick<FixedPlane, 'data' | 'bits' | 'signed'>) {
  const [lo, hi] = p.signed ? [-(2 ** (p.bits - 1)), 2 ** (p.bits - 1) - 1] : [0, 2 ** p.bits - 1];
  return p.data.every((v) => Number.isInteger(v) && v >= lo && v <= hi);
}
const bins = (s: FixedSpectrum) => [s.re, s.im].every((data) => sound({ data, bits: s.bits, signed: true }));
const finite = (p: Plane) => p.data.every(Number.isFinite);

describe.each(Object.entries(IMAGES))('unusual input: %s', (_, img) => {
  it.each(Object.entries(KERNELS))('any word length survives a kernel that is %s', (_, patch) => {
    if (patch.custom) expect(parseCustom(patch.custom)).not.toBeNull();
    for (const bits of SWEEP_BITS) for (const split of [0, 1]) {
      const s = { ...DEFAULTS, ...patch, bits, split, coef: bits % 3 ? 0 : 30 - bits, rounding: (['nearest', 'even', 'truncate'] as const)[bits % 3], border: (['mirror', 'zero', 'wrap', 'replicate'] as const)[bits % 4] };
      const { fixed, float, real, error } = runConvolution(img, settings(s));
      expect(sound(fixed.out) && finite(float) && finite(real)).toBe(true);
      for (const run of [fixed.first, fixed]) if (run) {
        expect(run.accumulatorBits).toBeLessThanOrEqual(53); // or the sums would not be exact
        expect(run.sum.data.every((v) => Number.isInteger(v) && Math.abs(v) < 2 ** (run.accumulatorBits - 1))).toBe(true);
      }
      expect(error.psnr).not.toBeNaN();
      expect(cHeader(exportConvolution(img, settings(s), 5, 5), '')).not.toMatch(/NaN|Infinity|undefined|e[-+]\d/);
    }
  });

  it('any word length survives the edge path', () => {
    for (const bits of SWEEP_BITS) for (const size of ['root', 'sum', 'mix'] as const) for (const [smooth, low, high] of [[0, 0, 0], [3, 0, 60], [1.4, 60, 60]]) {
      const { fixed, float, error } = runEdges(img, settings({ ...DEFAULTS, bits, size, smooth, low, high, gradient: (['sobel', 'prewitt', 'scharr'] as const)[bits % 3] }));
      expect(sound(fixed.code) && finite(float.mag) && finite(fixed.mag)).toBe(true);
      expect(error.psnr).not.toBeNaN();
    }
  });

  it('any word length survives the Fourier path', () => {
    for (const bits of SWEEP_BITS) for (const scaling of ['half', 'block', 'guard', 'none'] as const) for (const centre of ['none', 'mid', 'mean'] as const) {
      const s = settings({ ...DEFAULTS, bits, scaling, centre, filter: (['none', 'low', 'high', 'band'] as const)[bits % 4], shape: (['ideal', 'gauss', 'butter'] as const)[bits % 3], cutoff: bits % 2 ? 0.01 : 0.5 });
      const r = runFourier(img, s);
      expect([r.words, r.fixedSpectrum, r.back, r.out].every(bins) && finite(r.float) && finite(r.fixed)).toBe(true);
      expect(r.error.psnr).not.toBeNaN();
      expect(cHeader(exportFourier(img, s, 0), '')).not.toMatch(/NaN|Infinity|undefined|e[-+]\d/);
    }
  });

  it('the sweep and its predictions hold no NaN', () => {
    const run = sweeper(img, settings(DEFAULTS));
    for (const bits of [6, 15, 24]) {
      const { predicted, ...row } = run(bits);
      expect([...Object.values(row), ...Object.values(predicted)].some(Number.isNaN)).toBe(false);
    }
  });
});

describe('flat images', () => {
  it.each(['black', 'white', 'flat grey'])('%s has no edges, and stays flat after a blur and a whole FFT', (name) => {
    const img = IMAGES[name];
    const value = img.data[0];
    for (const bits of SWEEP_BITS) {
      const s = settings({ ...DEFAULTS, bits, low: 0, high: 0, filter: 'low' });
      const e = runEdges(img, s);
      expect([e.agreement.both, e.agreement.onlyFixed, e.agreement.onlyFloat]).toEqual([0, 0, 0]);
      const c = runConvolution(img, s);
      expect(new Set(c.real.data).size).toBe(1);
      expect(c.float.data[0]).toBeCloseTo(value, 9);
      expect(runFourier(img, settings({ ...DEFAULTS, bits, centre: 'mean' })).fixed.data.every((v) => v === value || bits < 9)).toBe(true);
    }
  });
});
