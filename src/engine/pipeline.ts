import { convolve } from './convolve.ts';
import { type EdgeOptions, fixedEdges, floatEdges } from './edges.ts';
import { type FilterKind, type FilterShape, type Spectrum, fft2, ifft2, radialFilter } from './fft.ts';
import { type FixedConvolution, type FixedPlane, type FixedSpectrum, MAX_BITS, MIN_BITS, type Centre, type Rounding, type Scaling, addConstant, applyGain, centreValue, fixedConvolve, fixedTransform, isAdaptive, extraBits, pixels, pixelsToWords, spectrumScale, toReal, worstOutput } from './fixed.ts';
import { type Factors, type Kernel, factorise, isSigned } from './kernels.ts';
import { compare, compareEdges, describeImage, toPsnr } from './metrics.ts';
import { convolutionNoise, fourierNoise, gradientNoise, separableNoise } from './noise.ts';
import { type Border, type Plane, plane, toBytes } from './plane.ts';

export interface Settings {
  bits: number;
  /** Word length of coefficients, twiddles and filter gains. Null follows `bits`. */
  coefBits: number | null;
  rounding: Rounding;
  border: Border;
  kernel: Kernel;
  /** Run the kernel as a row and then a column, if it can be split that way. */
  split: boolean;
  edges: Omit<EdgeOptions, 'border'>;
  filter: { kind: FilterKind; shape: FilterShape; cutoff: number; width: number };
  scaling: Scaling;
  centre: Centre;
  /** Give edges and Fourier the convolved image, rounded to 8 bits, instead of the original. */
  chain: boolean;
}

interface ConvolutionRun extends FixedConvolution {
  /** The pass along the rows, when the kernel is split. The rest of the fields then describe the pass down the columns. */
  first: FixedConvolution | null;
  /** The two kernels, when it is split. */
  factors: Factors | null;
}

function fixedConv(img: Plane, s: Settings): ConvolutionRun {
  const factors = s.split ? factorise(s.kernel) : null;
  const pass = (input: FixedPlane, kernel: Kernel) => fixedConvolve(input, kernel, s.bits, s.rounding, s.border, s.coefBits ?? s.bits);
  if (!factors) return { ...pass(pixels(img), s.kernel), first: null, factors };
  const first = pass(pixels(img), factors.row);
  const second = pass(first.out, factors.col);
  second.out.saturated += first.out.saturated;
  return { ...second, first, factors };
}

/** Error the noise model expects from a run of `fixedConv`. */
const convNoise = (img: Plane, s: Settings, { first, factors, ...last }: ConvolutionRun) => (first && factors
  ? separableNoise(img, factors, first, last, s.border, s.rounding) : convolutionNoise(img, s.kernel, last, s.rounding));

export function runConvolution(img: Plane, s: Settings) {
  const float = convolve(img, s.kernel, s.border);
  const fixed = fixedConv(img, s);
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
  const fixed = fixedEdges(input.fixed, o, s.bits, s.rounding, s.coefBits ?? s.bits);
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
  return { gain, worst: worstOutput(gain, input.w, input.h), spectrum, float: real(ifft2(kept)) };
}

function fixedFourier(input: Plane, { gain, worst }: Pick<ReturnType<typeof floatFourier>, 'gain' | 'worst'>, s: Settings) {
  const words = pixelsToWords(input, s.bits, s.rounding, s.centre, s.coefBits ?? s.bits);
  const fixedSpectrum = fixedTransform(words, false, s.scaling, s.rounding);
  const filtered = s.filter.kind === 'none' ? fixedSpectrum : applyGain(fixedSpectrum, gain, s.rounding);
  const room = extraBits(s.centre === 'mid' ? worst.centred : worst.plain, words.exp);
  const back: FixedSpectrum = fixedTransform(filtered, true, s.scaling, s.rounding, isAdaptive(s.scaling) ? 0 : room);
  // The filter would have multiplied the constant by its gain at zero frequency, which is always 0 or 1.
  const centre = centreValue(input, s.centre);
  const out = centre * gain[0] === 0 ? back : addConstant(back, centre * gain[0], s.rounding, 8 + extraBits(worst.plain, 8));
  return { words, fixedSpectrum, back, out, centre, fixed: real(out, spectrumScale(out)), saturated: out.saturated };
}

