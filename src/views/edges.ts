import type { Edges, Verdict } from '../engine/edges.ts';
import { GRADIENTS } from '../engine/kernels.ts';
import type { runEdges } from '../engine/pipeline.ts';
import type { Plane } from '../engine/plane.ts';
import type { Store } from '../state.ts';
import { fmt, h, svg } from '../ui/dom.ts';
import { coefField, segmented, slider, toggle } from '../ui/fields.ts';
import { Frame, edgePaint, errorPaint, greyPaint, paint } from '../ui/frame.ts';
import { type View, errorCaption, pairTable, quality, wipeCaption } from './view.ts';

const REASON: Record<Verdict, string> = {
  0: 'No: below the low threshold',
  1: 'No: a neighbour is steeper',
  2: 'No: weak, touches no strong edge',
  3: 'Yes: weak, but joined to a strong edge',
  4: 'Yes: above the high threshold',
};

const arrow = (gx: number, gy: number, scale: number, cls: string) =>
  svg('line', { class: cls, x1: 60, y1: 60, x2: 60 + gx * scale, y2: 60 + gy * scale, 'marker-end': `url(#${cls})` });
const head = (id: string, size: number) => svg('marker', { id, viewBox: '0 0 8 8', refX: 6, refY: 4, markerUnits: 'userSpaceOnUse', markerWidth: size, markerHeight: size, orient: 'auto' }, svg('path', { class: id, d: 'M0 0L8 4L0 8z' }));

