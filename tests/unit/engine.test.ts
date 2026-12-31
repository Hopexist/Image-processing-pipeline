import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { convolve } from '../../src/engine/convolve.ts';
import { TAN_22_5, type GradientSize, canny, fixedEdges, floatEdges, sector, vectorSize } from '../../src/engine/edges.ts';
import { convolveFft, fft2, ifft2, radialFilter } from '../../src/engine/fft.ts';
import { type FixedPlane, encodeKernel, fixedConvolve, fixedTransform, isqrt, pixels, pixelsToWords, shiftRound, spectrumScale, toReal } from '../../src/engine/fixed.ts';
import { testChart, zonePlate } from '../../src/engine/images.ts';
import { FIXED_KERNELS, GRADIENTS, factorise, gaussian, multiplications } from '../../src/engine/kernels.ts';
import { compare, describeImage } from '../../src/engine/metrics.ts';
import { convolutionNoise, fourierNoise, gradientNoise, separableNoise } from '../../src/engine/noise.ts';
import { runConvolution, runEdges, runFourier, runReport, sweeper } from '../../src/engine/pipeline.ts';
import { type Border, type Plane, borderIndex, plane } from '../../src/engine/plane.ts';
import { DEFAULTS, settings } from '../../src/state.ts';
import ref from './reference.json';

const photo = (name: string): Plane => plane(256, 256, Float64Array.from(readFileSync(new URL(`../../public/images/${name}.gray`, import.meta.url))));
const image = plane(ref.image.w, ref.image.h, Float64Array.from(ref.image.data));
const field = plane(ref.fft.w, ref.fft.h, Float64Array.from(ref.fft.data));
const worst = (a: ArrayLike<number>, b: ArrayLike<number>) => Array.from(a).reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0);

describe('convolution', () => {
  it.each(ref.conv)('matches scipy: $kernel, $border border', (c) => {
    expect(worst(convolve(image, c, c.border as Border).data, c.out)).toBeLessThan(1e-10);
  });

  it('is convolution, not correlation: an impulse returns the kernel unflipped', () => {
    const p = plane(5, 5);
    p.data[12] = 1;
    const c = Array.from({ length: 9 }, (_, i) => i + 1);
    const out = convolve(p, { size: 3, c }, 'zero');
    expect([6, 7, 8, 11, 12, 13, 16, 17, 18].map((i) => out.data[i])).toEqual(c);
  });

  it('gives the same result through the FFT, for every border', () => {
    for (const border of ['zero', 'replicate', 'mirror', 'wrap'] as Border[]) {
      for (const k of [gaussian(1.4), FIXED_KERNELS.emboss, FIXED_KERNELS.motion]) {
        expect(worst(convolve(image, k, border).data, convolveFft(image, k, border).data)).toBeLessThan(1e-9);
      }
    }
  });

  it('maps every border index into the image, even for a filter wider than it', () => {
    for (const n of [1, 2, 5]) for (let i = -12; i < 17; i++) for (const b of ['replicate', 'mirror', 'wrap'] as Border[]) {
      const k = borderIndex(i, n, b);
      expect(k >= 0 && k < n).toBe(true);
    }
  });
});

describe('FFT', () => {
  it('matches numpy', () => {
    const s = fft2(field);
    expect(worst(s.re, ref.fft.re)).toBeLessThan(1e-9);
    expect(worst(s.im, ref.fft.im)).toBeLessThan(1e-9);
  });

  it('returns the image after a round trip, and keeps energy (Parseval)', () => {
    const p = photo('camera');
    const s = fft2(p);
    expect(worst(ifft2(s).re, p.data)).toBeLessThan(1e-10);
    const spatial = p.data.reduce((a, v) => a + v * v, 0);
    const spectral = s.re.reduce((a, v, i) => a + v * v + s.im[i] ** 2, 0) / p.data.length;
    expect(spectral / spatial).toBeCloseTo(1, 12);
  });

  it('refuses sides that are not a power of two', () => {
    expect(() => fft2(plane(6, 8))).toThrow(/power-of-two/);
  });

  it('low and high pass gains add to one, and DC survives a low pass', () => {
    for (const shape of ['ideal', 'gauss', 'butter'] as const) {
      const lo = radialFilter(16, 16, 'low', shape, 0.2, 0);
      const hi = radialFilter(16, 16, 'high', shape, 0.2, 0);
      expect(lo[0]).toBe(1);
      expect(worst(lo.map((v, i) => v + hi[i]), Array(256).fill(1))).toBeLessThan(1e-12);
    }
  });
});

