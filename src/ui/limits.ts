import { type LimitCell, MAP_BITS } from '../engine/pipeline.ts';
import { fmt, h, whole } from './dom.ts';

type LimitKey = 'conv' | 'fft';
const LAST = MAP_BITS[MAP_BITS.length - 1];
const STEP = MAP_BITS[1] - MAP_BITS[0];

/** PSNR for every pair of word lengths, and a line where the thing that limits it changes. */
export class LimitMap {
  readonly el: HTMLElement;
  private body = h('tbody');
  private note = h('p');
  private tds = new Map<string, HTMLTableCellElement>();
  private cells = new Map<string, LimitCell>();

  constructor(onpick: (bits: number, coef: number) => void) {
    for (const coef of [...MAP_BITS].reverse()) {
      this.body.append(h('tr', {}, h('th', { scope: 'row' }, String(coef)), ...MAP_BITS.map((bits) => {
        const td = h('td', { onclick: () => onpick(bits, coef) });
        this.tds.set(`${bits},${coef}`, td);
        return td;
      })));
    }
    this.el = h('div', { class: 'limits' },
      h('table', {},
        h('caption', {}, 'PSNR in dB. Data bits run across, coefficient bits run up.'),
        this.body,
        h('tfoot', {}, h('tr', {}, h('td'), ...MAP_BITS.map((b) => h('th', { scope: 'col' }, String(b)))))),
      this.note);
  }

  /** dB gained by two more bits of data and of coefficients. At the end of the scale, the step before it stands in. */
  private gains(key: LimitKey, bits: number, coef: number) {
    const [b, c] = [Math.min(bits, LAST - STEP), Math.min(coef, LAST - STEP)];
    const at = (x: number, y: number) => {
      const v = this.cells.get(`${x},${y}`)?.[key];
      return v === undefined ? NaN : Math.min(v, 200); // exact is worth a finite amount, so that gains compare
    };
    return { data: at(b + STEP, c) - at(b, c), coef: at(b, c + STEP) - at(b, c) };
  }

  update(cells: LimitCell[], key: LimitKey, bits: number, coef: number) {
    this.cells = new Map(cells.map((c) => [`${c.bits},${c.coef}`, c]));
    const limitedByCoef = (b: number, c: number) => {
      const g = this.gains(key, b, c);
      return Number.isNaN(g.data + g.coef) ? null : g.coef > g.data;
    };
    const [nb, nc] = [bits, coef || bits].map((v) => v - (v % STEP));
    for (const c of MAP_BITS) for (const b of MAP_BITS) {
      const td = this.tds.get(`${b},${c}`)!;
      const v = this.cells.get(`${b},${c}`)?.[key];
      td.textContent = v === undefined ? '' : Number.isFinite(v) ? whole(Math.round(v)) : '∞';
      td.style.setProperty('--level', v === undefined ? '0%' : `${Math.max(0, Math.min(1, v / 150)) * 55}%`);
      const here = limitedByCoef(b, c);
      const differs = (x: number, y: number) => here !== null && x <= LAST && y <= LAST && limitedByCoef(x, y) !== null && limitedByCoef(x, y) !== here;
      td.className = `${differs(b + STEP, c) ? 'cut-right ' : ''}${differs(b, c + STEP) ? 'cut-top ' : ''}${b === nb && c === nc ? 'now' : ''}`;
    }
    this.el.dataset.kind = key;
    const g = this.gains(key, nb, nc);
    this.note.textContent = Number.isNaN(g.data + g.coef) ? 'Measuring the map.'
      : Math.abs(g.data) < 0.05 && Math.abs(g.coef) < 0.05 ? `With ${nb}-bit data and ${nc}-bit coefficients, more bits change nothing, so neither sets a limit.`
      : `With ${nb}-bit data and ${nc}-bit coefficients, ${g.coef > g.data ? 'the coefficients' : 'the data'} set the limit: two more bits there gain ${fmt(Math.max(g.coef, g.data))} dB, and two more ${g.coef > g.data ? 'data' : 'coefficient'} bits ${this.change(Math.min(g.coef, g.data))}. Below and right of the thick line the coefficients set the limit, on the other side the data.`;
  }

  private change(v: number) {
    return Math.abs(v) < 0.05 ? 'change nothing' : v < 0 ? `lose ${fmt(-v)} dB` : `gain ${fmt(v)} dB`;
  }
}
