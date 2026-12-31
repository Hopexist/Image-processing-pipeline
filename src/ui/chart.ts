import type { SweepRow } from '../engine/pipeline.ts';
import { MAX_BITS, MIN_BITS } from '../engine/fixed.ts';
import { fmt, h, scroller, svg } from './dom.ts';

export type SeriesKey = 'conv' | 'gradient' | 'fftHalf' | 'fftBlock' | 'fftGuard';
export const SERIES: { key: SeriesKey; name: string; cls: string }[] = [
  { key: 'conv', name: 'Convolution', cls: 's-conv' },
  { key: 'gradient', name: 'Edge gradient', cls: 's-grad' },
  { key: 'fftHalf', name: 'FFT, halve every stage', cls: 's-half' },
  { key: 'fftBlock', name: 'FFT, block scaling', cls: 's-block' },
  { key: 'fftGuard', name: 'FFT, guard bits', cls: 's-guard' },
];

/** The reader's text size, 1 at the default. Labels grow with it, and so does the room for them. */
const K = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
const H = 240 + 60 * K;
const [L, R, T, B] = [36 * K, 10 * K, 10, 44 * K];
const [TOP_DB, LOW_DB] = [150, -20];
const Y = (db: number) => T + ((TOP_DB - Math.max(LOW_DB, Math.min(TOP_DB, db))) / (TOP_DB - LOW_DB)) * (H - T - B);

export const db = (v: number) => (Number.isFinite(v) ? `${fmt(v)} dB` : 'exact');

/** PSNR against word length. The current word length is marked, and a click changes it. */
export class SweepChart {
  readonly el: HTMLElement;
  readonly table: HTMLElement;
  private root = svg('svg', { role: 'img', 'aria-label': 'Line chart of PSNR against word length. The table below has the same numbers.' });
  private hover = svg('line', { class: 'hover', y1: T, y2: H - B, visibility: 'hidden' });
  private tip = h('div', { class: 'tip', hidden: true });
  private body = h('tbody');
  private rows: SweepRow[] = [];
  private bits = MIN_BITS;
  private model = false;
  private thin = h('li', { hidden: true }, svg('svg', { viewBox: '0 0 26 8', 'aria-hidden': 'true' }, svg('line', { class: 'line model', x1: 1, x2: 25, y1: 4, y2: 4 })), 'Thin line: predicted');
  /** One unit is one CSS pixel, so text keeps its size on a phone. */
  private w = 800;
  private target: number;

