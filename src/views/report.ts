import { type Settings, type SweepRow, SWEEP_BITS, bitsFor, onOriginal, type runReport } from '../engine/pipeline.ts';
import type { Plane } from '../engine/plane.ts';
import type { State, Store } from '../state.ts';
import type { SweepMessage, SweepRequest } from '../sweep.worker.ts';
import { db } from '../ui/chart.ts';
import { fmt, h } from '../ui/dom.ts';
import { Frame, greyPaint, paint } from '../ui/frame.ts';
import { type View, wipeCaption } from './view.ts';

const TARGET = 50;
type Key = 'conv' | 'gradient' | 'fftHalf' | 'fftGuard';

/** All three operations on one picture, with the bits each of them needs. `changed` asks for a repaint. */
export function reportView(store: Store, changed: () => void): View<ReturnType<typeof runReport>> {
  const pick = (x: number, y: number) => store.set({ x, y });
  const frames = [['Convolved image', 'Convolved'], ['Edge image', 'Edges'], ['Rebuilt image', 'Rebuilt']]
    .map(([label, what]) => ({ what, frame: new Frame({ label, onpick: pick, wipe: true }) }));
  const [conv, edges, fourier] = frames.map((f) => f.frame);
  /** Built once, so that a button keeps its focus while the measurements come in. */
  const line = (name: string, i: number, key: Key, patch: Partial<State>) => {
    const [now, shortest] = [h('td'), h('strong')];
    const el = h('tr', {}, h('th', { scope: 'row' }, h('button', { type: 'button', class: 'plain', onclick: () => store.set(patch) }, name)), now, h('td', {}, shortest));
    return { el, i, key, now, shortest };
  };
  const lines = [
    line('Convolution', 0, 'conv', { tab: 'conv' }),
    line('Edge gradient', 0, 'gradient', { tab: 'edges' }),
    line('FFT, halve every stage', 0, 'fftHalf', { tab: 'fourier', scaling: 'half', centre: 'none' }),
    line('FFT, guard bits, average out', 1, 'fftGuard', { tab: 'fourier', scaling: 'guard', centre: 'mean' }),
  ];
  const psnrHead = h('th', { scope: 'col' });
  const needs = h('div', { class: 'report-part' }, h('h2', {}, 'How many bits it needs'),
    h('table', { class: 'pairs' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Operation'), psnrHead, h('th', { scope: 'col' }, `Shortest word for ${TARGET} dB`))),
      h('tbody', {}, ...lines.map((l) => l.el))));
  const facts = h('dl', { class: 'steps' });
  const detail = h('div', { class: 'detail wide-detail' }, needs, h('div', { class: 'report-part' }, h('h2', {}, 'What is in the picture'), facts));
  let r: ReturnType<typeof runReport>;
  /** The plain FFT, and the one with guard bits and the average taken out. Each has a sweep of its own. */
  let sweeps: { worker: Worker | null; rows: SweepRow[] }[] = [];
  let input: { img: Plane; settings: Settings };
  let timer = 0;
  let failed = false;
  const done = () => sweeps.length > 0 && sweeps.every((s) => s.rows.length === SWEEP_BITS.length);
  const start = (wait: number) => {
    for (const s of sweeps) s.worker?.terminate();
    failed = false;
    clearTimeout(timer);
    const mine = sweeps = [0, 1].map(() => ({ worker: null as Worker | null, rows: [] as SweepRow[] }));
    conv.el.parentElement!.setAttribute('aria-busy', 'true');
    const settle = () => conv.el.parentElement!.removeAttribute('aria-busy');
    timer = window.setTimeout(() => (['none', 'mean'] as const).forEach((centre, i) => {
      const worker = mine[i].worker = new Worker(new URL('../sweep.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<SweepMessage>) => {
        if ('row' in data) mine[i].rows.push(data.row);
        if (done()) settle();
        changed();
      };
      worker.onerror = () => {
        failed = true;
        settle();
        changed();
      };
      worker.postMessage({ img: input.img, settings: { ...onOriginal(input.settings), centre }, map: false } satisfies SweepRequest);
    }), wait);
  };
  const retry = h('button', { type: 'button', class: 'again', onclick: () => {
    start(0);
    changed();
  } }, 'Measure again');
  const need = (i: number, key: Key) => (done() ? bitsFor(sweeps[i].rows, key, TARGET) : null);
  const words = (b: number | null) => (b === null ? 'more than 24 bits' : `${b} bits`);
  const save = (name: string, canvas: HTMLCanvasElement) => h('button', { type: 'button', 'aria-label': `Save ${name}.png`, onclick: () => canvas.toBlob((blob) => {
    const a = h('a', { href: URL.createObjectURL(blob!), download: `${name}-${shownBits}-bit.png` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }) }, `${name}.png`);
  let shownBits = store.state.bits;
  /** Counts results. The pictures are painted once for each, and not again for every measurement. */
  let results = 0;
  return {
    task: 'report',
    main: h('div', { class: 'frames' }, ...frames.map((f) => f.frame.el)),
    detail,
    fields: [
      { el: h('p', { class: 'note' }, 'The report uses the kernel, edge and filter settings you chose in the other tools, each on the original picture.'), sync: () => {} },
      { el: h('div', { class: 'field export' }, h('span', {}, 'Save the fixed-point pictures'), h('div', {}, save('convolved', conv.over), save('edges', edges.over), save('rebuilt', fourier.over))), sync: () => {} },
    ],
    about: [
      'Every picture here has the floating-point result left of the line and the fixed-point result right of it, at the word length of the row of bits.',
      'The report then tries every length from 6 to 24 bits. It gives the shortest one that stays within 50 dB of floating point, a typical error of 0.8 grey levels, at that length and every longer one.',
      'For the FFT, the average brightness is one large number that uses up the word before the detail gets any of it. Taking it out first saves bits, as long as each stage shifts only as far as it has to. Halving at every stage gains nothing from it.',
      'Your picture is cropped to a square, scaled to 256 × 256 pixels and made grey. It never leaves this device.',
    ],
    prepare(img, settings) {
      input = { img, settings };
      start(150);
    },
    accept(result, _, settings) {
      r = result;
      shownBits = settings.bits;
      results++;
    },
    paint(s) {
      const { conv: c, edges: e, fourier: f } = r;
      const lift = c.signed ? (v: number) => 128 + v / 2 : (v: number) => v;
      const base = f.gain[0] === 0 ? 128 : 0;
      const key = String(results);
      paint(conv.base, greyPaint((i) => lift(c.float.data[i])), key);
      paint(conv.over, greyPaint((i) => lift(c.real.data[i])), key);
      paint(edges.base, greyPaint((i) => (e.float.verdict[i] >= 3 ? 20 : 245)), key);
      paint(edges.over, greyPaint((i) => (e.fixed.verdict[i] >= 3 ? 20 : 245)), key);
      paint(fourier.base, greyPaint((i) => base + f.float.data[i]), key);
      paint(fourier.over, greyPaint((i) => base + f.fixed.data[i]), key);
      for (const { frame, what } of frames) frame.caption.replaceChildren(...wipeCaption(what));
      table(s);
    },
    probe({ x, y }) {
      for (const { frame } of frames) frame.moveTo(x, y);
      const { out } = r.conv.fixed;
      return { name: `Convolved pixel (${x}, ${y})`, code: out.data[y * out.w + x], frac: out.frac, signed: true };
    },
    verdict() {
      if (failed) return 'The measurement could not start. Check your connection, then measure again.';
      if (!done()) return `Measuring your picture: ${sweeps.reduce((n, s) => n + s.rows.length, 0)} of ${2 * SWEEP_BITS.length} runs done.`;
      const [plain, better] = [need(0, 'fftHalf'), need(1, 'fftGuard')];
      return `For this picture the convolution needs ${words(need(0, 'conv'))}, the edge gradient ${words(need(0, 'gradient'))} and the FFT ${words(plain)}.${better !== null && (plain === null || better < plain) ? ` With guard bits, and the average taken out first, the FFT needs only ${better}.` : ''}`;
    },
  };

  function table({ bits }: State) {
    psnrHead.textContent = `PSNR at ${bits} bits`;
    for (const { i, key, now, shortest } of lines) {
      const row = sweeps[i].rows.find((x) => x.bits === bits);
      now.textContent = row ? db(row[key]) : failed ? '–' : '…';
      shortest.textContent = done() ? words(need(i, key)) : failed ? '–' : '…';
    }
    if (failed) needs.append(retry);
    else retry.remove();
    const { mean, deviation, min, max, fine } = r.facts;
    const { both, onlyFloat, onlyFixed } = r.edges.agreement;
    const all = both + onlyFloat;
    const rows: [string, string][] = [
      ['Average brightness', `${fmt(mean)} of 255`],
      ['Contrast', `${fmt(deviation)} grey levels around the average`],
      ['Darkest and brightest', `${min} and ${max}`],
      ['Fine detail', fine === null ? 'none: the picture is flat' : `${fmt(100 * fine)}% of the variation is in waves shorter than 8 px`],
      ['Edges', all ? `${all} pixels, ${fmt((100 * all) / r.edges.float.verdict.length)}% of the picture` : 'none at these thresholds'],
      [`Edge pixels that differ at ${bits} bits`, String(onlyFloat + onlyFixed)],
    ];
    facts.replaceChildren(...rows.flatMap(([a, b]) => [h('dt', {}, a), h('dd', {}, b)]));
  }
}
