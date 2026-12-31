import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { STEPS, stateOf } from '../../src/demo.ts';
import { runConvolution, runEdges, runFourier } from '../../src/engine/pipeline.ts';
import { plane } from '../../src/engine/plane.ts';
import { settings } from '../../src/state.ts';

const camera = plane(256, 256, Float64Array.from(readFileSync(new URL('../../public/images/camera.gray', import.meta.url))));

it('the demo says what the engine measures', () => {
  const [blur, noisy, clean, smart, edges] = STEPS.map((s) => stateOf(s));
  for (const s of [blur, noisy, clean, smart, edges]) expect(s.image).toBe('camera');
  expect([blur.bits, noisy.bits, clean.bits, smart.bits, edges.bits]).toEqual([10, 10, 16, 13, 10]);
  expect(runConvolution(camera, settings(blur)).error.rms).toBeLessThan(0.5); // too small to see
  expect(runFourier(camera, settings(noisy)).error.psnr).toBeLessThan(25);
  expect(runFourier(camera, settings(clean)).error.psnr).toBeGreaterThan(50);
  expect(runFourier(camera, settings(smart)).error.psnr).toBeGreaterThan(50);
  const { both, onlyFloat, onlyFixed } = runEdges(camera, settings(edges)).agreement;
  expect(onlyFloat + onlyFixed).toBeGreaterThan(0);
  expect(both).toBeGreaterThan(10 * (onlyFloat + onlyFixed));
});
