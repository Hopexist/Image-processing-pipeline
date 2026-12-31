import type { Kernel } from './kernels.ts';
import { convolve } from './convolve.ts';
import { type Border, type Plane, plane } from './plane.ts';
import { type Spectrum, bitReverse, ifft2, isPowerOfTwo, twiddles } from './fft.ts';

/*
 * Fixed-point arithmetic on integers held in doubles. Every product and sum here stays below
 * 2^53, so the doubles are exact and the only errors are the ones real hardware would make.
 */

export const MIN_BITS = 6;
export const MAX_BITS = 24;

/** nearest: add half, then shift. truncate: just shift (floor). even: halves go to the even neighbour. */
export type Rounding = 'nearest' | 'truncate' | 'even';

/** Divide the integer v by 2^s and round. A negative s is an exact left shift. */
export function shiftRound(v: number, s: number, mode: Rounding): number {
  if (s <= 0) return v * 2 ** -s;
  const q = v / 2 ** s;
  const f = Math.floor(q);
  if (mode === 'truncate') return f;
  const rest = q - f;
  if (mode === 'even' && rest === 0.5) return f % 2 === 0 ? f : f + 1;
  return rest >= 0.5 ? f + 1 : f;
}

/** The same division for a whole plane, with the powers of two worked out once. */
function rounder(s: number, mode: Rounding): (v: number) => number {
  const inv = 2 ** -s;
  if (s <= 0) return (v) => v * inv;
  if (mode === 'truncate') return (v) => Math.floor(v * inv);
  if (mode === 'nearest') return (v) => Math.floor(v * inv + 0.5);
  return (v) => {
    const q = v * inv + 0.5;
    const r = Math.floor(q);
    return r === q && r % 2 !== 0 ? r - 1 : r;
  };
}

/** Real number to integer code. Constants are designed offline, so they always round to nearest. */
export const encode = (v: number, frac: number) => Math.floor(v * 2 ** frac + 0.5);

/** A plane of integers. The value of a code is code / 2^frac. */
export interface FixedPlane extends Plane {
  bits: number;
  frac: number;
  signed: boolean;
  /** Real bounds that every value is known to respect. They set the integer bits of the next stage. */
  lo: number;
  hi: number;
  /** Values that hit the end of the word and were clipped. */
  saturated: number;
}

export const pixels = (p: Plane): FixedPlane => ({ ...p, bits: 8, frac: 0, signed: false, lo: 0, hi: 255, saturated: 0 });

export function toReal(p: FixedPlane): Plane {
  const out = plane(p.w, p.h);
  const scale = 2 ** -p.frac;
  for (let i = 0; i < out.data.length; i++) out.data[i] = p.data[i] * scale;
  return out;
}

/** Bits to the left of the binary point (without the sign) that hold any magnitude up to v. */
export const integerBits = (v: number) => (v <= 0 ? 0 : Math.max(0, Math.ceil(Math.log2(v + 1e-9))));

export interface CoefficientCode {
  c: number[];
  frac: number;
  /** Fraction bits at the time of rounding, before zeros shared by all codes were dropped. */
  rounded: number;
}

/** Most fraction bits that still let every coefficient fit a signed word of `bits`. */
export function encodeKernel(kernel: Kernel, bits: number): CoefficientCode {
  const top = 2 ** (bits - 1);
  for (let frac = 26; ; frac--) {
    const c = kernel.c.map((v) => encode(v, frac));
    if (!c.every((v) => v >= -top && v < top)) continue;
    const rounded = frac;
    // Drop trailing zeros shared by all codes: integer kernels need no fraction bits.
    while (frac > 0 && c.every((v) => v % 2 === 0)) {
      if (c.every((v) => v === 0)) return { c, frac: 0, rounded };
      for (let i = 0; i < c.length; i++) c[i] /= 2;
      frac--;
    }
    return { c, frac, rounded };
  }
}

export interface FixedConvolution {
  out: FixedPlane;
  coef: CoefficientCode;
  /** Exact sums before the final shift, with coef.frac + input frac fraction bits. */
  sum: Plane;
  sumFrac: number;
  /** Signed accumulator width that can never overflow with these coefficients. */
  accumulatorBits: number;
}