export function edgesView(store: Store): View<ReturnType<typeof runEdges>> {
  const pick = (x: number, y: number) => store.set({ x, y });
  const input = new Frame({ label: 'Input image', onpick: pick });
  const out = new Frame({ label: 'Edge image', onpick: pick, wipe: true });
  const diff = new Frame({ label: 'Difference map', onpick: pick });
  const detail = h('div', { class: 'detail edge-detail' });
  let img: Plane;
  let r: ReturnType<typeof runEdges>;
  let norm = 8;
  return {
    task: 'edges',
    main: h('div', { class: 'frames' }, input.el, out.el, diff.el),
    detail,
    fields: [
      segmented(store, 'edgeView', 'Show', [['edges', 'Canny edges'], ['gradient', 'Gradient']]),
      segmented(store, 'gradient', 'Gradient kernel', [['sobel', 'Sobel'], ['prewitt', 'Prewitt'], ['scharr', 'Scharr']]),
      segmented(store, 'size', 'Size of the gradient, in fixed point', [['root', 'Square root'], ['sum', '|x| + |y|'], ['mix', 'max + ⅜ min']]),
      slider(store, { key: 'smooth', label: 'Smooth first, σ', min: 0, max: 3, step: 0.1, unit: 'px' }),
      slider(store, { key: 'high', label: 'Start an edge above', min: 0, max: 60, step: 0.5, then: (v) => (store.state.low > v ? { low: v } : {}) }),
      slider(store, { key: 'low', label: 'Follow it down to', min: 0, max: 60, step: 0.5, then: (v) => (store.state.high < v ? { high: v } : {}) }),
      toggle(store, 'chain', 'Use the convolved image as input'),
      coefField(store),
      segmented(store, 'rounding', 'Rounding', [['nearest', 'Nearest'], ['even', 'Half to even'], ['truncate', 'Truncate']]),
    ],
    about: [
      'The gradient says how fast brightness changes at each pixel, and in which direction. Thresholds and gradients here are in grey levels per pixel.',
      'Canny keeps a pixel when it is the steepest one across the edge. An edge must start above the high threshold, and is then followed as long as it stays above the low one.',
      'These are yes-or-no decisions, so a rounding error either changes nothing or flips a whole pixel. That is why a few edge pixels still move at word lengths where the gradient itself looks perfect.',
      'A square root is costly in hardware. |x| + |y| needs none, but makes a diagonal gradient up to 41% too large, so the thresholds pass more pixels there. The larger part plus ⅜ of the smaller one takes two shifts and two additions, and is never more than 6.8% too large or 2.8% too small. More bits do not remove either error.',
    ],
    accept(result, i, settings) {
      img = i;
      norm = GRADIENTS[settings.edges.gradient].norm;
      r = result;
    },
    paint({ edgeView }, float) {
      paint(input.base, greyPaint((i) => img.data[i]), float);
      input.caption.replaceChildren(h('span', { class: 'what' }, 'Input'));
      if (edgeView === 'edges') {
        const ink = (e: Edges) => (i: number) => (e.verdict[i] >= 3 ? 20 : 245);
        paint(out.base, greyPaint(ink(r.float)), `${float} edges`);
        paint(out.over, greyPaint(ink(r.fixed)));
        paint(diff.base, edgePaint(r.float.verdict, r.fixed.verdict));
        diff.caption.replaceChildren(h('span', { class: 'is-float' }, 'Float only'), h('span', { class: 'what' }, 'Grey: both'), h('span', { class: 'is-fixed' }, 'Fixed only'));
      } else {
        const peak = r.float.mag.data.reduce((a, b) => Math.max(a, b), 1e-9);
        paint(out.base, greyPaint((i) => 255 * Math.sqrt(r.float.mag.data[i] / peak)), `${float} gradient`);
        paint(out.over, greyPaint((i) => 255 * Math.sqrt(r.fixed.mag.data[i] / peak)));
        const max = r.error.psnr === Infinity ? 0 : r.error.max;
        paint(diff.base, errorPaint(r.float.mag, r.fixed.mag, max));
        diff.caption.replaceChildren(...errorCaption(max, 'grey levels per pixel'));
      }
      out.caption.replaceChildren(...wipeCaption(edgeView === 'edges' ? 'Edges' : 'Gradient'));
    },
    probe({ x, y }) {
      for (const f of [input, out, diff]) f.moveTo(x, y);
      const i = y * img.w + x;
      const { float: a, fixed: b } = r;
      const big = Math.max(a.mag.data[i], b.mag.data[i]);
      const scale = big > 0 ? 46 / big : 0;
      const angle = (e: Edges) => (e.mag.data[i] > 1e-9 ? `${fmt((Math.atan2(-e.gy.data[i], e.gx.data[i]) * 180) / Math.PI)}°` : '–');
      detail.replaceChildren(
        h('div', {}, h('h2', {}, 'Direction of steepest brightening'),
          svg('svg', { class: 'compass', viewBox: '0 0 120 120', 'aria-hidden': 'true' }, svg('defs', {}, head('ar-float', 20), head('ar-fixed', 11)),
            svg('circle', { cx: 60, cy: 60, r: 54 }), svg('path', { class: 'axes', d: 'M6 60H114M60 6V114' }),
            scale ? arrow(a.gx.data[i], a.gy.data[i], scale, 'ar-float') : null, scale ? arrow(b.gx.data[i], b.gy.data[i], scale, 'ar-fixed') : null)),
        pairTable([
          ['Change across x', fmt(a.gx.data[i], 5), fmt(b.gx.data[i], 5)],
          ['Change down y', fmt(a.gy.data[i], 5), fmt(b.gy.data[i], 5)],
          ['Steepness', fmt(a.mag.data[i], 5), fmt(b.mag.data[i], 5)],
          ['Direction', angle(a), angle(b)],
          ['Edge?', REASON[a.verdict[i] as Verdict], REASON[b.verdict[i] as Verdict]],
        ]));
      return { name: `Steepness × ${norm} at (${x}, ${y})`, code: b.code.data[i], frac: b.code.frac, signed: false };
    },
    verdict(s) {
      if (s.edgeView === 'gradient') return `At ${s.bits} bits the gradient is ${quality(r.error, 'grey levels per pixel')}.`;
      const { both, onlyFloat, onlyFixed } = r.agreement;
      if (both + onlyFloat + onlyFixed === 0) return 'No edges found. Lower the first threshold to start some.';
      return onlyFloat + onlyFixed === 0 ? `At ${s.bits} bits both versions find the same ${both} edge pixels.`
        : `At ${s.bits} bits the two versions share ${both} edge pixels. ${onlyFloat} appear only in floating point and ${onlyFixed} only in fixed point.`;
    },
  };
}
