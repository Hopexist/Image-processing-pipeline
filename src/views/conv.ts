import { exportConvolution } from '../engine/export.ts';
import type { runConvolution } from '../engine/pipeline.ts';
import type { FixedConvolution } from '../engine/fixed.ts';
import { factorise, isSigned, kernelSum, multiplications } from '../engine/kernels.ts';
import { type Border, type Plane, borderIndex } from '../engine/plane.ts';
import { type Store, kernelOf } from '../state.ts';
import { fmt, h, whole } from '../ui/dom.ts';
import { exportField } from '../ui/export.ts';
import { type Field, coefField, segmented, select, slider, toggle } from '../ui/fields.ts';
import { Frame, errorPaint, greyPaint, paint } from '../ui/frame.ts';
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
  /** Short enough for a narrow box: .013, 2e-5 or 1e3. */
  const brief = (v: number) => {
    const short = Number(v.toPrecision(2));
    const long = v !== 0 && (Math.abs(short) < 0.001 || Math.abs(short) >= 1000);
    return (long ? v.toExponential(0).replace('+', '') : String(short)).replace(/^(-?)0\./, '$1.');
  };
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
        const text = k.size > 5 ? brief(k.c[i]) : values[i];
        if (el.value !== text) el.value = text; // writing 49 boxes on every step costs layout
        if (el.title !== String(k.c[i])) el.title = String(k.c[i]);
        el.removeAttribute('aria-invalid');
      });
    },
  };
}

/** The switch for two passes, with what it saves, or why it does nothing. */
function splitField(store: Store): Field {
  const box = toggle(store, 'split', 'Split into a row and a column');
  const note = h('p', { class: 'note' });
  return {
    el: h('div', { class: 'field' }, box.el, note),
    sync(s) {
      box.sync(s);
      const whole = kernelOf(s);
      const parts = factorise(whole);
      box.el.querySelector('input')!.disabled = !parts;
      note.textContent = parts ? `${multiplications(parts.row) + multiplications(parts.col)} multiplications per pixel instead of ${multiplications(whole)}.` : 'This kernel is not a column times a row.';
    },
  };
}