/**
 * Multiply-accumulate at full precision, then one rounding shift into a signed word of `bits`.
 * The binary point is placed from the worst-case gain of the ideal kernel, so it does not depend on the image.
 * The coefficients have `coefBits`, which may differ from the word of the result.
 */
export function fixedConvolve(input: FixedPlane, kernel: Kernel, bits: number, mode: Rounding, border: Border, coefBits = bits): FixedConvolution {
  const coef = encodeKernel(kernel, coefBits);
  const sum = convolve(input, { size: kernel.size, c: coef.c }, border);
  const sumFrac = coef.frac + input.frac;
  const bounds = (c: number[], lo: number, hi: number) => {
    let a = 0;
    let b = 0;
    for (const v of c) {
      a += v * (v > 0 ? lo : hi);
      b += v * (v > 0 ? hi : lo);
    }
    return { lo: a, hi: b };
  };
  // A zero border can feed zeros into any tap.
  const inLo = Math.min(0, input.lo);
  const inHi = Math.max(0, input.hi);
  const ideal = bounds(kernel.c, inLo, inHi);
  const worst = bounds(coef.c, inLo * 2 ** input.frac, inHi * 2 ** input.frac);
  const accumulatorBits = Math.ceil(Math.log2(Math.max(worst.hi, -worst.lo, 0) + 1)) + 1;
  const frac = Math.min(sumFrac, bits - 1 - integerBits(Math.max(ideal.hi, -ideal.lo)));
  const out: FixedPlane = { w: input.w, h: input.h, data: new Float64Array(sum.data.length), bits, frac, signed: true, lo: ideal.lo, hi: ideal.hi, saturated: 0 };
  const top = 2 ** (bits - 1);
  const round = rounder(sumFrac - frac, mode);
  const { data } = out;
  for (let i = 0; i < data.length; i++) {
    let v = round(sum.data[i]);
    if (v >= top || v < -top) {
      out.saturated++;
      v = v < 0 ? -top : top - 1;
    }
    data[i] = v;
  }
  return { out, coef, sum, sumFrac, accumulatorBits };
}

/** How a fixed-point FFT keeps growing values inside the word. */
export type Scaling = 'half' | 'block' | 'guard' | 'none';
/** These look at the numbers, and need no headroom set aside. */
export const isAdaptive = (s: Scaling) => s === 'block' || s === 'guard';

/** Value of a bin = code * 2^(exp - (bits - 1)). The exponent is shared by the whole frame. */
export interface FixedSpectrum extends Spectrum {
  bits: number;
  /** Word length of the twiddles and filter gains. */
  coefBits: number;
  exp: number;
  /** Right shift applied in each butterfly stage, rows first. Negative is a left shift. */
  shifts: number[];
  saturated: number;
}

/** What is subtracted from every pixel before the FFT, so that the average does not fill the word. */
export type Centre = 'none' | 'mid' | 'mean';

/** Always a whole number, so that subtracting it from a pixel is exact. */
export function centreValue(p: Plane, centre: Centre): number {
  if (centre === 'none') return 0;
  if (centre === 'mid') return 128;
  return Math.floor(p.data.reduce((a, b) => a + b, 0) / p.data.length + 0.5);
}

/**
 * Pixels as signed words of full scale 2^exp. One pixel step is 1/256 of 2^8, so an 8-bit pixel needs a 9-bit word
 * to be exact. Minus 128 it fits a full scale of 2^7, and 8 bits are enough. Minus the mean it can still reach ±255.
 */
export function pixelsToWords(p: Plane, bits: number, mode: Rounding, centre: Centre = 'none', coefBits = bits): FixedSpectrum {
  const re = new Float64Array(p.data.length);
  const exp = centre === 'mid' ? 7 : 8;
  const minus = centreValue(p, centre);
  for (let i = 0; i < re.length; i++) re[i] = Math.min(2 ** (bits - 1) - 1, shiftRound(p.data[i] - minus, exp + 1 - bits, mode));
  return { w: p.w, h: p.h, re, im: new Float64Array(re.length), bits, coefBits, exp, shifts: [], saturated: 0 };
}

