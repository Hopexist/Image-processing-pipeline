import { convolve } from './convolve.ts';
import { type EdgeOptions, fixedEdges, floatEdges } from './edges.ts';
import { type FilterKind, type FilterShape, type Spectrum, fft2, ifft2, radialFilter } from './fft.ts';
import { type FixedSpectrum, MAX_BITS, MIN_BITS, type Centre, type Rounding, type Scaling, addConstant, applyGain, centreValue, fixedConvolve, fixedTransform, isAdaptive, needsRoom, pixels, pixelsToWords, spectrumScale, toReal } from './fixed.ts';
import type { Kernel } from './kernels.ts';
import { compare, compareEdges } from './metrics.ts';
import { type Border, type Plane, plane, toBytes } from './plane.ts';

export interface Settings {
  bits: number;
  rounding: Rounding;
  border: Border;
  kernel: Kernel;
  edges: Omit<EdgeOptions, 'border'>;
  filter: { kind: FilterKind; shape: FilterShape; cutoff: number; width: number };
  scaling: Scaling;
  centre: Centre;
  /** Give edges and Fourier the convolved image, rounded to 8 bits, instead of the original. */
  chain: boolean;
}

export function runConvolution(img: Plane, s: Settings) {
  const float = convolve(img, s.kernel, s.border);
  const fixed = fixedConvolve(pixels(img), s.kernel, s.bits, s.rounding, s.border);
  const real = toReal(fixed.out);
  return { float, fixed, real, error: compare(float, real) };
}

/** What each path hands to the stages after the convolution. */
export function stageInputs(img: Plane, s: Settings): { float: Plane; fixed: Plane } {
  if (!s.chain) return { float: img, fixed: img };
  const c = runConvolution(img, s);
  return { float: toBytes(c.float), fixed: toBytes(c.real) };
}

export function runEdges(img: Plane, s: Settings) {
  const input = stageInputs(img, s);
  const o = { ...s.edges, border: s.border };
  const float = floatEdges(input.float, o);
  const fixed = fixedEdges(input.fixed, o, s.bits, s.rounding);
  return { float, fixed, error: compare(float.mag, fixed.mag), agreement: compareEdges(float.verdict, fixed.verdict) };
}

const real = (s: Spectrum, scale = 1): Plane => {
  const out = plane(s.w, s.h);
  for (let i = 0; i < out.data.length; i++) out.data[i] = s.re[i] * scale;
  return out;
};

function floatFourier(input: Plane, s: Settings) {
  const gain = radialFilter(input.w, input.h, s.filter.kind, s.filter.shape, s.filter.cutoff, s.filter.width);
  const spectrum = fft2(input);
  const kept: Spectrum = { ...spectrum, re: spectrum.re.slice(), im: spectrum.im.slice() };
  for (let i = 0; i < gain.length; i++) {
    kept.re[i] *= gain[i];
    kept.im[i] *= gain[i];
  }
  return { gain, spectrum, float: real(ifft2(kept)) };
}

function fixedFourier(input: Plane, gain: Float64Array, s: Settings) {
  const words = pixelsToWords(input, s.bits, s.rounding, s.centre);
  const fixedSpectrum = fixedTransform(words, false, s.scaling, s.rounding);
  const filtered = s.filter.kind === 'none' ? fixedSpectrum : applyGain(fixedSpectrum, gain, s.rounding);
  const back: FixedSpectrum = fixedTransform(filtered, true, s.scaling, s.rounding, s.centre === 'mid' && !isAdaptive(s.scaling) && needsRoom(gain, input.w, input.h));
  // The filter would have multiplied the constant by its gain at zero frequency, which is always 0 or 1.
  const centre = centreValue(input, s.centre);
  const out = centre * gain[0] === 0 ? back : addConstant(back, centre * gain[0], s.rounding);
  return { fixedSpectrum, back, out, centre, fixed: real(out, spectrumScale(out)), saturated: out.saturated };
}

export function runFourier(img: Plane, s: Settings) {
  const input = stageInputs(img, s);
  const a = floatFourier(input.float, s);
  const b = fixedFourier(input.fixed, a.gain, s);
  return { ...a, ...b, error: compare(a.float, b.fixed) };
}

export interface SweepRow {
  bits: number;
  conv: number;
  gradient: number;
  fftBlock: number;
  fftHalf: number;
  fftGuard: number;
  /** Canny pixels that differ, out of those found by either path. */
  edgesDiffer: number;
  edgesTotal: number;
}

/** PSNR of the filtered image against floating point, for any word length and scaling. */
export function fourierSweeper(img: Plane, s: Settings): (bits: number, scaling: Scaling) => number {
  const input = stageInputs(img, s);
  const { gain, float } = floatFourier(input.float, s);
  return (bits, scaling) => {
    const at = { ...s, bits, scaling };
    return compare(float, fixedFourier(s.chain ? stageInputs(img, at).fixed : img, gain, at).fixed).psnr;
  };
}

/** PSNR of every stage against floating point, one word length per call. The float side is computed once. */
export function sweeper(img: Plane, s: Settings): (bits: number) => SweepRow {
  const conv = runConvolution(img, s).float;
  const input = s.chain ? toBytes(conv) : img;
  const o = { ...s.edges, border: s.border };
  const edges = floatEdges(input, o);
  const fourier = floatFourier(input, s);
  return (bits) => {
    const at = { ...s, bits };
    const c = toReal(fixedConvolve(pixels(img), s.kernel, bits, s.rounding, s.border).out);
    const given = s.chain ? toBytes(c) : img;
    const e = fixedEdges(given, o, bits, s.rounding);
    const { both, onlyFloat, onlyFixed } = compareEdges(edges.verdict, e.verdict);
    const fft = (scaling: Scaling) => compare(fourier.float, fixedFourier(given, fourier.gain, { ...at, scaling }).fixed).psnr;
    return {
      bits,
      conv: compare(conv, c).psnr,
      gradient: compare(edges.mag, e.mag).psnr,
      fftBlock: fft('block'),
      fftHalf: fft('half'),
      fftGuard: fft('guard'),
      edgesDiffer: onlyFloat + onlyFixed,
      edgesTotal: both + onlyFloat + onlyFixed,
    };
  };
}

export const SWEEP_BITS = Array.from({ length: MAX_BITS - MIN_BITS + 1 }, (_, i) => MIN_BITS + i);

/** Shortest word from which every longer one also reaches `target` dB, or null. */
export function bitsFor<K extends 'conv' | 'gradient' | 'fftBlock' | 'fftHalf' | 'fftGuard'>(rows: ({ bits: number } & Record<K, number>)[], key: K, target: number): number | null {
  let found: number | null = null;
  for (let i = rows.length - 1; i >= 0 && rows[i][key] >= target; i--) found = rows[i].bits;
  return found;
}
