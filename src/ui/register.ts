import { MAX_BITS, MIN_BITS } from '../engine/fixed.ts';
import type { Store } from '../state.ts';
import { fmt, h } from './dom.ts';

export interface Word {
  /** What the word holds, such as "Output pixel". */
  name: string;
  code: number;
  /** Fraction bits. Negative when one step is worth more than 1. */
  frac: number;
  signed: boolean;
}

const SUPER = '⁰¹²³⁴⁵⁶⁷⁸⁹';
/** 2^e as a short label: 128, ½, 2⁻⁵. */
export function weight(e: number): string {
  if (e >= 0 && e <= 13) return String(2 ** e);
  if (e < 0 && e >= -3) return ['½', '¼', '⅛'][-e - 1];
  return `2${e < 0 ? '⁻' : ''}${[...String(Math.abs(e))].map((c) => SUPER[Number(c)]).join('')}`;
}

/** Two's complement bits, most significant first. */
export const bitsOf = (code: number, bits: number): number[] => {
  const u = code < 0 ? code + 2 ** bits : code;
  return Array.from({ length: bits }, (_, i) => Math.floor(u / 2 ** (bits - 1 - i)) % 2);
};

/** The word itself: shows the bits of the inspected value, and is dragged to change its length. */
export class Register {
  readonly el: HTMLElement;
  private cells: { el: HTMLElement; bit: HTMLElement; weight: HTMLElement }[] = [];
  private strip: HTMLElement;
  private title = h('p', { class: 'reg-title' });
  private format = h('p', { class: 'reg-format' });

  constructor(store: Store) {
    for (let i = 0; i < MAX_BITS; i++) {
      const bit = h('b');
      const w = h('small');
      this.cells.push({ el: h('span', { class: 'cell' }, bit, w), bit, weight: w });
    }
    this.strip = h('div', {
      class: 'strip', role: 'slider', tabindex: 0, 'aria-label': 'Word length', 'aria-valuemin': MIN_BITS, 'aria-valuemax': MAX_BITS,
    }, h('div', { class: 'cells', 'aria-hidden': 'true' }, ...this.cells.map((c) => c.el)));
    const set = (bits: number) => {
      const b = Math.max(MIN_BITS, Math.min(MAX_BITS, bits));
      if (b !== store.state.bits) store.set({ bits: b });
    };
    const at = (e: PointerEvent) => {
      const box = this.strip.getBoundingClientRect();
      set(Math.ceil(((e.clientX - box.left) / box.width) * MAX_BITS));
    };
    // A finger may be about to scroll the page, so it only counts once it moves sideways or lets go. A scroll cancels it instead.
    let from: PointerEvent | null = null;
    this.strip.addEventListener('pointerdown', (e) => {
      this.strip.setPointerCapture(e.pointerId);
      from = e.pointerType === 'mouse' ? null : e;
      if (!from) at(e);
    });
    this.strip.addEventListener('pointermove', (e) => {
      if (!this.strip.hasPointerCapture(e.pointerId)) return;
      if (from && Math.abs(e.clientX - from.clientX) <= Math.max(4, Math.abs(e.clientY - from.clientY))) return;
      from = null;
      at(e);
    });
    this.strip.addEventListener('pointerup', (e) => {
      if (this.strip.hasPointerCapture(e.pointerId)) at(e);
    });
    this.strip.addEventListener('keydown', (e) => {
      const b = store.state.bits;
      const to = { ArrowRight: b + 1, ArrowUp: b + 1, ArrowLeft: b - 1, ArrowDown: b - 1, PageUp: b + 4, PageDown: b - 4, Home: MIN_BITS, End: MAX_BITS }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      set(to);
    });
    this.el = h('section', { class: 'register', 'aria-label': 'Fixed-point word' }, h('div', { class: 'reg-head' }, this.title, this.format), this.strip);
  }

  update(bits: number, word: Word) {
    const digits = bitsOf(word.code, bits);
    const integer = bits - word.frac - (word.signed ? 1 : 0);
    this.title.replaceChildren(h('strong', {}, `${bits}-bit word`), `${word.name} = ${fmt(word.code * 2 ** -word.frac, 6)}`);
    const parts = [word.signed ? '1 sign' : '', integer > 0 ? `${Math.min(integer, bits - (word.signed ? 1 : 0))} integer` : '', word.frac > 0 ? `${Math.min(word.frac, bits)} fraction` : ''].filter(Boolean);
    this.format.textContent = `${parts.join(' + ')} bits. Smallest step: ${fmt(2 ** -word.frac)}`;
    this.cells.forEach(({ el, bit, weight: w }, i) => {
      const e = bits - 1 - i - word.frac;
      const on = i < bits;
      const kind = !on ? 'off' : word.signed && i === 0 ? 'sign' : e >= 0 ? 'int' : 'frac';
      el.className = `cell ${kind}${on && digits[i] ? ' one' : ''}${on && e === -1 && i > 0 ? ' point' : ''}${i === bits - 1 ? ' last' : ''}`;
      bit.textContent = on ? String(digits[i]) : '';
      w.textContent = !on ? '' : kind === 'sign' ? '±' : weight(e);
    });
    this.strip.setAttribute('aria-valuenow', String(bits));
    this.strip.setAttribute('aria-valuetext', `${bits} bits: ${this.format.textContent}`);
  }
}
