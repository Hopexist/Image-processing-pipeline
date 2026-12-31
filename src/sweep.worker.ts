import { type LimitCell, MAP_BITS, type Settings, SWEEP_BITS, type SweepRow, limiter, sweeper } from './engine/pipeline.ts';
import type { Plane } from './engine/plane.ts';

export interface SweepRequest {
  img: Plane;
  settings: Settings;
  /** Also measure every pair of data and coefficient lengths. */
  map: boolean;
}
export type SweepMessage = { row: SweepRow } | { cell: LimitCell };

const post = (m: SweepMessage) => self.postMessage(m);
self.onmessage = ({ data }: MessageEvent<SweepRequest>) => {
  const run = sweeper(data.img, data.settings);
  for (const bits of SWEEP_BITS) post({ row: run(bits) });
  if (!data.map) return;
  const pair = limiter(data.img, data.settings);
  for (const coef of MAP_BITS) for (const bits of MAP_BITS) post({ cell: pair(bits, coef) });
};
