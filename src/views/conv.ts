import { runConvolution } from '../engine/pipeline.ts';
import { isSigned, kernelSum } from '../engine/kernels.ts';
import { type Border, type Plane, borderIndex } from '../engine/plane.ts';
import { type Store, kernelOf } from '../state.ts';
import { fmt, h } from '../ui/dom.ts';
import { type Field, coefField, segmented, select, slider } from '../ui/fields.ts';
import { Frame, errorPaint, paint } from '../ui/frame.ts';
import { type View, errorCaption, quality, wipeCaption } from './view.ts';

/** Editable coefficients. Editing a preset turns it into the custom kernel. */
function kernelEditor(store: Store): Field {
  const grid = h('div', { class: 'kernel', role: 'group', 'aria-label': 'Kernel coefficients' });
  const size = h('select', { 'aria-label': 'Kernel size', onchange: () => {
    const from = kernelOf(store.state);
    const n = Number(size.value);
    const shift = (from.size - n) / 2;
    const c = Array.from({ length: n * n }, (_, i) => {
      const x = (i % n) + shift;
      const y = Math.floor(i / n) + shift;
      return x >= 0 && y >= 0 && x < from.size && y < from.size ? from.c[y * from.size + x] : 0;
    });
    store.set({ kernel: 'custom', custom: c.map(tidy).join(' ') });
  } }, ...[3, 5, 7].map((n) => h('option', { value: n }, `${n} × ${n}`)));
  const tidy = (v: number) => Number(v.toPrecision(4));
  let inputs: HTMLInputElement[] = [];
  /** What each box stands for. The box itself may show fewer digits. */
  let values: string[] = [];
  const edit = (i: number) => {
    const text = inputs[i].value.trim();
    const ok = text !== '' && Math.abs(Number(text)) <= 1000;
    inputs[i].setAttribute('aria-invalid', String(!ok));
    if (!ok) return;
    values[i] = text;
    store.set({ kernel: 'custom', custom: values.join(' ') });
  };
  /** Short enough for a narrow box: .013 or 2e-5. */
  const brief = (v: number) => (v !== 0 && Math.abs(v) < 0.001 ? v.toExponential(0) : String(Number(v.toPrecision(2)))).replace(/^(-?)0\./, '$1.');
  return {
    el: h('div', { class: 'field wide-field' }, h('div', { class: 'row' }, h('span', { class: 'label' }, 'Coefficients'), size), grid),
    sync(s) {
      const k = kernelOf(s);
      size.value = String(k.size);
      if (inputs.length !== k.c.length) {
        inputs = k.c.map((_, i) => h('input', { type: 'text', inputmode: 'text', autocomplete: 'off', 'aria-label': `Row ${Math.floor(i / k.size) + 1}, column ${(i % k.size) + 1}`, oninput: () => edit(i) }));
        grid.style.setProperty('--n', String(k.size));
        grid.replaceChildren(...inputs);
      }
      inputs.forEach((el, i) => {
        values[i] = String(tidy(k.c[i]));
        if (document.activeElement === el) return;
        el.value = k.size > 5 ? brief(k.c[i]) : values[i];
        el.title = String(k.c[i]);
        el.removeAttribute('aria-invalid');
      });
    },
  };
}