describe('Canny', () => {
  it.each(ref.canny)('matches OpenCV pixel for pixel on $image', (c) => {
    const p = photo(c.image);
    const gx = convolve(p, GRADIENTS.sobel.x, 'mirror');
    const gy = convolve(p, GRADIENTS.sobel.y, 'mirror');
    const mag = plane(256, 256, gx.data.map((v, i) => Math.sqrt(v * v + gy.data[i] ** 2)));
    const got = canny(gx, gy, mag, c.low, c.high, 13573, 2 ** 15); // OpenCV's tan(22.5°)
    const want = new Uint8Array(65536);
    for (let i = 0; i < c.runs.length; i += 2) want.fill(1, c.runs[i], c.runs[i + 1]);
    expect(got.reduce((n, v) => n + (v >= 3 ? 1 : 0), 0)).toBe(c.count);
    expect(got.every((v, i) => v >= 3 === (want[i] === 1))).toBe(true);
  });

  it('points gradients at the brighter side, in grey levels per pixel', () => {
    const ramp = plane(8, 8, Float64Array.from({ length: 64 }, (_, i) => (i % 8) * 5));
    for (const gradient of ['sobel', 'prewitt', 'scharr'] as const) {
      const e = floatEdges(ramp, { gradient, sigma: 0, low: 1, high: 2, size: 'root', border: 'replicate' });
      expect(e.gx.data[27]).toBeCloseTo(5, 12);
      expect(e.gy.data[27]).toBeCloseTo(0, 12);
    }
  });

  it('finds the same edges after adding a constant, also where two pixels tie', () => {
    // Only the last bits of the doubles change. They used to decide the ties on the test chart.
    const o = { gradient: 'sobel', sigma: 1.4, low: 3, high: 8, size: 'root', border: 'mirror' } as const;
    const chart = testChart();
    const kept = (add: number) => Array.from(floatEdges({ ...chart, data: chart.data.map((v) => v + add) }, o).verdict).join('');
    const plain = kept(0);
    for (const add of [1, 3, 100]) expect(kept(add) === plain).toBe(true);
  });

  it('sorts directions into four sectors', () => {
    const at = (deg: number) => sector(Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180), TAN_22_5, 1);
    expect([0, 20, 25, 65, 70, 110, 115, 155, 160, 200, 225].map(at)).toEqual([0, 0, 2, 2, 1, 1, 3, 3, 0, 0, 2]);
  });
});

