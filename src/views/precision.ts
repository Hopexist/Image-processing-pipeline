import { type LimitCell, MAP_BITS, type Settings, type SweepRow, SWEEP_BITS, bitsFor, type runConvolution } from '../engine/pipeline.ts';
import type { Plane } from '../engine/plane.ts';
import type { Store } from '../state.ts';
import { SERIES, SweepChart } from '../ui/chart.ts';
import type { SweepMessage, SweepRequest } from '../sweep.worker.ts';
import { h } from '../ui/dom.ts';
import { coefField, segmented, toggle } from '../ui/fields.ts';
import { LimitMap } from '../ui/limits.ts';
import type { View } from './view.ts';

const TARGET = 50;

/** `changed` asks for a repaint. */
export function precisionView(store: Store, changed: () => void): View<ReturnType<typeof runConvolution>> {
  const chart = new SweepChart(TARGET, (bits) => store.set({ bits }));
  const main = h('div', { class: 'precision' }, chart.el);
  const cards = h('dl', { class: 'needs' });
  const map = new LimitMap((bits, coef) => store.set({ bits, coef }));
  let worker: Worker | null = null;
  let rows: SweepRow[] = [];
  /** The map covers every pair of lengths, so it outlives a change of either. */
  let cells: LimitCell[] = [];
  let mapped = '';
  let timer = 0;
  let input: { img: Plane; settings: Settings };
  let conv: ReturnType<typeof runConvolution>;
  let failed = false;
  /** A new upload keeps its name, so it always counts as a new image. */
  let uploads = 0;
  const done = () => rows.length === SWEEP_BITS.length;
  const mapDone = () => cells.length === MAP_BITS.length ** 2;
  const retry = h('button', { type: 'button', class: 'again', onclick: () => {
    start(0);
    changed();
  } }, 'Measure again');
  const start = (wait: number) => {
    rows = [];
    if (!mapDone()) cells = [];
    failed = false;
    worker?.terminate();
    clearTimeout(timer);
    main.setAttribute('aria-busy', 'true');
    timer = window.setTimeout(() => {
      worker = new Worker(new URL('../sweep.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<SweepMessage>) => {
        if ('row' in data) rows.push(data.row);
        else cells.push(data.cell);
        if (done() && mapDone()) main.removeAttribute('aria-busy');
        changed();
      };
      worker.onerror = () => { // most likely its script could not be fetched
        failed = true;
        main.removeAttribute('aria-busy');
        changed();
      };
      worker.postMessage({ ...input, map: !mapDone() } satisfies SweepRequest);
    }, wait);
  };
  const which = segmented(store, 'map', 'Operation', [['conv', 'Convolution'], ['fft', 'FFT']]);
  return {
    task: 'conv',
    main,
    detail: h('div', { class: 'detail wide-detail' }, h('div', {}, h('h2', {}, `Shortest word that reaches ${TARGET} dB`), cards), chart.table,
      h('section', { class: 'limits-part' }, h('h2', {}, 'Which word sets the limit?'), which.el, map.el)),
    fields: [
      { el: h('div', { hidden: true }), sync: which.sync }, // drawn beside its map
      coefField(store, 'Word length of coefficients and twiddles'),
      segmented(store, 'rounding', 'Rounding', [['nearest', 'Nearest'], ['even', 'Half to even'], ['truncate', 'Truncate']]),
      toggle(store, 'model', 'Show the predicted noise'),
      { el: h('p', { class: 'note' }, 'The chart measures the kernel, edge and filter settings you chose in the other tools, on this image.'), sync: () => {} },
    ],
    about: [
      'PSNR compares the error with the full range of 255 grey levels. At 50 dB the typical error is 0.8 grey levels, less than one step of an 8-bit display.',
      'Each extra bit halves the rounding error, which is worth about 6 dB. That gives the lines their common slope. What differs is where they start.',
      'Bumps in the convolution line are real. The coefficients also round to the word length, and some lengths happen to suit a kernel better than others.',
      'The prediction is the textbook one: every rounding adds an independent error, spread evenly over one step. It is best for long words. Short words do better in the FFT than predicted, because most waves are then smaller than one step. They are rounded to nothing, and cost only their own small size. Long words do about 2 dB worse on all but the zone plate, because the errors are not independent. The spectrum of an image is mirrored, so its errors are mirrored too, and more of them end up in the picture. Edges and the FFT have no prediction while they work on the convolved image, and neither does a gradient without the square root.',
      'Coefficients and data need not have the same length. A convolution wants its coefficients about as long as its data. The twiddles of an FFT can be shorter: with 16-bit data that halves at every stage, 10-bit twiddles still reach 50 dB on all five images.',
    ],
    prepare(img, settings, state) {
      input = { img, settings };
      const key = JSON.stringify([state.image === 'upload' ? ++uploads : state.image, { ...settings, bits: 0, coefBits: 0 }]);
      if (key !== mapped) cells = [];
      mapped = key;
      start(150);
    },
    accept(result) {
      conv = result;
    },
    paint({ bits, coef, map: shown, model }) {
      chart.update(rows, bits, model === 1);
      map.update(cells, shown, bits, coef);
      if (failed) main.append(retry);
      else retry.remove();
      cards.replaceChildren(...SERIES.flatMap((s) => {
        const b = done() ? bitsFor(rows, s.key, TARGET) : null;
        return [h('dt', {}, s.name), h('dd', {}, failed ? '–' : !done() ? '…' : b === null ? 'more than 24 bits' : `${b} bits`)];
      }));
    },
    probe({ x, y }) {
      const { out } = conv.fixed;
      return { name: `Convolved pixel (${x}, ${y})`, code: out.data[y * out.w + x], frac: out.frac, signed: true };
    },
    verdict() {
      if (failed) return 'The measurement could not start. Check your connection, then measure again.';
      if (!done()) return `Measuring word length ${rows.length + 1} of ${SWEEP_BITS.length}.`;
      const c = bitsFor(rows, 'conv', TARGET);
      const candidates = (['fftHalf', 'fftBlock', 'fftGuard'] as const).map((k) => bitsFor(rows, k, TARGET)).filter((v) => v !== null);
      const f = candidates.length ? Math.min(...candidates) : null;
      return `To match floating point to ${TARGET} dB, this convolution needs ${c === null ? 'more than 24' : c} bits and the FFT needs ${f === null ? 'more than 24' : f}.`;
    },
  };
}
