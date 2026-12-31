import { MAX_BITS, MIN_BITS } from '../engine/fixed.ts';
import type { State, Store } from '../state.ts';
import { h } from './dom.ts';

export interface Field {
  el: HTMLElement;
  sync(s: State): void;
}
type KeyOf<T> = { [K in keyof State]: State[K] extends T ? K : never }[keyof State];

let uid = 0;
const nextId = (p: string) => `${p}-${++uid}`;

export function slider(store: Store, o: { key: KeyOf<number>; label: string; min: number; max: number; step: number; unit?: string; then?: (v: number) => Partial<State> }): Field {
  const id = nextId('n');
  const range = h('input', { type: 'range', id, min: o.min, max: o.max, step: o.step });
  const out = h('output', { for: id });
  range.addEventListener('input', () => {
    const v = Number(range.value);
    store.set({ [o.key]: v, ...o.then?.(v) });
  });
  return {
    el: h('div', { class: 'field slider' }, h('label', { for: id }, o.label), out, range),
    sync(s) {
      const v = s[o.key];
      range.value = String(v);
      range.style.setProperty('--fill', `${((v - o.min) / (o.max - o.min)) * 100}%`);
      out.textContent = `${v}${o.unit ? ` ${o.unit}` : ''}`;
      range.setAttribute('aria-valuetext', out.textContent);
    },
  };
}

export function select(store: Store, key: KeyOf<string>, label: string, options: [string, string][]): Field {
  const id = nextId('s');
  const el = h('select', { id, onchange: () => store.set({ [key]: el.value }) }, ...options.map(([v, t]) => h('option', { value: v }, t)));
  return {
    el: h('div', { class: 'field' }, h('label', { for: id }, label), el),
    sync: (s) => void (el.value = String(s[key])),
  };
}

/** The word length of the constants. It follows the register until a length is chosen. */
export function coefField(store: Store, label = 'Word length of the coefficients'): Field {
  const id = nextId('c');
  const lengths = Array.from({ length: MAX_BITS - MIN_BITS + 1 }, (_, i) => MIN_BITS + i);
  const el = h('select', { id, onchange: () => store.set({ coef: Number(el.value) }) }, h('option', { value: 0 }, 'Same as the data'), ...lengths.map((b) => h('option', { value: b }, `${b} bits`)));
  return { el: h('div', { class: 'field' }, h('label', { for: id }, label), el), sync: (s) => void (el.value = String(s.coef)) };
}

export function toggle(store: Store, key: KeyOf<number>, label: string): Field {
  const box = h('input', { type: 'checkbox', onchange: () => store.set({ [key]: box.checked ? 1 : 0 }) });
  return { el: h('label', { class: 'field toggle' }, box, label), sync: (s) => void (box.checked = s[key] === 1) };
}

/** Radio buttons drawn as one segmented control. */
export function segmented(store: Store, key: KeyOf<string>, label: string, options: [string, string][]): Field {
  const name = nextId('r');
  const inputs = options.map(([v]) => h('input', { type: 'radio', name, value: v, onchange: () => store.set({ [key]: v }) }));
  return {
    el: h('fieldset', { class: 'field segmented' }, h('legend', {}, label),
      h('div', {}, ...options.map(([, t], i) => h('label', {}, inputs[i], h('span', {}, t))))),
    sync: (s) => inputs.forEach((el) => void (el.checked = el.value === s[key])),
  };
}
