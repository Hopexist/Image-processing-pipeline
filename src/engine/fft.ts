import { type Border, type Plane, borderIndex, plane } from './plane.ts';
import type { Kernel } from './kernels.ts';

export interface Spectrum {
  w: number;
  h: number;
  re: Float64Array;
  im: Float64Array;
}

export const isPowerOfTwo = (n: number) => Number.isInteger(n) && n > 0 && Number.isInteger(Math.log2(n));

/** Swap samples into bit-reversed order, for `n` samples from `at`, `step` apart. */
export function bitReverse(re: Float64Array, im: Float64Array, at: number, step: number, n: number) {
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const a = at + i * step;
      const b = at + j * step;
      [re[a], re[b]] = [re[b], re[a]];
      [im[a], im[b]] = [im[b], im[a]];
    }
  }
}

/** cos and -sin of 2*pi*k/n, for k < n/2. Exact at the quarter turn. */
export function twiddles(n: number) {
  const cos = new Float64Array(n >> 1);
  const sin = new Float64Array(n >> 1);
  for (let k = 0; k < n >> 1; k++) {
    cos[k] = 4 * k === n ? 0 : Math.cos((2 * Math.PI * k) / n);
    sin[k] = 4 * k === n ? -1 : k === 0 ? 0 : -Math.sin((2 * Math.PI * k) / n);
  }
  return { cos, sin };
}

/** Radix-2 decimation in time, in place. */
function fftLine(re: Float64Array, im: Float64Array, at: number, step: number, n: number, tw: { cos: Float64Array; sin: Float64Array }, inverse: boolean) {
  bitReverse(re, im, at, step, n);
  for (let len = 2; len <= n; len *= 2) {
    const half = len / 2;
    const stride = n / len;
    for (let k = 0; k < half; k++) {
      const wr = tw.cos[k * stride];
      const wi = inverse ? -tw.sin[k * stride] : tw.sin[k * stride];
      for (let i = k; i < n; i += len) {
        const a = at + i * step;
        const b = a + half * step;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }
}

function transform(s: Spectrum, inverse: boolean): Spectrum {
  const { w, h } = s;
  if (!isPowerOfTwo(w) || !isPowerOfTwo(h)) throw new Error(`The FFT needs power-of-two sides, not ${w} × ${h}`);
  const re = s.re.slice();
  const im = s.im.slice();
  const tw = twiddles(w);
  for (let y = 0; y < h; y++) fftLine(re, im, y * w, 1, w, tw, inverse);
  const th = twiddles(h);
  for (let x = 0; x < w; x++) fftLine(re, im, x, w, h, th, inverse);
  if (inverse) for (let i = 0; i < re.length; i++) {
    re[i] /= w * h;
    im[i] /= w * h;
  }
  return { w, h, re, im };
}

/** Unnormalised forward transform: bin 0 is the sum of all pixels. */
export const fft2 = (p: Plane): Spectrum => transform({ w: p.w, h: p.h, re: p.data, im: new Float64Array(p.data.length) }, false);
export const ifft2 = (s: Spectrum): Spectrum => transform(s, true);

/** Signed frequency of bin k, in cycles per pixel. */
export const binFrequency = (k: number, n: number) => (k < n / 2 ? k : k - n) / n;

export type FilterKind = 'none' | 'low' | 'high' | 'band';
export type FilterShape = 'ideal' | 'gauss' | 'butter';

/** Radial gain in [0, 1] per bin, in FFT order. `cutoff` and `width` are cycles per pixel. */
export function radialFilter(w: number, h: number, kind: FilterKind, shape: FilterShape, cutoff: number, width: number): Float64Array {
  const out = new Float64Array(w * h).fill(1);
  if (kind === 'none') return out;
  const low = (f: number, c: number) => {
    if (c <= 0) return 0;
    if (shape === 'ideal') return f <= c ? 1 : 0;
    if (shape === 'gauss') return Math.exp((-Math.LN2 / 2) * (f / c) ** 2); // half power at the cutoff
    return 1 / Math.sqrt(1 + (f / c) ** 4); // second-order Butterworth
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const f = Math.sqrt(binFrequency(x, w) ** 2 + binFrequency(y, h) ** 2);
    out[y * w + x] = kind === 'low' ? low(f, cutoff)
      : kind === 'high' ? 1 - low(f, cutoff)
        : low(f, cutoff + width / 2) * (1 - low(f, Math.max(0, cutoff - width / 2)));
  }
  return out;
}

/** The convolution theorem at work: same result as `convolve`, through two forward FFTs and an inverse. */
export function convolveFft(img: Plane, kernel: Kernel, border: Border): Plane {
  const r = (kernel.size - 1) / 2;
  const side = (n: number) => 2 ** Math.ceil(Math.log2(n + 2 * r + kernel.size - 1));
  const W = side(img.w);
  const H = side(img.h);
  const a = plane(W, H);
  for (let y = 0; y < img.h + 2 * r; y++) for (let x = 0; x < img.w + 2 * r; x++) {
    const sy = borderIndex(y - r, img.h, border);
    const sx = borderIndex(x - r, img.w, border);
    if (sy >= 0 && sx >= 0) a.data[y * W + x] = img.data[sy * img.w + sx];
  }
  const b = plane(W, H);
  for (let j = 0; j < kernel.size; j++) for (let i = 0; i < kernel.size; i++) b.data[j * W + i] = kernel.c[j * kernel.size + i];
  const A = fft2(a);
  const B = fft2(b);
  for (let i = 0; i < W * H; i++) {
    const re = A.re[i] * B.re[i] - A.im[i] * B.im[i];
    A.im[i] = A.re[i] * B.im[i] + A.im[i] * B.re[i];
    A.re[i] = re;
  }
  const back = ifft2(A);
  const out = plane(img.w, img.h);
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) out.data[y * img.w + x] = back.re[(y + 2 * r) * W + x + 2 * r];
  return out;
}
