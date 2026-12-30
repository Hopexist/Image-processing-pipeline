import { type Plane, plane } from './plane.ts';

export const SIDE = 256;

/** Concentric rings whose frequency grows from 0 at the centre to 0.5 cycles per pixel at the edge. */
export function zonePlate(n = SIDE): Plane {
  const p = plane(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const r2 = (x - n / 2) ** 2 + (y - n / 2) ** 2;
    p.data[y * n + x] = Math.round(127.5 + 127.5 * Math.cos((Math.PI * r2) / n));
  }
  return p;
}

/** Test chart: smooth ramp, step wedge, discs of falling contrast and line pairs of rising frequency. */
export function testChart(n = SIDE): Plane {
  const p = plane(n, n);
  const u = n / 256;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const X = x / u;
    const Y = y / u;
    let v = 128;
    if (Y < 40) v = X;
    else if (Y < 80) v = Math.floor(X / 32) * 36;
    else if (Y < 168) {
      const i = Math.min(3, Math.floor(X / 64));
      if (Math.hypot(X - (i * 64 + 32), Y - 124) < 24) v = 128 + [100, 40, 16, 6][i];
    } else {
      const i = Math.min(4, Math.floor(X / 51.2));
      const period = [16, 8, 6, 4, 2][i];
      const vertical = Y < 212;
      v = ((vertical ? x : y) % period) < period / 2 ? 232 : 24;
    }
    p.data[y * n + x] = Math.min(255, Math.max(0, Math.round(v)));
  }
  return p;
}
