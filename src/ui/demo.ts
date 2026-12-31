import { STEPS, stateOf } from '../demo.ts';
import type { State, Store } from '../state.ts';
import { h } from './dom.ts';

/** A guided walk through the real tools. Closing it brings back the settings from before. */
export class Demo {
  readonly el: HTMLElement;
  private before: State | null = null;
  private at = 0;
  private count = h('p', { class: 'note' });
  private title = h('h2');
  private text = h('p');
  private back = h('button', { type: 'button', class: 'plain', onclick: () => this.go(this.at - 1) }, 'Back');
  private next = h('button', { type: 'button', class: 'strong', onclick: () => this.go(this.at + 1) }, 'Next');
  private own: HTMLButtonElement;
  private store: Store;
  private look: { pictures: HTMLElement; word: HTMLElement };
  private opener: HTMLElement;

  constructor(store: Store, look: { pictures: HTMLElement; word: HTMLElement }, opener: HTMLElement, choose: () => void) {
    this.store = store;
    this.look = look;
    this.opener = opener;
    this.own = h('button', { type: 'button', class: 'strong', onclick: () => {
      this.close();
      choose();
    } }, 'Use your own image');
    this.el = h('section', { class: 'demo', 'aria-label': 'Demo', hidden: true },
      h('div', { 'aria-live': 'polite' }, this.count, this.title, this.text),
      h('div', { class: 'demo-buttons' }, h('button', { type: 'button', class: 'plain', onclick: () => this.close() }, 'End demo'), this.back, this.next, this.own));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.el.hidden) this.close();
    });
  }

  start() {
    this.before ??= this.store.state;
    this.el.hidden = false;
    this.go(0);
    this.next.focus({ preventScroll: true });
  }

  close() {
    if (this.el.hidden) return;
    this.el.hidden = true;
    if (this.before) this.store.set(this.before);
    this.before = null;
    this.opener.focus();
  }

  private go(at: number) {
    this.at = at;
    const step = STEPS[at];
    const last = at === STEPS.length - 1;
    this.count.textContent = `Step ${at + 1} of ${STEPS.length}`;
    this.title.textContent = step.title;
    this.text.textContent = step.text;
    // A button that goes away would take the focus with it.
    const held = this.el.contains(document.activeElement);
    this.back.hidden = at === 0;
    this.next.hidden = last;
    this.own.hidden = !last;
    if (held) (last ? this.own : this.back.hidden || document.activeElement !== this.back ? this.next : this.back).focus({ preventScroll: true });
    this.store.set(stateOf(step));
    this.look[step.look].scrollIntoView({ block: step.look === 'word' ? 'nearest' : 'start' });
  }
}