/**
 * Add a constant to the real part. The sum is exact and rounded once, into a word with room for the output:
 * full scale 2^`full`, or the scale the values already have if that is larger.
 */
export function addConstant(s: FixedSpectrum, value: number, mode: Rounding, full = 8): FixedSpectrum {
  const { bits } = s;
  const exp = Math.max(full, s.exp);
  const top = 2 ** (bits - 1);
  const add = value * 2 ** (bits - 1 - exp);
  // The whole steps stay outside the rounding, so that a tiny s.exp cannot push the sum past 53 bits.
  const whole = Math.floor(add);
  const part = add - whole;
  const scale = 2 ** (s.exp - exp);
  let saturated = 0;
  const re = s.re.map((v) => {
    const t = v * scale + part;
    let r = Math.floor(t);
    const rest = t - r;
    r += whole;
    if (mode !== 'truncate' && (rest > 0.5 || (rest === 0.5 && (mode === 'nearest' || r % 2 !== 0)))) r++;
    if (r < top && r >= -top) return r;
    saturated++;
    return r < 0 ? -top : top - 1;
  });
  return { ...s, re, exp, saturated: s.saturated + saturated };
}

/** Twiddles use 2 integer bits including the sign, so that 1 and -1 are exact. */
export const twiddleFrac = (coefBits: number) => coefBits - 2;

/** Smallest and largest value, and 0. */
function extremes(values: Float64Array) {
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return { lo, hi };
}

/**
 * Radix-2 decimation in time. Every butterfly output is rounded once, after the shift for its stage.
 * All rows finish a stage before the next one starts, because block scaling shares one shift per stage.
 *
 * half:  shift by 1 in every forward stage. Safe for any input, and costs one bit per stage.
 * block: shift by just enough for whatever the largest value going into the stage could become.
 * guard: keep the exact results of the stage, then take the smallest shift that clips none of them.
 * none:  never shift. Overflow clips.
 * The inverse of a scaled spectrum needs no shift, except in the two block modes. Each of its first `room` stages
 * shifts by 1, for a filter that can make values grow (see `worstOutput`). The block modes do not need that.
 */
