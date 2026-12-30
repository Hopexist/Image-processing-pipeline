import type { Plane } from '../engine/plane.ts';
import { SIDE } from '../engine/images.ts';
import { h } from './dom.ts';

type Rgb = [number, number, number];
/** Fills one pixel of an RGBA buffer. */
export type Paint = (i: number) => number | Rgb;

export function paint(canvas: HTMLCanvasElement, at: Paint) {
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(canvas.width, canvas.height);
  for (let i = 0; i < canvas.width * canvas.height; i++) {
    const v = at(i);
    for (let c = 0; c < 3; c++) img.data[4 * i + c] = typeof v === 'number' ? v : v[c];
    img.data[4 * i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

const themeColour = (name: string): Rgb => {
  const hex = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
};
const mix = (a: Rgb, b: Rgb, t: number) => a.map((v, i) => v + (b[i] - v) * t) as Rgb;

/** Cyan where fixed reads low, magenta where it reads high, neutral grey where they agree. */
export function errorPaint(float: Plane, fixed: Plane, max: number): Paint {
  const [mid, low, high] = ['--even', '--float', '--fixed'].map(themeColour);
  return (i) => {
    if (max <= 0) return mid;
    const t = Math.max(-1, Math.min(1, (fixed.data[i] - float.data[i]) / max));
    return mix(mid, t < 0 ? low : high, Math.sqrt(Math.abs(t))); // square root, so that small errors show
  };
}

/** Shared edges in grey, edges of one path only in that path's colour. */
export function edgePaint(float: Uint8Array, fixed: Uint8Array): Paint {
  const [mid, low, high, both] = ['--even', '--float', '--fixed', '--line'].map(themeColour);
  return (i) => (float[i] >= 3 ? (fixed[i] >= 3 ? both : low) : fixed[i] >= 3 ? high : mid);
}

const newCanvas = () => h('canvas', { width: SIDE, height: SIDE, 'aria-hidden': 'true' });

export interface FrameOptions {
  label: string;
  onpick: (x: number, y: number) => void;
  /** Two layers with a divider: floating point on the left, fixed point on the right. */
  wipe?: boolean;
}

/** One image with the inspected pixel marked. A click or the arrow keys move the mark. */
export class Frame {
  readonly el: HTMLElement;
  readonly base = newCanvas();
  readonly over = newCanvas();
  readonly caption = h('figcaption');
  private mark = h('span', { class: 'mark', 'aria-hidden': 'true' });
  private view: HTMLElement;
  private x = 0;
  private y = 0;

  constructor(o: FrameOptions) {
    this.view = h('div', { class: 'view', tabindex: 0, role: 'group', 'aria-label': `${o.label}. Arrow keys move the inspected point.` }, this.base, o.wipe ? this.over : null, this.mark);
    const clamp = (v: number) => Math.max(0, Math.min(SIDE - 1, v));
    this.view.addEventListener('click', (e) => {
      const b = this.view.getBoundingClientRect();
      o.onpick(clamp(Math.floor(((e.clientX - b.left) / b.width) * SIDE)), clamp(Math.floor(((e.clientY - b.top) / b.height) * SIDE)));
    });
    this.view.addEventListener('keydown', (e) => {
      if (e.target !== this.view) return;
      const step = e.shiftKey ? 10 : 1;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (!d) return;
      e.preventDefault();
      o.onpick(clamp(this.x + d[0]), clamp(this.y + d[1]));
    });
    if (o.wipe) this.view.append(this.divider());
    this.el = h('figure', { class: 'frame' }, this.view, this.caption);
  }

  private divider() {
    const el = h('div', { class: 'wipe', role: 'slider', tabindex: 0, 'aria-label': 'Divider: floating point on the left, fixed point on the right', 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('i'));
    let split = 50;
    const set = (v: number) => {
      split = Math.max(0, Math.min(100, v));
      this.view.style.setProperty('--split', `${split}%`);
      el.setAttribute('aria-valuenow', String(Math.round(split)));
    };
    set(split);
    el.addEventListener('pointerdown', (e) => el.setPointerCapture(e.pointerId));
    el.addEventListener('pointermove', (e) => {
      if (!el.hasPointerCapture(e.pointerId)) return;
      const b = this.view.getBoundingClientRect();
      set(((e.clientX - b.left) / b.width) * 100);
    });
    el.addEventListener('click', (e) => e.stopPropagation()); // letting go of the divider is not a pick
    el.addEventListener('keydown', (e) => {
      const to = { ArrowLeft: split - 5, ArrowRight: split + 5, Home: 0, End: 100 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      set(to);
    });
    return el;
  }

  moveTo(x: number, y: number) {
    this.x = x;
    this.y = y;
    this.mark.style.left = `${((x + 0.5) / SIDE) * 100}%`;
    this.mark.style.top = `${((y + 0.5) / SIDE) * 100}%`;
  }
}