export function convView(store: Store): View {
  const pick = (x: number, y: number) => store.set({ x, y });
  const input = new Frame({ label: 'Input image', onpick: pick });
  const out = new Frame({ label: 'Convolved image', onpick: pick, wipe: true });
  const diff = new Frame({ label: 'Difference map', onpick: pick });
  const detail = h('div', { class: 'detail mac' });
  let img: Plane;
  let border: Border = 'mirror';
  let r: ReturnType<typeof runConvolution>;
  let kernel = kernelOf(store.state);
  const sigma = slider(store, { key: 'sigma', label: 'Blur radius σ', min: 0.4, max: 3, step: 0.1, unit: 'px' });
  return {
    main: h('div', { class: 'frames' }, input.el, out.el, diff.el),
    detail,
    fields: [
      select(store, 'kernel', 'Kernel', [['gauss', 'Gaussian blur'], ['box', 'Box blur'], ['motion', 'Motion blur'], ['sharpen', 'Sharpen'], ['emboss', 'Emboss'], ['laplacian', 'Laplacian'], ['sobelx', 'Sobel, across x'], ['sobely', 'Sobel, across y'], ['identity', 'Identity'], ['custom', 'Custom']]),
      { el: sigma.el, sync: (s) => { sigma.el.hidden = s.kernel !== 'gauss'; sigma.sync(s); } },
      kernelEditor(store),
      select(store, 'border', 'Beyond the image edge', [['mirror', 'Mirror the image'], ['replicate', 'Repeat the edge pixel'], ['wrap', 'Wrap around'], ['zero', 'Black']]),
      coefField(store),
      segmented(store, 'rounding', 'Rounding', [['nearest', 'Nearest'], ['even', 'Half to even'], ['truncate', 'Truncate']]),
    ],
    about: [
      'Convolution flips the kernel, lays it over each pixel, multiplies the overlapping numbers and adds them up.',
      'In fixed point, each coefficient is first rounded to an integer of the chosen word length. The products add up exactly in a wider accumulator, and one shift brings the sum back to the word. Those two roundings, of the coefficients and of the result, are the only errors.',
      'Kernels made of whole numbers, such as Sobel, survive exactly once the word is long enough. A Gaussian never does, because its coefficients have no exact binary form.',
    ],
    compute(i, settings) {
      img = i;
      border = settings.border;
      kernel = settings.kernel;
      r = runConvolution(i, settings);
    },
    paint() {
      const signed = isSigned(kernel);
      const show = (v: number) => (signed ? 128 + v / 2 : v);
      paint(input.base, (i) => img.data[i]);
      paint(out.base, (i) => show(r.float.data[i]));
      paint(out.over, (i) => show(r.real.data[i]));
      paint(diff.base, errorPaint(r.float, r.real, r.error.psnr === Infinity ? 0 : r.error.max));
      input.caption.replaceChildren(h('span', { class: 'what' }, 'Input'));
      out.caption.replaceChildren(...wipeCaption(signed ? 'Mid-grey is zero' : 'Output'));
      diff.caption.replaceChildren(...errorCaption(r.error.psnr === Infinity ? 0 : r.error.max, 'grey levels'));
    },
    probe({ x, y }) {
      for (const f of [input, out, diff]) f.moveTo(x, y);
      const { fixed } = r;
      const at = y * img.w + x;
      const n = kernel.size;
      const half = (n - 1) / 2;
      const window: HTMLElement[] = [];
      const codes: HTMLElement[] = [];
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const sx = borderIndex(x + i - half, img.w, border);
        const sy = borderIndex(y + j - half, img.h, border);
        const v = sx < 0 || sy < 0 ? 0 : img.data[sy * img.w + sx];
        window.push(h('span', { style: `background:rgb(${v} ${v} ${v});color:${v > 118 ? '#000' : '#fff'}` }, String(v)));
        codes.push(h('span', {}, fmt(fixed.coef.c[n * n - 1 - (j * n + i)], 7)));
      }
      const shift = fixed.sumFrac - fixed.out.frac;
      const code = fixed.out.data[at];
      const sum = kernelSum(kernel);
      const got = fixed.coef.c.reduce((a, b) => a + b, 0) * 2 ** -fixed.coef.frac;
      detail.replaceChildren(
        h('div', { class: 'grids', style: `--n:${n}` },
          h('div', {}, h('h2', {}, 'Pixels under the kernel'), h('div', { class: 'cells-grid' }, ...window)),
          h('span', { class: 'times', 'aria-hidden': 'true' }, '×'),
          h('div', {}, h('h2', {}, 'Kernel, flipped, as integers'), h('div', { class: 'cells-grid codes' }, ...codes))),
        h('dl', { class: 'steps' },
          h('dt', {}, 'Exact sum of products'), h('dd', {}, `${fixed.sum.data[at]}`, h('small', {}, ` needs a ${fixed.accumulatorBits}-bit accumulator`)),
          h('dt', {}, shift > 0 ? `Shift right ${shift} ${shift === 1 ? 'bit' : 'bits'} and round` : 'No shift needed'), h('dd', {}, `${code}`, h('small', {}, ` in steps of ${fmt(2 ** -fixed.out.frac)}`)),
          h('dt', { class: 'is-fixed' }, 'Fixed point'), h('dd', {}, fmt(r.real.data[at], 7)),
          h('dt', { class: 'is-float' }, 'Floating point'), h('dd', {}, fmt(r.float.data[at], 7)),
          h('dt', {}, 'Coefficients add up to'), h('dd', {}, fmt(got, 5), h('small', {}, Math.abs(got - sum) < 1e-9 ? ' as designed' : ` instead of ${fmt(sum, 5)}`))));
      return { name: `Output at (${x}, ${y})`, code, frac: fixed.out.frac, signed: true };
    },
    verdict: (s) => `At ${s.bits} bits the output is ${quality(r.error, 'grey levels')}.${r.fixed.out.saturated ? ` ${r.fixed.out.saturated} pixels hit the end of the word and were clipped.` : ''}`,
  };
}
