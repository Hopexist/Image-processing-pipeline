import type { Plane } from '../engine/plane.ts';
import { SIDE } from '../engine/images.ts';
import { h } from './dom.ts';

/** Colour of one pixel, packed the way canvas memory holds it: red in the lowest byte, then green, blue and alpha. */
export type Paint = (i: number) => number;

const pack = (r: number, g: number, b: number) => (0xff000000 | (Math.round(b) << 16) | (Math.round(g) << 8) | Math.round(r)) >>> 0;
const GREYS = Uint32Array.from({ length: 256 }, (_, v) => pack(v, v, v));

/** Values from 0 to 255 as grey. Anything outside is clipped. */
export const greyPaint = (at: (i: number) => number): Paint => (i) => {
  const v = at(i);
  return GREYS[v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0];
};

/** One pixel buffer for every canvas of a size, because a new one per picture keeps the garbage collector busy. */
let buffer: ImageData | null = null;
const holds = new WeakMap<HTMLCanvasElement, string>();

/** With a `key`, a canvas that was last painted under the same key is left alone. */
export function paint(canvas: HTMLCanvasElement, at: Paint, key = '') {
  if (key && holds.get(canvas) === key) return;
  holds.set(canvas, key);
  const ctx = canvas.getContext('2d')!;
  if (buffer?.width !== canvas.width || buffer.height !== canvas.height) buffer = ctx.createImageData(canvas.width, canvas.height);
  const words = new Uint32Array(buffer.data.buffer);
  for (let i = 0; i < words.length; i++) words[i] = at(i);
  ctx.putImageData(buffer, 0, 0);
}

type Rgb = [number, number, number];
const themeColour = (name: string): Rgb => {
  const hex = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
};

/** Cyan where fixed reads low, magenta where it reads high, neutral grey where they agree. */
export function errorPaint(float: Plane, fixed: Plane, max: number): Paint {
  const [mid, low, high] = ['--even', '--float', '--fixed'].map(themeColour);
  // One entry per step of an 8-bit colour, from all cyan over neutral to all magenta.
  const table = Uint32Array.from({ length: 511 }, (_, k) => {
    const [pole, t] = [k < 255 ? low : high, Math.abs(k - 255) / 255];
    return pack(...mid.map((v, c) => v + (pole[c] - v) * t) as Rgb);
  });
  if (max <= 0) return () => table[255];
  return (i) => {
    const t = (fixed.data[i] - float.data[i]) / max;
    const strength = (255 * Math.sqrt(Math.min(1, Math.abs(t))) + 0.5) | 0; // square root, so that small errors show
    return table[t < 0 ? 255 - strength : 255 + strength];
  };
}

/** Shared edges in grey, edges of one path only in that path's colour. */
export function edgePaint(float: Uint8Array, fixed: Uint8Array): Paint {
  const [mid, low, high, both] = ['--even', '--float', '--fixed', '--line'].map((name) => pack(...themeColour(name)));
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