describe('fixed point', () => {
  it('rounds as documented, also below zero', () => {
    expect([5, 6, 7, -5, -6, -7].map((v) => shiftRound(v, 2, 'truncate'))).toEqual([1, 1, 1, -2, -2, -2]);
    expect([5, 6, 7, -5, -6, -7].map((v) => shiftRound(v, 2, 'nearest'))).toEqual([1, 2, 2, -1, -1, -2]);
    expect([2, 6, 10, -2, -6].map((v) => shiftRound(v, 2, 'even') + 0)).toEqual([0, 2, 2, 0, -2]);
    expect(shiftRound(3, -2, 'nearest')).toBe(12);
  });

  it.each(ref.fixedConv)('convolution is bit-exact: $kernel, $bits bits, $mode', (c) => {
    const { out, sum, accumulatorBits } = fixedConvolve(pixels(image), c, c.bits, c.mode as 'even', 'mirror');
    expect(out.frac).toBe(c.frac);
    expect(worst(out.data, c.out)).toBe(0);
    expect(worst(sum.data, []) || Math.max(...sum.data.map(Math.abs))).toBeLessThanOrEqual(2 ** (accumulatorBits - 1));
  });

  it.each(ref.mixedConv)('convolution is bit-exact with $bits-bit data and $coef-bit coefficients: $kernel', (c) => {
    const { out } = fixedConvolve(pixels(image), c, c.bits, 'nearest', 'mirror', c.coef);
    expect(out.frac).toBe(c.frac);
    expect(worst(out.data, c.out)).toBe(0);
  });

  it.each(ref.fixedFft)('FFT is bit-exact both ways: $bits bits, $mode, $scaling', (c) => {
    const f = fixedTransform(pixelsToWords(field, c.bits, c.mode as 'even'), false, c.scaling as 'half', c.mode as 'even');
    expect(f.shifts).toEqual(c.shifts);
    expect(worst(f.re, c.re) + worst(f.im, c.im)).toBe(0);
    const b = fixedTransform(f, true, c.scaling as 'half', c.mode as 'even');
    expect(b.shifts).toEqual(c.backShifts);
    expect(worst(b.re, c.backRe) + worst(b.im, c.backIm)).toBe(0);
  });

  it('never clips with half or block scaling, and does clip without scaling', () => {
    for (const p of [plane(64, 64, new Float64Array(4096).fill(255)), zonePlate(64), testChart(64)]) for (const bits of [8, 12, 16]) {
      const words = pixelsToWords(p, bits, 'nearest');
      expect(fixedTransform(words, false, 'block', 'nearest').saturated).toBe(0);
      expect(fixedTransform(words, false, 'half', 'nearest').saturated).toBe(0);
      expect(fixedTransform(words, false, 'guard', 'nearest').saturated).toBe(0);
      expect(fixedTransform(words, false, 'none', 'nearest').saturated).toBeGreaterThan(0);
    }
  });

  it('approaches the float FFT, and block scaling beats half scaling', () => {
    const p = photo('coins');
    const s = fft2(p);
    const err = (bits: number, scaling: 'half' | 'block') => {
      const f = fixedTransform(pixelsToWords(p, bits, 'nearest'), false, scaling, 'nearest');
      const u = spectrumScale(f);
      return Math.sqrt(f.re.reduce((a, v, i) => a + (v * u - s.re[i]) ** 2 + (f.im[i] * u - s.im[i]) ** 2, 0));
    };
    // Only modestly better: the mean of a photo fills the word whichever way it is scaled.
    expect(err(16, 'block')).toBeLessThan(err(16, 'half'));
    // Eight more bits should cut the error by about 2^8.
    expect(Math.log2(err(14, 'block') / err(22, 'block'))).toBeGreaterThan(7);
    expect(Math.log2(err(14, 'block') / err(22, 'block'))).toBeLessThan(9);
  });

  it('gains about 6 dB per bit in convolution', () => {
    const p = photo('camera');
    const k = gaussian(1.4);
    const f = convolve(p, k, 'mirror');
    const psnr = (bits: number) => compare(f, toReal(fixedConvolve(pixels(p), k, bits, 'nearest', 'mirror').out)).psnr;
    const slope = (psnr(20) - psnr(10)) / 10;
    expect(slope).toBeGreaterThan(5.5);
    expect(slope).toBeLessThan(6.6);
  });

  it('is exact when the numbers fit the word', () => {
    const p = photo('camera');
    for (const k of [FIXED_KERNELS.identity, FIXED_KERNELS.sharpen, FIXED_KERNELS.sobelx]) {
      const r = fixedConvolve(pixels(p), k, 16, 'truncate', 'mirror');
      expect(r.coef.frac).toBe(0);
      expect(compare(convolve(p, k, 'mirror'), toReal(r.out)).psnr).toBe(Infinity);
    }
  });

  it('handles an all-zero kernel and one very large coefficient', () => {
    const zero = fixedConvolve(pixels(image), { size: 3, c: Array(9).fill(0) }, 8, 'nearest', 'zero');
    expect(zero.out.data.every((v: number) => v === 0)).toBe(true);
    const code = encodeKernel({ size: 1, c: [1000] }, 8);
    expect(code.c[0] * 2 ** -code.frac).toBeCloseTo(1000, -1);
  });

  it('isqrt is the exact floor near perfect squares', () => {
    for (const r of [0, 1, 3, 4095, 8388607]) {
      expect(isqrt(r * r)).toBe(r);
      if (r) expect(isqrt(r * r - 1)).toBe(r - 1);
    }
  });

  it('fixed edges agree with float edges at 24 bits, apart from ties', () => {
    const p = photo('camera');
    const o = { gradient: 'sobel', sigma: 1.4, low: 3, high: 8, size: 'root', border: 'mirror' } as const;
    const a = floatEdges(p, o);
    const b = fixedEdges(p, o, 24, 'nearest');
    const differ = a.verdict.reduce((n, v, i) => n + (v >= 3 !== b.verdict[i] >= 3 ? 1 : 0), 0);
    expect(differ).toBeLessThan(10);
    expect((b.code as FixedPlane).signed).toBe(false);
  });
});

