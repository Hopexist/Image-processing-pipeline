import type { Kernel } from './kernels.ts';
import { convolve } from './convolve.ts';
import { type Border, type Plane, plane } from './plane.ts';
import { type Spectrum, bitReverse, isPowerOfTwo, twiddles } from './fft.ts';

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
  return (v) => shiftRound(v, s, mode);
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
}

/** Most fraction bits that still let every coefficient fit a signed word of `bits`. */
export function encodeKernel(kernel: Kernel, bits: number): CoefficientCode {
  const top = 2 ** (bits - 1);
  for (let frac = 26; ; frac--) {
    const c = kernel.c.map((v) => encode(v, frac));
    if (!c.every((v) => v >= -top && v < top)) continue;
    // Drop trailing zeros shared by all codes: integer kernels need no fraction bits.
    while (frac > 0 && c.every((v) => v % 2 === 0)) {
      if (c.every((v) => v === 0)) return { c, frac: 0 };
      for (let i = 0; i < c.length; i++) c[i] /= 2;
      frac--;
    }
    return { c, frac };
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
 */
export function fixedConvolve(input: FixedPlane, kernel: Kernel, bits: number, mode: Rounding, border: Border): FixedConvolution {
  const coef = encodeKernel(kernel, bits);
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
export type Scaling = 'half' | 'block' | 'none';

/** Value of a bin = code * 2^(exp - (bits - 1)). The exponent is shared by the whole frame. */
export interface FixedSpectrum extends Spectrum {
  bits: number;
  exp: number;
  /** Right shift applied in each butterfly stage, rows first. Negative is a left shift. */
  shifts: number[];
  saturated: number;
}

/** One pixel step is 1/256 of full scale, so an 8-bit pixel needs a 9-bit signed word to be exact. */
export function pixelsToWords(p: Plane, bits: number, mode: Rounding): FixedSpectrum {
  const re = new Float64Array(p.data.length);
  for (let i = 0; i < re.length; i++) re[i] = Math.min(2 ** (bits - 1) - 1, shiftRound(p.data[i], 9 - bits, mode));
  return { w: p.w, h: p.h, re, im: new Float64Array(re.length), bits, exp: 8, shifts: [], saturated: 0 };
}

/** Twiddles use 2 integer bits including the sign, so that 1 and -1 are exact. */
export const twiddleFrac = (bits: number) => bits - 2;

/**
 * Radix-2 decimation in time. Every butterfly output is rounded once, after the shift for its stage.
 * All rows finish a stage before the next one starts, because block scaling shares one shift per stage.
 *
 * half:  shift by 1 in every forward stage. Safe for any input, and costs one bit per stage.
 * block: shift by just enough for the largest value in the frame.
 * none:  never shift. Overflow clips.
 * The inverse of a scaled spectrum needs no shift, except in block mode.
 */
export function fixedTransform(s: FixedSpectrum, inverse: boolean, scaling: Scaling, mode: Rounding): FixedSpectrum {
  const { w, h, bits } = s;
  if (!isPowerOfTwo(w) || !isPowerOfTwo(h)) throw new Error(`The FFT needs power-of-two sides, not ${w} × ${h}`);
  const re = s.re.slice();
  const im = s.im.slice();
  const top = 2 ** (bits - 1);
  const tf = twiddleFrac(bits);
  const one = 2 ** tf;
  const shifts: number[] = [];
  let saturated = 0;

  const pass = (n: number, lines: number, lineStep: number, step: number) => {
    const t = twiddles(n);
    const cos = t.cos.map((v) => encode(v, tf));
    const sin = t.sin.map((v) => encode(v, tf));
    for (let l = 0; l < lines; l++) bitReverse(re, im, l * lineStep, step, n);
    for (let len = 2; len <= n; len *= 2) {
      let shift = scaling === 'half' && !inverse ? 1 : 0;
      if (scaling === 'block') {
        let max = 0;
        for (let i = 0; i < re.length; i++) {
          const a = Math.abs(re[i]);
          const b = Math.abs(im[i]);
          if (a > max) max = a;
          if (b > max) max = b;
        }
        // |a + wb| grows a component by at most 1 + sqrt(2). Two codes of margin cover rounding.
        shift = max === 0 ? 0 : Math.max(-tf, Math.ceil(Math.log2((max * (1 + Math.SQRT2)) / (top - 2)))) + 0; // + 0 turns -0 into 0
      }
      shifts.push(shift);
      // Multiplying by a power of two is exact, and so is adding a half to these sizes.
      const inv = 2 ** -(tf + shift);
      const bias = mode === 'truncate' ? 0 : 0.5;
      const even = mode === 'even';
      const put = (v: number) => {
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
      for (let k = 0; k < half; k++) {
        const wr = cos[k * stride];
        const wi = inverse ? -sin[k * stride] : sin[k * stride];
        const reach = half * step;
        // Walk memory in order: the tighter of the two steps goes in the inner loop.
        const inner = step === 1 ? { count: n / len, by: len } : { count: lines, by: lineStep };
        const outer = step === 1 ? { count: lines, by: lineStep } : { count: n / len, by: len * step };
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
    }
  };
  pass(w, h, w, 1);
  pass(h, w, 1, w);
  const exp = s.exp + shifts.reduce((a, b) => a + b, 0) - (inverse ? Math.log2(w * h) : 0);
  return { w, h, re, im, bits, exp, shifts, saturated: s.saturated + saturated };
}

/** Multiply by a real gain in [0, 1], stored in the twiddle format. */
export function applyGain(s: FixedSpectrum, gain: Float64Array, mode: Rounding): FixedSpectrum {
  const tf = twiddleFrac(s.bits);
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
