import { type Settings, type SweepRow, SWEEP_BITS, bitsFor, runConvolution } from '../engine/pipeline.ts';
import type { Plane } from '../engine/plane.ts';
import type { Store } from '../state.ts';
import { SERIES, SweepChart } from '../ui/chart.ts';
import { h } from '../ui/dom.ts';
import { segmented } from '../ui/fields.ts';
import type { View } from './view.ts';

const TARGET = 50;

/** `changed` asks for a repaint. */
export function precisionView(store: Store, changed: () => void): View {
  const chart = new SweepChart(TARGET, (bits) => store.set({ bits }));
  const main = h('div', { class: 'precision' }, chart.el);
  const cards = h('dl', { class: 'needs' });
  let worker: Worker | null = null;
  let rows: SweepRow[] = [];
  let timer = 0;
  let input: { img: Plane; settings: Settings };
  let conv: ReturnType<typeof runConvolution>;
  let failed = false;
  const done = () => rows.length === SWEEP_BITS.length;
  const retry = h('button', { type: 'button', class: 'again', onclick: () => {
    start(0);
    changed();
  } }, 'Measure again');
  const start = (wait: number) => {
    rows = [];
    failed = false;
    worker?.terminate();
    clearTimeout(timer);
    main.setAttribute('aria-busy', 'true');
    timer = window.setTimeout(() => {
      worker = new Worker(new URL('../sweep.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e: MessageEvent<SweepRow>) => {
        rows.push(e.data);
        if (done()) main.removeAttribute('aria-busy');
        changed();
      };
      worker.onerror = () => { // most likely its script could not be fetched
        failed = true;
        main.removeAttribute('aria-busy');
        changed();
      };
      worker.postMessage(input);
    }, wait);
  };
  return {
    main,
    detail: h('div', { class: 'detail wide-detail' }, h('div', {}, h('h2', {}, `Shortest word that reaches ${TARGET} dB`), cards), chart.table),
    fields: [
      segmented(store, 'rounding', 'Rounding', [['nearest', 'Nearest'], ['even', 'Half to even'], ['truncate', 'Truncate']]),
      { el: h('p', { class: 'note' }, 'The chart measures the kernel, edge and filter settings you chose in the other tools, on this image.'), sync: () => {} },
    ],
    about: [
      'PSNR compares the error with the full range of 255 grey levels. At 50 dB the typical error is 0.8 grey levels, less than one step of an 8-bit display.',
      'Each extra bit halves the rounding error, which is worth about 6 dB. That gives the lines their common slope. What differs is where they start.',
      'Bumps in the convolution line are real. The coefficients also round to the word length, and some lengths happen to suit a kernel better than others.',
    ],
    compute(img, settings) {
      input = { img, settings };
      start(150);
    },
    paint({ bits }) {
      conv = runConvolution(input.img, { ...input.settings, bits });
      chart.update(rows, bits);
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