describe('Fourier path', () => {
  const { w, h, data, filter, cases } = ref.fourier;
  const p = plane(w, h, Float64Array.from(data));
  const run = (c: { bits: number; coef?: number; mode: string; scaling: string; centre: string; kind: string }) =>
    runFourier(p, settings({ ...DEFAULTS, bits: c.bits, coef: c.coef ?? 0, rounding: c.mode as 'even', scaling: c.scaling as 'half', centre: c.centre as 'mean', filter: c.kind === 'high' ? 'high' : 'low', shape: filter[c.kind as 'low'][0] as 'gauss', cutoff: filter[c.kind as 'low'][1] as number }));

  it.each(cases)('is bit-exact from pixels to pixels: $bits bits, $mode, $scaling, centre $centre, $kind pass', (c) => {
    const { out } = run(c);
    expect(out.exp).toBe(c.exp);
    expect(worst(out.re, c.out)).toBe(0);
  });

  it.each(ref.mixedFourier)('is bit-exact with $bits-bit data and $coef-bit twiddles, $scaling', (c) => {
    const { out } = run(c);
    expect(out.exp).toBe(c.exp);
    expect(worst(out.re, c.out)).toBe(0);
  });

  it('loses at most a grey level to clipping, whatever the filter, the scaling and the image', () => {
    const line = plane(64, 64);
    for (let y = 0; y < 64; y++) line.data[y * 64 + 20] = 255; // overshoots in the row stages already
    for (const p of [line, testChart(64)]) for (const filter of ['low', 'high', 'band'] as const) for (const shape of ['ideal', 'gauss', 'butter'] as const) {
      for (const scaling of ['half', 'block', 'guard'] as const) for (const centre of ['none', 'mid', 'mean'] as const) {
        const r = runFourier(p, settings({ ...DEFAULTS, bits: 22, filter, shape, centre, scaling, cutoff: 0.12 }));
        expect(r.error.max, `${filter} ${shape} ${scaling} ${centre}`).toBeLessThan(1.1);
      }
    }
  });

  it('gives back a flat image exactly once its value is subtracted', () => {
    const flat = plane(16, 16, new Float64Array(256).fill(77));
    for (const scaling of ['half', 'block', 'guard', 'none'] as const) {
      const r = runFourier(flat, settings({ ...DEFAULTS, bits: 9, scaling, centre: 'mean' }));
      expect(r.fixed.data.every((v) => v === 77)).toBe(true);
    }
  });
});

describe('noise model', () => {
  const p = plane(ref.noise.w, ref.noise.h, Float64Array.from(ref.noise.data));

  it.each(ref.noise.fourier)('agrees with simulated noise in the FFT: $bits-bit data, $coef-bit twiddles', (c) => {
    const r = runFourier(p, settings({ ...DEFAULTS, bits: c.bits, coef: c.coef, cutoff: ref.noise.cutoff }));
    expect(r.back.shifts.every((s) => s === 0)).toBe(true); // the simulation has no extra room
    expect(fourierNoise({ ...r, forward: r.fixedSpectrum }, 'nearest') / c.mse).toBeCloseTo(1, 1);
  });

  it.each(ref.noise.conv)('agrees with simulated noise in a convolution: $kernel, $bits-bit data, $coef-bit coefficients', (c) => {
    const fixed = fixedConvolve(pixels(p), c, c.bits, 'nearest', 'mirror', c.coef);
    const got = convolutionNoise(p, c, fixed, 'nearest');
    if (c.mse === 0) expect(got).toBe(0);
    else expect(got / c.mse).toBeCloseTo(1, 1);
  });

  it('predicts the gradient on a ramp, where only the last roundings are left', () => {
    const o = { gradient: 'sobel', sigma: 0, low: 3, high: 8, size: 'root', border: 'mirror' } as const;
    const e = fixedEdges(p, o, 8, 'nearest');
    // By hand: 11 bits hold a Sobel sum, so 8 bits leave a step of 8. Two roundings of 8²/12, averaged, and one of 8²/3.
    expect(gradientNoise(p, o, e, 'nearest')).toBeCloseTo((64 / 12 + 64 / 3) / 64, 12);
  });
});

