import '@fontsource-variable/archivo/wdth.css';
import './style.css';
import { type Result, Runner } from './compute.ts';
import { SIDE, testChart, zonePlate } from './engine/images.ts';
import { type Plane, plane } from './engine/plane.ts';
import { type ImageId, type State, Store, decodeState, encodeState, settings } from './state.ts';
import { Demo } from './ui/demo.ts';
import { h } from './ui/dom.ts';
import { greyPaint, paint } from './ui/frame.ts';
import { Register } from './ui/register.ts';
import { acceptAnywhere, readImage } from './ui/upload.ts';
import { convView } from './views/conv.ts';
import { edgesView } from './views/edges.ts';
import { fourierView } from './views/fourier.ts';
import { precisionView } from './views/precision.ts';
import { reportView } from './views/report.ts';
import type { View } from './views/view.ts';

const store = new Store(decodeState(location.hash));
/** The image in use. A tool exists only once there is one. */
const chosen = () => images.get(store.state.image)!;
const TABS: { id: State['tab']; name: string; make: () => View<any> }[] = [
  { id: 'conv', name: 'Convolution', make: () => convView(store, chosen) },
  { id: 'edges', name: 'Edges', make: () => edgesView(store) },
  { id: 'fourier', name: 'Fourier', make: () => fourierView(store, chosen) },
  { id: 'precision', name: 'Precision', make: () => precisionView(store, () => refresh('precision')) },
  { id: 'report', name: 'Report', make: () => reportView(store, () => refresh('report')) },
];
const views = new Map<string, View<any>>();
const runner = new Runner();

/* Header */
const tabs = TABS.map((t) => h('button', { type: 'button', role: 'tab', id: `tab-${t.id}`, 'aria-controls': 'workspace', onclick: () => store.set({ tab: t.id }) }, t.name));
const tablist = h('div', { role: 'tablist', 'aria-label': 'Tools' }, ...tabs);
tablist.addEventListener('keydown', (e) => {
  const i = TABS.findIndex((t) => t.id === store.state.tab);
  const to = { ArrowRight: (i + 1) % TABS.length, ArrowLeft: (i + TABS.length - 1) % TABS.length, Home: 0, End: TABS.length - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  store.set({ tab: TABS[to].id });
  tabs[to].focus();
});
const say = h('span', { class: 'sr-only', role: 'status' });
const copy = h('button', {
  type: 'button', class: 'quiet', 'aria-label': 'Copy link',
  onclick: async () => {
    writeHash();
    let text = 'Link copied';
    try {
      await navigator.clipboard.writeText(location.href);
    } catch {
      text = 'Copy the address bar';
    }
    copy.textContent = text;
    say.textContent = text;
    setTimeout(nameCopy, 2000);
  },
});
const nameCopy = () => copy.replaceChildren('Copy', h('span', { class: 'wide' }, ' link'));
nameCopy();
const scheme = matchMedia('(prefers-color-scheme: dark)');
const isDark = () => (document.documentElement.dataset.theme ?? (scheme.matches ? 'dark' : 'light')) === 'dark';
const theme = h('button', {
  type: 'button', class: 'quiet',
  onclick: () => {
    const next = isDark() ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('theme', next);
    } catch { /* storage may be blocked; the choice then lasts for this visit */ }
    themeChanged();
  },
});
const themeChanged = () => {
  theme.replaceChildren(isDark() ? 'Light' : 'Dark', h('span', { class: 'wide' }, ' theme'));
  painted.clear(); // the difference maps use theme colours
  schedule();
};
scheme.addEventListener('change', themeChanged);

