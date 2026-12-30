/** A grey image or any other 2-D field, row by row. */
export interface Plane {
  w: number;
  h: number;
  data: Float64Array;
}

export const plane = (w: number, h: number, data = new Float64Array(w * h)): Plane => ({ w, h, data });

/** What a filter reads beyond the edge of the image. */
export type Border = 'zero' | 'replicate' | 'mirror' | 'wrap';

/** Index to read for position i on an axis of n samples, or -1 for a zero. */
export function borderIndex(i: number, n: number, border: Border): number {
  if (i >= 0 && i < n) return i;
  switch (border) {
    case 'zero': return -1;
    case 'replicate': return i < 0 ? 0 : n - 1;
    case 'wrap': return ((i % n) + n) % n;
    case 'mirror': { // the edge pixel is not repeated: c b | a b c | b a
      if (n === 1) return 0;
      const period = 2 * (n - 1);
      const k = ((i % period) + period) % period;
      return k < n ? k : period - k;
    }
  }
}

/** The 8-bit image a display or the next stage receives. */
export function toBytes(p: Plane): Plane {
  const out = plane(p.w, p.h);
  for (let i = 0; i < out.data.length; i++) out.data[i] = Math.min(255, Math.max(0, Math.floor(p.data[i] + 0.5)));
  return out;
}