export function fixedTransform(s: FixedSpectrum, inverse: boolean, scaling: Scaling, mode: Rounding, room = 0): FixedSpectrum {
  const { w, h, bits, coefBits } = s;
  if (!isPowerOfTwo(w) || !isPowerOfTwo(h)) throw new Error(`The FFT needs power-of-two sides, not ${w} × ${h}`);
  const re = s.re.slice();
  const im = s.im.slice();
  const top = 2 ** (bits - 1);
  const tf = twiddleFrac(coefBits);
  const one = 2 ** tf;
  const shifts: number[] = [];
  let saturated = 0;

  const pass = (n: number, lines: number, lineStep: number, step: number) => {
    const t = twiddles(n);
    const cos = t.cos.map((v) => encode(v, tf));
    const sin = t.sin.map((v) => encode(v, tf));
    for (let l = 0; l < lines; l++) bitReverse(re, im, l * lineStep, step, n);
    for (let len = 2; len <= n; len *= 2) {
      let shift = (scaling === 'half' && !inverse) || shifts.length < room ? 1 : 0;
      if (scaling === 'block') {
        const a = extremes(re);
        const b = extremes(im);
        const max = Math.max(-a.lo, a.hi, -b.lo, b.hi);
        // |a + wb| grows a component by at most 1 + sqrt(2). Two codes of margin cover rounding.
        shift = max === 0 ? 0 : Math.max(-tf, Math.ceil(Math.log2((max * (1 + Math.SQRT2)) / (top - 2)))) + 0; // + 0 turns -0 into 0
      }
      // The guard mode learns its shift from the exact results, so it writes them first and rounds them after.
      const later = scaling === 'guard';
      // Multiplying by a power of two is exact, and so is adding a half to these sizes.
      const inv = 2 ** -(tf + shift);
      const bias = mode === 'truncate' ? 0 : 0.5;
      const even = mode === 'even';
      const put = (v: number) => {
        if (later) return v;
        const q = v * inv + bias;
        let r = Math.floor(q);
        if (even && r === q && r % 2 !== 0) r--;
        if (r >= top) {
          saturated++;
          return top - 1;
        }
        if (r < -top) {
          saturated++;
          return -top;
        }
        return r;
      };
      const half = len / 2;
      const stride = n / len;
      const reach = half * step;
      // Walk memory in order: the tighter of the two steps goes in the inner loop.
      const inner = step === 1 ? { count: n / len, by: len } : { count: lines, by: lineStep };
      const outer = step === 1 ? { count: lines, by: lineStep } : { count: n / len, by: len * step };
      for (let k = 0; k < half; k++) {
        const wr = cos[k * stride];
        const wi = inverse ? -sin[k * stride] : sin[k * stride];
        for (let o = 0; o < outer.count; o++) for (let i = 0, a = k * step + o * outer.by; i < inner.count; i++, a += inner.by) {
          const b = a + reach;
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          const ar = re[a] * one;
          const ai = im[a] * one;
          re[a] = put(ar + xr);
          im[a] = put(ai + xi);
          re[b] = put(ar - xr);
          im[b] = put(ai - xi);
        }
      }
      if (later) {
        const a = extremes(re);
        const b = extremes(im);
        const lo = Math.min(a.lo, b.lo);
        const hi = Math.max(a.hi, b.hi);
        if (lo < 0 || hi > 0) for (shift = -tf; shiftRound(hi, tf + shift, mode) >= top || shiftRound(lo, tf + shift, mode) < -top;) shift++;
        const round = rounder(tf + shift, mode);
        for (const part of [re, im]) for (let i = 0; i < part.length; i++) part[i] = round(part[i]);
      }
      shifts.push(shift);
    }
  };
  pass(w, h, w, 1);
  pass(h, w, 1, w);
  const exp = s.exp + shifts.reduce((a, b) => a + b, 0) - (inverse ? Math.log2(w * h) : 0);
  return { w, h, re, im, bits, coefBits, exp, shifts, saturated: s.saturated + saturated };
}

/**
 * The largest value a filter can make of any image, in grey levels, from the sums of the positive and the negative
 * part of its impulse response. `centred` is for pixels minus 128. Every value inside an inverse FFT without shifts is
 * an average of output values, so this limits all of its stages too.
 */
export function worstOutput(gain: Float64Array, w: number, h: number): { plain: number; centred: number } {
  const { re } = ifft2({ w, h, re: gain, im: new Float64Array(gain.length) });
  let up = 0;
  let down = 0;
  for (const v of re) if (v > 0) up += v; else down -= v;
  return { plain: 255 * Math.max(up, down), centred: 128 * (up + down) };
}

/** Extra bits that hold `worst` in a word of full scale 2^exp. An overshoot of up to one grey level may clip. */
export const extraBits = (worst: number, exp: number) => Math.max(0, Math.ceil(Math.log2((worst - 1) / 2 ** exp)));

/** Multiply by a real gain in [0, 1], stored in the twiddle format. */
export function applyGain(s: FixedSpectrum, gain: Float64Array, mode: Rounding): FixedSpectrum {
  const tf = twiddleFrac(s.coefBits);
  const re = s.re.slice();
  const im = s.im.slice();
  const round = rounder(tf, mode);
  const one = 2 ** tf;
  for (let i = 0; i < re.length; i++) {
    const g = Math.floor(gain[i] * one + 0.5);
    re[i] = round(re[i] * g);
    im[i] = round(im[i] * g);
  }
  return { ...s, re, im };
}

export const spectrumScale = (s: FixedSpectrum) => 2 ** (s.exp - (s.bits - 1));

/** Largest integer whose square is at most v. */
export function isqrt(v: number): number {
  let r = Math.floor(Math.sqrt(v));
  while (r * r > v) r--;
  while ((r + 1) * (r + 1) <= v) r++;
  return r;
}