/* Images */
const images = new Map<ImageId, Plane>([['chart', testChart()], ['zone', zonePlate()]]);
const NAMES: [ImageId, string][] = [['camera', 'Camera'], ['coins', 'Coins'], ['brick', 'Brick'], ['chart', 'Test chart'], ['zone', 'Zone plate']];
const problem = h('p', { class: 'problem', role: 'alert' });
const picker = h('div', { class: 'thumbs' });
const radios = new Map<ImageId, HTMLInputElement>();
function addThumb(id: ImageId, name: string, img: Plane) {
  const full = h('canvas', { width: SIDE, height: SIDE });
  paint(full, greyPaint((i) => img.data[i]));
  const canvas = h('canvas', { width: 96, height: 96, 'aria-hidden': 'true' });
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high'; // plain CSS scaling makes the zone plate alias
  ctx.drawImage(full, 0, 0, 96, 96);
  const radio = h('input', { type: 'radio', name: 'image', value: id, onchange: () => store.set({ image: id }) });
  const label = h('label', { title: name }, radio, canvas, h('span', { class: 'sr-only' }, name));
  radios.get(id)?.closest('label')?.remove();
  radios.set(id, radio);
  picker.append(label);
}
/** Set when the picture was asked for at the top of the page, where the answer is the report. */
let reportNext = false;
async function useImage(f: File) {
  const patch: Partial<State> = reportNext ? { image: 'upload', tab: 'report' } : { image: 'upload' };
  reportNext = false;
  problem.textContent = '';
  try {
    const img = await readImage(f);
    images.set('upload', img);
    uploads++;
    addThumb('upload', 'Your image', img);
    demo.close(); // or its end would bring the old picture back
    store.set(patch);
  } catch {
    problem.textContent = `${f.name} could not be opened. Choose a PNG, JPEG, WebP or GIF file.`;
  }
}
const file = h('input', { type: 'file', accept: 'image/*', class: 'sr-only', id: 'file' });
file.addEventListener('change', () => {
  const f = file.files?.[0];
  file.value = '';
  if (f) void useImage(f);
});
file.addEventListener('cancel', () => { reportNext = false; });
const choose = () => {
  reportNext = true;
  file.click();
};
acceptAnywhere((f) => void useImage(f));
const source = h('fieldset', { class: 'source' }, h('legend', {}, 'Image'), picker, file,
  h('label', { for: 'file', class: 'upload' }, 'Use your own'),
  h('p', { class: 'note' }, 'Or drop or paste a picture anywhere on the page. It stays on this device.'));

/* Page */
const register = new Register(store);
const verdict = h('p', { class: 'verdict' });
const mainSlot = h('div', { class: 'main-slot' });
const detailSlot = h('div', { class: 'detail-slot' });
const fieldSlot = h('div', { class: 'fields' });
const aboutSlot = h('section', { class: 'about' });
const workspace = h('div', { id: 'workspace', role: 'tabpanel', tabindex: -1 },
  mainSlot, verdict, register.el, h('aside', { class: 'controls', 'aria-label': 'Settings' }, source, fieldSlot), detailSlot, aboutSlot);
const startDemo = h('button', { type: 'button', class: 'strong', onclick: () => demo.start() }, 'Start the demo');
const demo = new Demo(store, { pictures: mainSlot, word: register.el }, startDemo, choose);
const intro = h('section', { class: 'intro', 'aria-label': 'Try it' },
  h('p', {}, 'How many bits does a picture need? See it on ours, then try yours.'),
  startDemo, h('button', { type: 'button', class: 'plain', onclick: choose }, 'Use your own image'));
document.getElementById('app')!.append(
  h('header', {}, h('h1', {}, 'Image processing pipeline'), tablist, h('div', { class: 'actions' }, copy, theme, say)),
  h('main', {}, intro, problem, workspace), demo.el);

let shown = '';
/** The finished result each tool shows: the settings it belongs to, and the state they came from. Coming back to a tab costs nothing. */
const finished = new Map<string, { key: string; float: string; state: State }>();
const prepared = new Map<string, string>();
const painted = new Map<string, string>();
let asked = '';
/** Uploads share one name, so this tells them apart. */
let uploads = 0;
function refresh(tab: State['tab']) {
  painted.delete(tab);
  schedule();
}

