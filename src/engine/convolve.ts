import { type Border, type Plane, borderIndex, plane } from './plane.ts';
import type { Kernel } from './kernels.ts';

/**
 * True 2-D convolution: out[y][x] = sum of k[j][i] * in[y - j][x - i], centred.
 * The fixed-point path runs this same loop on integers, so only the number format differs.
 */
export function convolve(img: Plane, kernel: Kernel, border: Border): Plane {
  const { w, h, data } = img;
  const { size, c } = kernel;
  const r = (size - 1) / 2;
  // Extend the image once, so the inner loop has no border test.
  const pw = w + 2 * r;
  const padded = new Float64Array(pw * (h + 2 * r));
  const xs = Array.from({ length: pw }, (_, i) => borderIndex(i - r, w, border));
  for (let y = 0; y < h + 2 * r; y++) {
    const sy = borderIndex(y - r, h, border);
    if (sy < 0) continue;
    for (let x = 0; x < pw; x++) if (xs[x] >= 0) padded[y * pw + x] = data[sy * w + xs[x]];
  }
  const taps: { at: number; c: number }[] = [];
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const v = c[j * size + i];
    if (v !== 0) taps.push({ at: (size - 1 - j) * pw + (size - 1 - i), c: v });
  }
  const out = plane(w, h);
  const acc = out.data;
  for (const t of taps) {
    const weight = t.c;
    for (let y = 0; y < h; y++) {
      const from = y * pw + t.at;
      const to = y * w;
      for (let x = 0; x < w; x++) acc[to + x] += weight * padded[from + x];
    }
  }
  return out;
}