export function convView(store: Store, image: () => Plane): View<ReturnType<typeof runConvolution>> {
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
    task: 'conv',
    main: h('div', { class: 'frames' }, input.el, out.el, diff.el),
    detail,
    fields: [
      select(store, 'kernel', 'Kernel', [['gauss', 'Gaussian blur'], ['box', 'Box blur'], ['motion', 'Motion blur'], ['sharpen', 'Sharpen'], ['emboss', 'Emboss'], ['laplacian', 'Laplacian'], ['sobelx', 'Sobel, across x'], ['sobely', 'Sobel, across y'], ['identity', 'Identity'], ['custom', 'Custom']]),
      { el: sigma.el, sync: (s) => { sigma.el.hidden = s.kernel !== 'gauss'; sigma.sync(s); } },
      kernelEditor(store),
      splitField(store),
      select(store, 'border', 'Beyond the image edge', [['mirror', 'Mirror the image'], ['replicate', 'Repeat the edge pixel'], ['wrap', 'Wrap around'], ['zero', 'Black']]),
      coefField(store),
      segmented(store, 'rounding', 'Rounding', [['nearest', 'Nearest'], ['even', 'Half to even'], ['truncate', 'Truncate']]),
      exportField(store, 'conv', ['coef', 'in', 'out'], 'the 32 × 32 pixels around the marked one', (s, { x, y }) => exportConvolution(image(), s, x, y)),
    ],
    about: [
      'Convolution flips the kernel, lays it over each pixel, multiplies the overlapping numbers and adds them up.',
      'In fixed point, each coefficient is first rounded to an integer of the chosen word length. The products add up exactly in a wider accumulator, and one shift brings the sum back to the word. Those two roundings, of the coefficients and of the result, are the only errors.',
      'Kernels made of whole numbers, such as Sobel, survive exactly once the word is long enough. A Gaussian never does, because its coefficients have no exact binary form.',
      'Some kernels are a column times a row, and can run as two short passes. That saves most of the multiplications, but the result of the first pass is rounded too. For the default Gaussian the price is small: between 1 and 2 dB on average over all word lengths on four of the five images, and on some lengths two passes even come out ahead.',
    ],
    accept(result, i, settings) {
      img = i;
      border = settings.border;
      kernel = settings.kernel;
      r = result;
    },
    paint(_, float) {
      const signed = isSigned(kernel);
      const show = (v: number) => (signed ? 128 + v / 2 : v);
      paint(input.base, greyPaint((i) => img.data[i]), float);
      paint(out.base, greyPaint((i) => show(r.float.data[i])), float);
      paint(out.over, greyPaint((i) => show(r.real.data[i])));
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
      const grey = (v: number) => h('span', { style: `background:rgb(${v} ${v} ${v});color:${v > 118 ? '#000' : '#fff'}` }, String(v));
      const plain = (v: number) => h('span', {}, whole(v));
      /** What a tap reads, `i` across and `j` down from the pixel. */
      const reads = (p: Plane, i: number, j: number) => {
        const sx = borderIndex(x + i, p.w, border);
        const sy = borderIndex(y + j, p.h, border);
        return sx < 0 || sy < 0 ? 0 : p.data[sy * p.w + sx];
      };
      const all = Array.from({ length: n * n }, (_, i) => [(i % n) - half, Math.floor(i / n) - half]);
      const line = Array.from({ length: n }, (_, i) => i - half);
      /** The coefficient that meets the pixel at (i, j): the kernel is flipped. */
      const meets = (c: number[], i: number, j: number) => c[(half - j) * n + half - i];
      /** Cells as wide as their longest number. They scroll where that is too wide. */
      const box = (title: string, cls: string, cells: HTMLElement[]) => {
        const digits = Math.max(...cells.map((c) => c.textContent!.length));
        return h('div', { class: 'grid-box', role: 'group', 'aria-label': title }, h('h2', {}, title),
          h('div', { class: `cells-grid${cls}`, style: digits > 4 ? `--cell:${digits + 1}ch` : undefined }, ...cells));
      };
      const grids = (left: string, values: HTMLElement[], right: string, codes: number[]) => h('div', { class: 'grids', style: `--n:${n}` },
        box(left, '', values),
        h('span', { class: 'times', 'aria-hidden': 'true' }, '×'),
        box(right, ' codes', codes.map(plain)));
      const { first } = fixed;
      const shift = fixed.sumFrac - fixed.out.frac;
      const code = fixed.out.data[at];
      const sum = kernelSum(kernel);
      const total = ({ coef }: FixedConvolution) => coef.c.reduce((a, b) => a + b, 0) * 2 ** -coef.frac;
      const got = total(fixed) * (first ? total(first) : 1);
      detail.replaceChildren(
        first ? h('div', { class: 'passes' },
          grids('Row of pixels', line.map((i) => grey(reads(img, i, 0))), 'Row of the kernel, flipped, as integers', line.map((i) => meets(first.coef.c, i, 0))),
          grids('Column of first results', line.map((j) => plain(reads(first.out, 0, j))), 'Column of the kernel, flipped, as integers', line.map((j) => meets(fixed.coef.c, 0, j))))
          : grids('Pixels under the kernel', all.map(([i, j]) => grey(reads(img, i, j))), 'Kernel, flipped, as integers', all.map(([i, j]) => meets(fixed.coef.c, i, j))),
        h('dl', { class: 'steps' },
          ...(first ? [h('dt', {}, 'First pass, rounded'), h('dd', {}, whole(first.out.data[at]), h('small', {}, ` in steps of ${fmt(2 ** -first.out.frac)}`))] : []),
          h('dt', {}, first ? 'Exact sum of the second pass' : 'Exact sum of products'), h('dd', {}, whole(fixed.sum.data[at]), h('small', {}, ` needs a ${fixed.accumulatorBits}-bit accumulator`)),
          h('dt', {}, shift > 0 ? `Shift right ${shift} ${shift === 1 ? 'bit' : 'bits'} and round` : 'No shift needed'), h('dd', {}, whole(code), h('small', {}, ` in steps of ${fmt(2 ** -fixed.out.frac)}`)),
          h('dt', { class: 'is-fixed' }, 'Fixed point'), h('dd', {}, fmt(r.real.data[at], 7)),
          h('dt', { class: 'is-float' }, 'Floating point'), h('dd', {}, fmt(r.float.data[at], 7)),
          h('dt', {}, 'Coefficients add up to'), h('dd', {}, fmt(got, 5), h('small', {}, Math.abs(got - sum) < 1e-9 ? ' as designed' : fmt(got, 5) === fmt(sum, 5) ? `, off by ${fmt(got - sum)}` : ` instead of ${fmt(sum, 5)}`))));
      // A box that scrolls takes focus, so that the arrow keys can move it.
      for (const b of detail.querySelectorAll<HTMLElement>('.grid-box')) if (b.scrollWidth > b.clientWidth) b.tabIndex = 0;
      return { name: `Output at (${x}, ${y})`, code, frac: fixed.out.frac, signed: true };
    },
    verdict: (s) => `At ${s.bits} bits the output is ${quality(r.error, 'grey levels')}.${r.fixed.out.saturated ? ` ${r.fixed.out.saturated} pixels hit the end of the word and were clipped.` : ''}`,
  };
}
