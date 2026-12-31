import { type Bundle, cHeader, hexFile } from '../engine/export.ts';
import { type Store, encodeState } from '../state.ts';
import { h } from './dom.ts';
import type { Field } from './fields.ts';

function save(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** One button per file. Each file is made from the settings at the moment of the click. */
export function exportField(store: Store, name: Bundle['name'], arrays: string[], vector: string, make: () => Bundle): Field {
  const made = () => `Settings: ${encodeState(store.state) || 'defaults'}${store.state.image === 'upload' ? ', on an image of your own' : ''}`;
  const button = (file: string, text: () => string) => h('button', { type: 'button', 'aria-label': `Download ${file}`, onclick: () => save(file, text()) }, file);
  return {
    el: h('div', { class: 'field export', role: 'group', 'aria-label': 'Export for hardware' }, h('span', {}, 'Export for hardware'),
      h('p', { class: 'note' }, `The integers and ${vector} as a test, in a C header or as files for $readmemh.`),
      h('div', {}, button(`${name}.h`, () => cHeader(make(), made())),
        ...arrays.map((a) => button(`${name}_${a}.hex`, () => hexFile(make().arrays.find((b) => b.name === a)!, made()))))),
    sync: () => {},
  };
}
