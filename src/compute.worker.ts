import { type Request, TASKS } from './compute.ts';

/** Every buffer in a result, once. Handing them over is free, and copying them is not. */
function buffers(value: unknown, found = new Set<Transferable>()): Set<Transferable> {
  if (ArrayBuffer.isView(value)) found.add(value.buffer as ArrayBuffer);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) buffers(v, found);
  return found;
}

self.onmessage = ({ data: { task, img, settings } }: MessageEvent<Request>) => {
  const result = TASKS[task](img, settings);
  self.postMessage(result, { transfer: [...buffers(result)] });
};