describe('a kernel split into a row and a column', () => {
  const split = (c: { bits: number; coef: number; mode: string; border: string }) =>
    ({ ...settings({ ...DEFAULTS, bits: c.bits, coef: c.coef, rounding: c.mode as 'even', border: c.border as Border, split: 1 }) });

  it.each(ref.split)('is bit-exact in both passes, and matches scipy in floating point: $kernel', (k) => {
    const f = factorise(k)!;
    const middle = (k.size - 1) / 2;
    expect(worst(f.row.c.slice(middle * k.size, (middle + 1) * k.size), k.row)).toBeLessThan(1e-14);
    expect(worst(f.col.c.filter((_, i) => i % k.size === middle), k.col)).toBeLessThan(1e-14);
    expect(worst(convolve(image, k, 'mirror').data, k.float)).toBeLessThan(1e-10);
    for (const c of k.cases) {
      const { fixed } = runConvolution(image, { ...split(c), kernel: k });
      expect([fixed.first!.out.frac, fixed.out.frac]).toEqual([c.firstFrac, c.frac]);
      expect(worst(fixed.first!.out.data, c.first) + worst(fixed.out.data, c.out)).toBe(0);
    }
  });

  it.each(ref.splitNoise)('has the noise a simulation finds: $bits-bit data, $coef-bit coefficients, $mode', (c) => {
    const p = plane(ref.noise.w, ref.noise.h, Float64Array.from(ref.noise.data));
    const kernel = ref.split.find((k) => k.kernel === 'random5')!;
    const { fixed } = runConvolution(p, { ...split({ ...c, border: 'mirror' }), kernel });
    expect(separableNoise(p, fixed.factors!, fixed.first!, fixed, 'mirror', c.mode as 'even') / c.mse).toBeCloseTo(1, 1);
  });

  it('knows which kernels can be split, and counts the multiplications', () => {
    const can = Object.entries(FIXED_KERNELS).filter(([, v]) => factorise(v)).map(([name]) => name);
    expect(can.sort()).toEqual(['box', 'identity', 'sobelx', 'sobely']);
    expect(factorise({ size: 3, c: Array(9).fill(0) })).toBeNull();
    const f = factorise(gaussian(1, 7))!;
    expect([multiplications(gaussian(1, 7)), multiplications(f.row) + multiplications(f.col)]).toEqual([49, 14]);
  });

  it('runs in one pass when it cannot be split', () => {
    const s = settings({ ...DEFAULTS, kernel: 'sharpen' });
    expect(runConvolution(image, { ...s, split: true }).fixed.out).toEqual(runConvolution(image, s).fixed.out);
  });

  it('is what the sweep measures', () => {
    const p = photo('camera');
    const s = settings({ ...DEFAULTS, split: 1, bits: 9 });
    expect(sweeper(p, s)(9).conv).toBe(runConvolution(p, s).error.psnr);
  });
});

