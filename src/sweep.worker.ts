import { type Settings, SWEEP_BITS, sweeper } from './engine/pipeline.ts';
import type { Plane } from './engine/plane.ts';

self.onmessage = (e: MessageEvent<{ img: Plane; settings: Settings }>) => {
  const run = sweeper(e.data.img, e.data.settings);
  for (const bits of SWEEP_BITS) self.postMessage(run(bits));
};
