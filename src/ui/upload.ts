import { SIDE } from '../engine/images.ts';
import { type Plane, plane } from '../engine/plane.ts';
import { h } from './dom.ts';

/** The middle square of a picture, 256 pixels wide and grey. Throws if the browser cannot open it. */
export async function readImage(f: Blob): Promise<Plane> {
  const bmp = await createImageBitmap(f);
  const side = Math.min(bmp.width, bmp.height);
  const c = h('canvas', { width: SIDE, height: SIDE });
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff'; // behind transparent pixels
  ctx.fillRect(0, 0, SIDE, SIDE);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, SIDE, SIDE);
  bmp.close();
  const { data } = ctx.getImageData(0, 0, SIDE, SIDE);
  const img = plane(SIDE, SIDE);
  for (let i = 0; i < img.data.length; i++) img.data[i] = Math.round(0.299 * data[4 * i] + 0.587 * data[4 * i + 1] + 0.114 * data[4 * i + 2]);
  return img;
}

/** Takes a file that is dropped anywhere on the page, or pasted. */
export function acceptAnywhere(take: (f: File) => void) {
  const carries = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
  const over = (on: boolean) => document.body.classList.toggle('dropping', on);
  addEventListener('dragover', (e) => {
    if (!carries(e)) return;
    e.preventDefault(); // or the browser would leave the page and open the file
    over(true);
  });
  addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) over(false); // the pointer left the window
  });
  addEventListener('drop', (e) => {
    if (!carries(e)) return;
    e.preventDefault();
    over(false);
    const f = e.dataTransfer!.files[0];
    if (f) take(f);
  });
  addEventListener('paste', (e) => {
    const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
    if (f) take(f);
  });
}
