import type { Plane } from './plane.ts';

export interface ErrorStats {
  /** Root mean square and largest absolute difference, in the units of the planes. */
  rms: number;
  max: number;
  mean: number;
  /** dB against a peak of 255. Infinity when the planes are equal. */
  psnr: number;
}

export function compare(reference: Plane, test: Plane): ErrorStats {
  let sq = 0;
  let max = 0;
  let sum = 0;
  const n = reference.data.length;
  for (let i = 0; i < n; i++) {
    const e = test.data[i] - reference.data[i];
    sq += e * e;
    sum += e;
    max = Math.max(max, Math.abs(e));
  }
  const rms = Math.sqrt(sq / n);
  // Below this the difference is the float reference's own rounding, not the fixed-point word.
  return { rms, max, mean: sum / n, psnr: rms < 1e-10 ? Infinity : 20 * Math.log10(255 / rms) };
}

export interface EdgeAgreement {
  both: number;
  onlyFloat: number;
  onlyFixed: number;
  /** Shared edge pixels over all edge pixels, 0 to 1. NaN when neither found an edge. */
  overlap: number;
}

export function compareEdges(a: Uint8Array, b: Uint8Array): EdgeAgreement {
  let both = 0;
  let onlyFloat = 0;
  let onlyFixed = 0;
  for (let i = 0; i < a.length; i++) {
    const p = a[i] >= 3;
    const q = b[i] >= 3;
    if (p && q) both++;
    else if (p) onlyFloat++;
    else if (q) onlyFixed++;
  }
  return { both, onlyFloat, onlyFixed, overlap: both / (both + onlyFloat + onlyFixed) };
}