  constructor(target: number, onpick: (bits: number) => void) {
    this.target = target;
    const plot = h('div', { class: 'plot', style: `height:${H}px` }, this.root, this.tip);
    new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width);
      if (w && w !== this.w) {
        this.w = w;
        this.draw();
      }
    }).observe(plot);
    const at = (e: PointerEvent | MouseEvent) => {
      const x = e.clientX - this.root.getBoundingClientRect().left;
      return Math.max(MIN_BITS, Math.min(MAX_BITS, Math.round(MIN_BITS + ((x - L) / (this.w - L - R)) * (MAX_BITS - MIN_BITS))));
    };
    this.root.addEventListener('pointermove', (e) => this.show(at(e)));
    this.root.addEventListener('pointerleave', () => this.show(null));
    this.root.addEventListener('click', (e) => onpick(at(e)));
    this.el = h('div', { class: 'sweep' },
      h('p', { class: 'axis-title' }, 'PSNR against floating point, in dB. Higher is closer.'),
      plot,
      h('ul', { class: 'legend' }, ...SERIES.map((s) => h('li', {}, svg('svg', { viewBox: '0 0 26 8', 'aria-hidden': 'true' }, svg('line', { class: `line ${s.cls}`, x1: 1, x2: 25, y1: 4, y2: 4 })), s.name)), this.thin));
    this.table = scroller('Results by word length', h('table', {}, h('thead', {}, h('tr', {}, ...['Bits', ...SERIES.map((s) => s.name), 'Edge pixels that differ'].map((t) => h('th', { scope: 'col' }, t)))), this.body));
  }

  private predicted(row: SweepRow, key: SeriesKey, unit = '') {
    const v = row.predicted[key];
    return v === null ? null : h('small', {}, `predicted ${fmt(v)}${unit}`);
  }

  private x(bits: number) {
    return L + ((bits - MIN_BITS) / (MAX_BITS - MIN_BITS)) * (this.w - L - R);
  }

  private show(bits: number | null) {
    const row = this.rows.find((r) => r.bits === bits);
    this.tip.hidden = !row;
    this.hover.setAttribute('visibility', row ? 'visible' : 'hidden');
    if (!row) return;
    const x = this.x(row.bits);
    this.hover.setAttribute('x1', String(x));
    this.hover.setAttribute('x2', String(x));
    this.tip.replaceChildren(h('strong', {}, `${row.bits} bits`), ...SERIES.map((s) => h('span', {}, h('i', { class: s.cls }), s.name, h('b', {}, db(row[s.key])), this.model && this.predicted(row, s.key, ' dB'))));
    // Beside the line where it fits, and never past the edge of a narrow chart.
    const room = this.tip.offsetWidth;
    const left = x + 12 + room <= this.w ? x + 12 : x - 12 - room;
    this.tip.style.left = `${Math.max(0, Math.min(this.w - room, left))}px`;
  }

  private draw() {
    const { w } = this;
    this.root.setAttribute('viewBox', `0 0 ${w} ${H}`);
    const text = (x: number, y: number, anchor: string, t: string) => svg('text', { class: 'tick', x, y, 'text-anchor': anchor }, t);
    const line = (cls: string, x1: number, y1: number, x2: number, y2: number) => svg('line', { class: cls, x1, y1, x2, y2 });
    const now = this.x(this.bits);
    const every = w < 250 * K ? 6 : w < 500 * K ? 3 : 2;
    const ticks = Array.from({ length: (MAX_BITS - MIN_BITS) / every + 1 }, (_, i) => MIN_BITS + i * every);
    const path = (cls: string, points: [number, number][]) => svg('path', { class: `line ${cls}`, d: points.map(([b, v], i) => `${i ? 'L' : 'M'}${this.x(b).toFixed(1)} ${Y(v).toFixed(1)}`).join('') });
    const predictions = !this.model ? [] : SERIES.map((s) => path(`${s.cls} model`, this.rows.flatMap((r) => (r.predicted[s.key] === null ? [] : [[r.bits, r.predicted[s.key]!]]))));
    this.root.replaceChildren(
      ...[0, 50, 100, 150].flatMap((v) => [line('grid', L, Y(v), w - R, Y(v)), text(L - 7, Y(v) + 4 * K, 'end', String(v))]),
      ...ticks.map((b) => text(this.x(b), H - B + 18 * K, 'middle', String(b))),
      text((L + w - R) / 2, H - 6 * K, 'middle', 'Word length (bits)'),
      line('target', L, Y(this.target), w - R, Y(this.target)),
      ...(w < 500 * K ? [] : [text(w - R, Y(this.target) + 16 * K, 'end', `Above ${this.target} dB the difference is hard to see`)]),
      line('cursor', now, T, now, H - B), this.hover,
      ...predictions, ...SERIES.map((s) => path(s.cls, this.rows.map((r) => [r.bits, r[s.key]]))));
  }

  update(rows: SweepRow[], bits: number, model: boolean) {
    this.rows = rows;
    this.model = model;
    this.thin.hidden = !model;
    this.bits = bits;
    this.draw();
    this.body.replaceChildren(...rows.map((r) => h('tr', { class: r.bits === bits ? 'now' : undefined }, h('th', { scope: 'row' }, String(r.bits)),
      ...SERIES.map((s) => h('td', {}, db(r[s.key]), model && this.predicted(r, s.key))), h('td', {}, r.edgesTotal ? `${r.edgesDiffer} of ${r.edgesTotal}` : 'no edges'))));
  }
}