function render() {
  const s = store.state;
  const img = images.get(s.image);
  if (!img) return; // still loading
  const { tab } = s;
  let v = views.get(tab);
  if (!v) views.set(tab, v = TABS.find((t) => t.id === tab)!.make());
  if (shown !== tab) {
    shown = tab;
    mainSlot.replaceChildren(v.main);
    detailSlot.replaceChildren(v.detail);
    fieldSlot.replaceChildren(...v.fields.map((f) => f.el));
    aboutSlot.replaceChildren(h('h2', {}, 'What is going on'), ...v.about.map((t) => h('p', {}, t)));
    workspace.setAttribute('aria-labelledby', `tab-${tab}`);
    TABS.forEach((t, i) => {
      tabs[i].setAttribute('aria-selected', String(t.id === tab));
      tabs[i].tabIndex = t.id === tab ? 0 : -1;
    });
  }
  v.fields.forEach((f) => f.sync(s));
  for (const [id, r] of radios) r.checked = id === s.image;
  const config = settings(s);
  const image = s.image === 'upload' ? `upload ${uploads}` : s.image;
  // The sweep covers every word length, so it does not depend on the current one.
  const lasting = JSON.stringify([image, { ...config, bits: 0 }]);
  if (v.prepare && prepared.get(tab) !== lasting) {
    prepared.set(tab, lasting);
    painted.delete(tab);
    v.prepare(img, config, s);
  }
  const key = JSON.stringify([tab, image, config]);
  if (finished.get(tab)?.key !== key && asked !== key) {
    asked = key;
    runner.run({ task: v.task, img, settings: config, done: (r: Result) => {
      v.accept(r, img, config);
      finished.set(tab, { key, float: JSON.stringify([image, config.kernel, config.border, config.edges, config.filter, config.chain]), state: s });
      if (asked === key) asked = '';
      schedule();
    } });
  }
  const last = finished.get(tab);
  workspace.setAttribute('aria-busy', String(last?.key !== key));
  if (!last) return;
  // Until the new result is there, everything on the page describes the last one. Only what costs nothing follows at once.
  const { x, y, u, v: down, edgeView, map, model } = s;
  const now: State = { ...last.state, x, y, u, v: down, edgeView, map, model };
  const look = `${last.key}${edgeView}${map}${model}`;
  if (painted.get(tab) !== look) {
    v.paint(now, last.float);
    painted.set(tab, look);
  }
  register.update(now.bits, v.probe(now));
  const text = v.verdict(now);
  if (verdict.textContent !== text) verdict.textContent = text;
}

let frame = 0;
const schedule = () => {
  if (!frame) frame = requestAnimationFrame(() => {
    frame = 0;
    render();
  });
};
let hashTimer = 0;
const writeHash = () => {
  clearTimeout(hashTimer);
  const next = encodeState(store.state);
  history.replaceState(null, '', next ? `#${next}` : location.pathname + location.search);
};
store.subscribe(() => {
  schedule();
  clearTimeout(hashTimer);
  hashTimer = window.setTimeout(writeHash, 250);
});
window.addEventListener('hashchange', () => {
  const next = decodeState(location.hash);
  if (store.state.image === 'upload' && !location.hash.includes('image=')) next.image = 'upload';
  if (loaded && !images.has(next.image)) next.image = 'chart';
  store.set(next);
});

let loaded = false;
async function load() {
  const photos = await Promise.allSettled((['camera', 'coins', 'brick'] as const).map(async (id) => {
    const res = await fetch(`./images/${id}.gray`);
    if (!res.ok) throw new Error(String(res.status));
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length !== SIDE * SIDE) throw new Error('size');
    images.set(id, plane(SIDE, SIDE, Float64Array.from(bytes)));
  }));
  if (photos.some((p) => p.status === 'rejected')) problem.textContent = 'Some photographs did not load. Reload the page, or use another image.';
  loaded = true;
  for (const [id, name] of NAMES) if (images.has(id)) addThumb(id, name, images.get(id)!);
  if (!images.has(store.state.image)) store.set({ image: 'chart' });
  themeChanged();
}
void load();
