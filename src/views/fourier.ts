import { binFrequency } from '../engine/fft.ts';
import { exportFourier } from '../engine/export.ts';
import { spectrumScale } from '../engine/fixed.ts';
import type { runFourier } from '../engine/pipeline.ts';
import type { Plane } from '../engine/plane.ts';
import type { Store } from '../state.ts';
import { fmt, h, withUnit } from '../ui/dom.ts';
import { exportField } from '../ui/export.ts';
import { coefField, segmented, select, slider, toggle } from '../ui/fields.ts';
import { Frame, errorPaint, greyPaint, paint } from '../ui/frame.ts';
import { type View, errorCaption, pairTable, quality, wipeCaption } from './view.ts';

/** Put zero frequency in the middle. */
const bin = (u: number, n: number) => (u + n / 2) % n;

export function fourierView(store: Store, image: () => Plane): View<ReturnType<typeof runFourier>> {
  const pick = (x: number, y: number) => store.set({ x, y });
  const spec = new Frame({ label: 'Spectrum, zero frequency in the middle', onpick: (u, v) => store.set({ u, v }), wipe: true });
  const out = new Frame({ label: 'Rebuilt image', onpick: pick, wipe: true });
  const diff = new Frame({ label: 'Difference map', onpick: pick });
  const detail = h('div', { class: 'detail' });
  let r: ReturnType<typeof runFourier>;
  const cutoff = slider(store, { key: 'cutoff', label: 'Cutoff', min: 0.01, max: 0.5, step: 0.01, unit: 'cycles/px' });
  const width = slider(store, { key: 'width', label: 'Band width', min: 0.02, max: 0.3, step: 0.01, unit: 'cycles/px' });
  const shape = segmented(store, 'shape', 'Edge of the filter', [['gauss', 'Gaussian'], ['butter', 'Butterworth'], ['ideal', 'Sharp']]);
  return {
    task: 'fourier',
    main: h('div', { class: 'frames' }, spec.el, out.el, diff.el),
    detail,
    fields: [
      segmented(store, 'filter', 'Keep', [['none', 'All'], ['low', 'Low'], ['band', 'Band'], ['high', 'High']]),
      { el: shape.el, sync: (s) => { shape.el.hidden = s.filter === 'none'; shape.sync(s); } },
      { el: cutoff.el, sync: (s) => { cutoff.el.hidden = s.filter === 'none'; cutoff.sync(s); } },
      { el: width.el, sync: (s) => { width.el.hidden = s.filter !== 'band'; width.sync(s); } },
      select(store, 'scaling', 'Making room for growth', [['half', 'Halve at every stage'], ['block', 'Block scaling: shift when needed'], ['guard', 'Block scaling with guard bits'], ['none', 'Do nothing, and overflow']]),
      segmented(store, 'centre', 'Subtract before the FFT', [['none', 'Nothing'], ['mid', '128'], ['mean', 'The mean']]),
      toggle(store, 'chain', 'Use the convolved image as input'),
      coefField(store, 'Word length of twiddles and gains'),
      segmented(store, 'rounding', 'Rounding', [['nearest', 'Nearest'], ['even', 'Half to even'], ['truncate', 'Truncate']]),
      exportField(store, 'fft', ['tw_re', 'tw_im', 'in_re', 'out_re', 'out_im'], 'the marked row of the image', (s, { y }) => exportFourier(image(), s, y)),
    ],
    about: [
      'The FFT splits the image into waves. The middle of the spectrum is the average brightness, and fine detail lies towards the corners. Removing waves and transforming back filters the image.',
      'Each stage of the FFT can double the numbers, and a 256 × 256 image takes 16 stages. A fixed word has to give up low bits to make that room, which is why the FFT needs a much longer word than convolution.',
      'Block scaling shifts only when the largest value demands it. That sounds better, but with a low-pass filter it does worse than always halving on four of these five images, by about 5 dB. The average brightness fills the word either way, and block scaling must also keep headroom for the worst case. The exception is the darker Coins image.',
      'So take the average out first. Subtracting the mean lets block scaling reach 50 dB with 2 to 6 bits less on these images. Halving shifts the same amount whatever the numbers are, so it gains nothing from the mean. It does gain about one bit from subtracting 128, because the pixels then fit half the range. A filter that overshoots gives part of that back, because the way back then needs more room.',
      'Block scaling must decide its shift before a stage runs. Guard bits let it wait: the stage is kept at full length, about twice the word, and then shifted by exactly what it needs. That is worth about one more bit. In hardware it costs a memory twice as wide, or running every stage twice.',
      'The worst error often sits in the top left corner. Rounding halves upwards leaves the same small bias in every wave, and equal waves add up at that one point. Rounding halves to even removes the spike.',
    ],
    accept(result) {
      r = result;
    },
    paint(_, float) {
      const { spectrum: a, fixedSpectrum: b, gain } = r;
      const scale = spectrumScale(b);
      const n = a.w;
      const logPeak = Math.log1p(n * n * 128);
      const middle = (n * n + n) / 2; // both sides are powers of two, so flipping their top bits moves zero frequency to the middle
      const show = (re: Float64Array, im: Float64Array, k: number, first: number) => (i: number) => {
        const j = i ^ middle;
        const a = j === 0 ? first : re[j];
        return 255 * (Math.log1p(k * Math.sqrt(a * a + im[j] * im[j])) / logPeak) * (0.3 + 0.7 * gain[j]);
      };
      paint(spec.base, greyPaint(show(a.re, a.im, 1, a.re[0])), float);
      const whole = b.re[0] + (r.centre * n * n) / scale; // what was subtracted belongs to the average
      paint(spec.over, greyPaint(show(b.re, b.im, scale, whole)));
      const signed = gain[0] === 0; // a band that starts at zero keeps the average
      const grey = (v: number) => (signed ? 128 + v : v);
      paint(out.base, greyPaint((i) => grey(r.float.data[i])), float);
      paint(out.over, greyPaint((i) => grey(r.fixed.data[i])));
      paint(diff.base, errorPaint(r.float, r.fixed, r.error.max));
      spec.caption.replaceChildren(...wipeCaption('Spectrum'));
      out.caption.replaceChildren(...wipeCaption(signed ? 'Mid-grey is zero' : 'Rebuilt'));
      diff.caption.replaceChildren(...errorCaption(r.error.max, 'grey levels'));
    },
    probe({ x, y, u, v, bits }) {
      spec.moveTo(u, v);
      out.moveTo(x, y);
      diff.moveTo(x, y);
      const { spectrum: a, fixedSpectrum: b, back, out: word } = r;
      const n = a.w;
      const [bx, by] = [bin(u, n), bin(v, n)];
      const j = by * n + bx;
      const scale = spectrumScale(b);
      const [fx, fy] = [binFrequency(bx, n), binFrequency(by, n)];
      const f = Math.hypot(fx, fy);
      const mag = (re: number, im: number, k: number) => fmt((Math.hypot(re, im) * k) / (n * n), 5);
      const i = y * n + x;
      const stages = (shifts: number[]) => h('ol', { class: 'stages' }, ...shifts.map((s) => h('li', { class: s > 0 ? 'moved' : undefined }, String(s).replace('-', '−'))));
      detail.replaceChildren(
        h('div', {}, h('h2', {}, f === 0 ? 'Marked wave: the average brightness' : `Marked wave: repeats every ${withUnit(1 / f, 'px')}`),
          pairTable([
            ['Size of the wave', mag(a.re[j], a.im[j], 1), mag(b.re[j] + (j === 0 ? (r.centre * n * n) / scale : 0), b.im[j], scale)],
            ['Kept by the filter', `${fmt(100 * r.gain[j])}%`, `${fmt(100 * r.gain[j])}%`],
            [`Pixel (${x}, ${y})`, fmt(r.float.data[i], 6), fmt(r.fixed.data[i], 6)],
          ])),
        h('div', {}, h('h2', {}, 'Bits shifted out at each stage'),
          h('p', {}, 'Forward: 8 stages on rows, 8 on columns'), stages(b.shifts),
          h('p', {}, 'Back again'), stages(back.shifts)));
      return { name: `Rebuilt pixel (${x}, ${y})`, code: word.re[i], frac: bits - 1 - word.exp, signed: true };
    },
    verdict: (s) => `At ${s.bits} bits the rebuilt image is ${quality(r.error, 'grey levels')}.${r.saturated ? ` Overflow clipped ${r.saturated.toLocaleString('en')} values.` : ''}`,
  };
}