describe('ways to get the size of a gradient', () => {
  const codes = (e: ReturnType<typeof fixedEdges>) => [e.stages.x.out, e.stages.y.out, e.code].map((p) => Array.from(p.data));

  it.each(ref.fixedEdges.cases)('the whole edge path is bit-exact: $size, $gradient, σ $sigma, $bits bits, $coef-bit constants, $mode', (c) => {
    const p = plane(ref.fixedEdges.w, ref.fixedEdges.h, Float64Array.from(ref.fixedEdges.data));
    const o = { gradient: c.gradient as 'sobel', sigma: c.sigma, low: c.low, high: c.high, size: c.size as GradientSize, border: c.border as Border };
    const got = fixedEdges(p, o, c.bits, c.mode as 'even', c.coef);
    expect(got.code.frac).toBe(c.frac);
    expect(codes(got)).toEqual([c.x, c.y, c.code]);
    expect(Array.from(got.verdict).join('')).toBe(c.verdict);
  });

  it.each(ref.cannySum)('|x| + |y| matches OpenCV without L2gradient, pixel for pixel, on $image', (c) => {
    const o = { gradient: 'sobel', sigma: 0, low: c.low / 8, high: c.high / 8, size: 'sum', border: 'mirror' } as const;
    const { verdict } = fixedEdges(photo(c.image), o, 16, 'nearest'); // 16 bits give tan(22.5°) the 15 fraction bits it has in OpenCV
    const want = new Uint8Array(65536);
    for (let i = 0; i < c.runs.length; i += 2) want.fill(1, c.runs[i], c.runs[i + 1]);
    expect(want.reduce((a, b) => a + b)).toBe(c.count);
    expect(verdict.every((v, i) => v >= 3 === (want[i] === 1))).toBe(true);
  });

  it('stays within the closed-form bounds in every direction, and reaches them', () => {
    const range = (how: GradientSize) => {
      let [lo, hi] = [Infinity, 0];
      for (let deg = 0; deg < 360; deg += 0.25) {
        const [x, y] = [Math.cos, Math.sin].map((f) => Math.round(2 ** 22 * f((deg * Math.PI) / 180)));
        const ratio = vectorSize(x, y, how, 'nearest') / Math.hypot(x, y);
        [lo, hi] = [Math.min(lo, ratio), Math.max(hi, ratio)];
      }
      return [lo, hi];
    };
    // |x| + |y| is exact along the axes and √2 too long on a diagonal. max + 3/8 min peaks where the slope is 3/8.
    for (const [how, lo, hi] of [['root', 1, 1], ['sum', 1, Math.SQRT2], ['mix', 11 / 8 / Math.SQRT2, Math.sqrt(73) / 8]] as const) {
      const [a, b] = range(how);
      expect(a).toBeCloseTo(lo, 5);
      expect(b).toBeCloseTo(hi, 5);
    }
  });

  it('fits the word even with both parts at the negative end', () => {
    // A black and white diagonal step drives both parts of the gradient to the same end.
    for (const size of ['root', 'sum', 'mix'] as const) for (const step of [1, -1]) {
      const p = plane(8, 8, Float64Array.from({ length: 64 }, (_, i) => ((i % 8) + Math.floor(i / 8) - 7) * step > 0 ? 255 : 0));
      const { code } = fixedEdges(p, { gradient: 'scharr', sigma: 0, low: 3, high: 8, size, border: 'mirror' }, 6, 'truncate');
      expect(Math.max(...code.data)).toBeLessThan(64);
    }
  });

  it('is left out of the noise model unless it is the root', () => {
    const row = (size: GradientSize) => sweeper(photo('coins'), settings({ ...DEFAULTS, size }))(10);
    expect(row('root').predicted.gradient).toBeGreaterThan(0);
    expect(row('sum').predicted.gradient).toBeNull();
    expect(row('sum').edgesDiffer).toBe((({ onlyFloat, onlyFixed }) => onlyFloat + onlyFixed)(runEdges(photo('coins'), settings({ ...DEFAULTS, size: 'sum' })).agreement));
  });
});

describe('report', () => {
  it.each(ref.facts)('describes $image as NumPy does', (c) => {
    const img = photo(c.image);
    const f = describeImage(img, fft2(img));
    expect([f.min, f.max]).toEqual([c.min, c.max]);
    expect(f.mean).toBeCloseTo(c.mean, 9);
    expect(f.deviation).toBeCloseTo(c.deviation, 9);
    expect(f.fine).toBeCloseTo(c.fine, 9);
  });

  it('knows that a flat picture has no detail', () => {
    const img = plane(16, 16, new Float64Array(256).fill(77));
    expect(describeImage(img, fft2(img))).toEqual({ mean: 77, deviation: 0, min: 77, max: 77, fine: null });
  });

  it('works on the original picture, whatever feeds the other tools', () => {
    const img = photo('coins');
    const s = settings(DEFAULTS);
    const r = runReport(img, { ...s, chain: true });
    expect(r.edges.agreement).toEqual(runEdges(img, s).agreement);
    expect(r.fourier.error).toEqual(runFourier(img, s).error);
    expect(r.conv.error).toEqual(runConvolution(img, s).error);
  });
});
