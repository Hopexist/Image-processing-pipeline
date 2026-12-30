import type { Settings } from '../engine/pipeline.ts';
import type { ErrorStats } from '../engine/metrics.ts';
import type { Plane } from '../engine/plane.ts';
import type { State } from '../state.ts';
import { fmt, h } from '../ui/dom.ts';
import type { Field } from '../ui/fields.ts';
import type { Word } from '../ui/register.ts';

/** One tool. It builds its DOM once. `compute` is the slow part and runs only when its inputs change. */
export interface View {
  main: HTMLElement;
  detail: HTMLElement;
  fields: Field[];
  /** Plain explanation, shown last. */
  about: string[];
  compute(img: Plane, settings: Settings, state: State): void;
  paint(state: State): void;
  /** Mark the inspected point, fill the detail panel and return the word to show in the register. */
  probe(state: State): Word;
  verdict(state: State): string;
}

export const wipeCaption = (what: string) => [h('span', { class: 'is-float' }, 'Floating point'), h('span', { class: 'what' }, what), h('span', { class: 'is-fixed' }, 'Fixed point')];

export const errorCaption = (max: number, unit: string) => max > 0
  ? [h('span', { class: 'is-float' }, `−${fmt(max)}`), h('span', { class: 'bar', 'aria-hidden': 'true' }), h('span', { class: 'is-fixed' }, `+${fmt(max)}`), h('span', { class: 'what' }, `Fixed minus float, ${unit}`)]
  : [h('span', { class: 'what' }, 'Fixed minus float: no difference')];

export const quality = (e: ErrorStats, unit: string) => Number.isFinite(e.psnr)
  ? `typically ${fmt(e.rms)} and at most ${fmt(e.max)} ${unit} away from floating point (PSNR ${fmt(e.psnr)} dB)`
  : 'identical to floating point';

/** Rows of label, float value, fixed value. */
export const pairTable = (rows: [string, string, string][]) => h('table', { class: 'pairs' },
  h('thead', {}, h('tr', {}, h('td'), h('th', { scope: 'col', class: 'is-float' }, 'Float'), h('th', { scope: 'col', class: 'is-fixed' }, 'Fixed'))),
  h('tbody', {}, ...rows.map(([a, b, c]) => h('tr', {}, h('th', { scope: 'row' }, a), h('td', {}, b), h('td', {}, c)))));
