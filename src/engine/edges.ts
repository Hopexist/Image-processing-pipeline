import { convolve } from './convolve.ts';
import { type FixedConvolution, type FixedPlane, type Rounding, encode, fixedConvolve, isqrt, pixels, shiftRound, toReal } from './fixed.ts';
import { GRADIENTS, type GradientId, gaussian } from './kernels.ts';
import { type Border, type Plane, plane } from './plane.ts';

/** Why Canny kept or dropped a pixel. Kept pixels are 3 and 4. */
export const VERDICT = { faint: 0, notPeak: 1, unlinked: 2, linked: 3, strong: 4 } as const;
export type Verdict = (typeof VERDICT)[keyof typeof VERDICT];

export const TAN_22_5 = Math.SQRT2 - 1;

/** 0: across x. 1: across y. 2: down-right or up-left. 3: down-left or up-right. `tan` is tan(22.5°) times `one`. */
export function sector(gx: number, gy: number, tan: number, one: number): 0 | 1 | 2 | 3 {
  const x = Math.abs(gx);
  const y = Math.abs(gy) * one;
  if (y < x * tan) return 0;
  if (y > x * (tan + 2 * one)) return 1; // tan(67.5°) = tan(22.5°) + 2
  return gx < 0 !== gy < 0 ? 3 : 2;
}

/**
 * Canny's last three steps on any gradient: keep ridge tops, threshold twice, and keep weak pixels
 * that touch a strong one. Ties go to the left or upper pixel, as in OpenCV.
 */
export function canny(gx: Plane, gy: Plane, mag: Plane, low: number, high: number, tan: number, one: number): Uint8Array {
  const { w, h } = gx;
  const m = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : mag.data[y * w + x]);
  const out = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const v = mag.data[i];
    if (!(v > low)) continue;
    const s = sector(gx.data[i], gy.data[i], tan, one);
    const peak = s === 0 ? v > m(x - 1, y) && v >= m(x + 1, y)
      : s === 1 ? v > m(x, y - 1) && v >= m(x, y + 1)
        : s === 2 ? v > m(x - 1, y - 1) && v > m(x + 1, y + 1)
          : v > m(x + 1, y - 1) && v > m(x - 1, y + 1);
    if (!peak) out[i] = VERDICT.notPeak;
    else if (v > high) {
      out[i] = VERDICT.strong;
      stack.push(i);
    } else out[i] = VERDICT.unlinked;
  }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    const y = (i - x) / w;
    for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) for (let k = Math.max(0, x - 1); k <= Math.min(w - 1, x + 1); k++) {
      const n = j * w + k;
      if (out[n] === VERDICT.unlinked) {
        out[n] = VERDICT.linked;
        stack.push(n);
      }
    }
  }
  return out;
}

/** root: the integer square root of x² + y². sum: |x| + |y|. mix: the larger one plus 3/8 of the smaller. */
export type GradientSize = 'root' | 'sum' | 'mix';

/** Largest result for |x| and |y| up to 1. */
const GROWTH: Record<GradientSize, number> = { root: Math.SQRT2, sum: 2, mix: 11 / 8 };

/** Size of the integer vector (x, y) as an unsigned integer. */
export function vectorSize(x: number, y: number, how: GradientSize, mode: Rounding): number {
  if (how === 'root') return isqrt(x ** 2 + y ** 2); // always rounds down
  const a = Math.abs(x);
  const b = Math.abs(y);
  // The mix is two shifts and two additions. They are exact, and the last three bits are then rounded off once.
  return how === 'sum' ? a + b : shiftRound(8 * Math.max(a, b) + 3 * Math.min(a, b), 3, mode);
}

export interface EdgeOptions {
  gradient: GradientId;
  /** 0 skips the smoothing. */
  sigma: number;
  /** Grey levels per pixel. */
  low: number;
  high: number;
  border: Border;
  /** How fixed point gets the size of the gradient. Floating point always takes the root. */
  size: GradientSize;
}

export interface Edges {
  gx: Plane;
  gy: Plane;
  /** Grey levels per pixel. */
  mag: Plane;
  verdict: Uint8Array;
}

const scaled = (p: Plane, k: number) => {
  const out = plane(p.w, p.h);
  for (let i = 0; i < out.data.length; i++) out.data[i] = p.data[i] * k;
  return out;
};

export function floatEdges(img: Plane, o: EdgeOptions): Edges {
  const g = GRADIENTS[o.gradient];
  const smooth = o.sigma > 0 ? convolve(img, gaussian(o.sigma), o.border) : img;
  const gx = convolve(smooth, g.x, o.border);
  const gy = convolve(smooth, g.y, o.border);
  const mag = plane(img.w, img.h);
  for (let i = 0; i < mag.data.length; i++) mag.data[i] = Math.sqrt(gx.data[i] ** 2 + gy.data[i] ** 2);
  // A clean step has two equally steep pixels. Without the last bits of the doubles they really tie, and the rule for ties decides.
  const tidy = { ...mag, data: mag.data.map((v) => Math.round(v * 2 ** 30) / 2 ** 30) };
  const verdict = canny(gx, gy, tidy, o.low * g.norm, o.high * g.norm, TAN_22_5, 1);
  return { gx: scaled(gx, 1 / g.norm), gy: scaled(gy, 1 / g.norm), mag: scaled(mag, 1 / g.norm), verdict };
}

export interface FixedEdges extends Edges {
  /** Magnitude as stored: unsigned, before the division by the kernel norm that only the display needs. */
  code: FixedPlane;
  /** The convolutions behind it. */
  stages: { smooth: FixedConvolution | null; x: FixedConvolution; y: FixedConvolution };
  saturated: number;
}

/** Same steps with every stored value in `bits`: smoothed pixels, gradients, their size, thresholds. Kernels and tan(22.5°) have `coefBits`. */
export function fixedEdges(img: Plane, o: EdgeOptions, bits: number, mode: Rounding, coefBits = bits): FixedEdges {
  const g = GRADIENTS[o.gradient];
  const blur = o.sigma > 0 ? fixedConvolve(pixels(img), gaussian(o.sigma), bits, mode, o.border, coefBits) : null;
  const smooth = blur?.out ?? pixels(img);
  const stages = { smooth: blur, x: fixedConvolve(smooth, g.x, bits, mode, o.border, coefBits), y: fixedConvolve(smooth, g.y, bits, mode, o.border, coefBits) };
  const x = stages.x.out;
  const y = stages.y.out;
  const code: FixedPlane = { ...x, data: new Float64Array(x.data.length), signed: false, lo: 0, hi: GROWTH[o.size] * x.hi, saturated: 0 };
  // Both parts have a sign bit that the size does not need, so it fits the word. Only |x| + |y| can miss, by one step, if both are at the negative end.
  const top = 2 ** bits - 1;
  for (let i = 0; i < code.data.length; i++) code.data[i] = Math.min(top, vectorSize(x.data[i], y.data[i], o.size, mode));
  const tf = coefBits - 1;
  const verdict = canny(x, y, code, encode(o.low * g.norm, x.frac), encode(o.high * g.norm, x.frac), encode(TAN_22_5, tf), 2 ** tf);
  const real = (p: FixedPlane) => scaled(toReal(p), 1 / g.norm);
  return { gx: real(x), gy: real(y), mag: real(code), verdict, code, stages, saturated: smooth.saturated + x.saturated + y.saturated };
}