export function runFourier(img: Plane, s: Settings) {
  const input = stageInputs(img, s);
  const a = floatFourier(input.float, s);
  const b = fixedFourier(input.fixed, a, s);
  return { ...a, ...b, error: compare(a.float, b.fixed) };
}

/** The same settings with every operation on the original picture. */
export const onOriginal = (s: Settings): Settings => ({ ...s, chain: false });

/** All three operations on one picture, and what the picture is like. */
export function runReport(img: Plane, settings: Settings) {
  const s = onOriginal(settings);
  const fourier = runFourier(img, s);
  return { conv: { ...runConvolution(img, s), signed: isSigned(s.kernel) }, edges: runEdges(img, s), fourier, facts: describeImage(img, fourier.spectrum) };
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
  /** PSNR from the textbook noise model. Null where there are errors it does not follow: after the convolution, or with a gradient size that is only close. */
  predicted: { conv: number; gradient: number | null; fftBlock: number | null; fftHalf: number | null; fftGuard: number | null };
}

/** PSNR of the filtered image against floating point, for any word length and scaling. */
export function fourierSweeper(img: Plane, s: Settings): (bits: number, scaling: Scaling, coefBits?: number | null) => number {
  const input = stageInputs(img, s);
  const float = floatFourier(input.float, s);
  return (bits, scaling, coefBits = s.coefBits) => {
    const at = { ...s, bits, scaling, coefBits };
    return compare(float.float, fixedFourier(s.chain ? stageInputs(img, at).fixed : img, float, at).fixed).psnr;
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
    const f = fixedConv(img, at);
    const c = toReal(f.out);
    const given = s.chain ? toBytes(c) : img;
    const e = fixedEdges(given, o, bits, s.rounding, s.coefBits ?? bits);
    const { both, onlyFloat, onlyFixed } = compareEdges(edges.verdict, e.verdict);
    const fft = (scaling: Scaling) => {
      const r = fixedFourier(given, fourier, { ...at, scaling });
      const model = s.chain ? null : toPsnr(fourierNoise({ ...fourier, ...r, forward: r.fixedSpectrum }, s.rounding));
      return { measured: compare(fourier.float, r.fixed).psnr, model };
    };
    const [half, block, guard] = [fft('half'), fft('block'), fft('guard')];
    return {
      bits,
      conv: compare(conv, c).psnr,
      gradient: compare(edges.mag, e.mag).psnr,
      fftBlock: block.measured,
      fftHalf: half.measured,
      fftGuard: guard.measured,
      edgesDiffer: onlyFloat + onlyFixed,
      edgesTotal: both + onlyFloat + onlyFixed,
      predicted: {
        conv: toPsnr(convNoise(img, at, f)),
        gradient: s.chain || o.size !== 'root' ? null : toPsnr(gradientNoise(img, o, e, s.rounding)),
        fftBlock: block.model,
        fftHalf: half.model,
        fftGuard: guard.model,
      },
    };
  };
}

export interface LimitCell {
  bits: number;
  coef: number;
  /** PSNR. */
  conv: number;
  fft: number;
}

/** PSNR of the convolution and of the FFT for any pair of data and coefficient lengths. */
export function limiter(img: Plane, s: Settings): (bits: number, coef: number) => LimitCell {
  const float = convolve(img, s.kernel, s.border);
  const fft = fourierSweeper(img, s);
  return (bits, coef) => ({
    bits,
    coef,
    conv: compare(float, toReal(fixedConv(img, { ...s, bits, coefBits: coef }).out)).psnr,
    fft: fft(bits, s.scaling, coef),
  });
}

/** Every second length, so that a map takes seconds. */
export const MAP_BITS = Array.from({ length: (MAX_BITS - MIN_BITS) / 2 + 1 }, (_, i) => MIN_BITS + 2 * i);

export const SWEEP_BITS = Array.from({ length: MAX_BITS - MIN_BITS + 1 }, (_, i) => MIN_BITS + i);

/** Shortest word from which every longer one also reaches `target` dB, or null. */
export function bitsFor<K extends 'conv' | 'gradient' | 'fftBlock' | 'fftHalf' | 'fftGuard'>(rows: ({ bits: number } & Record<K, number>)[], key: K, target: number): number | null {
  let found: number | null = null;
  for (let i = rows.length - 1; i >= 0 && rows[i][key] >= target; i--) found = rows[i].bits;
  return found;
}
