import type { GradientSize } from './engine/edges.ts';
import type { FilterKind, FilterShape } from './engine/fft.ts';
import { MAX_BITS, MIN_BITS, type Centre, type Rounding, type Scaling } from './engine/fixed.ts';
import { FIXED_KERNELS, type GradientId, type Kernel, type KernelId, gaussian } from './engine/kernels.ts';
import type { Settings } from './engine/pipeline.ts';
import type { Border } from './engine/plane.ts';

type TabId = 'conv' | 'edges' | 'fourier' | 'precision' | 'report';
export type ImageId = 'camera' | 'coins' | 'brick' | 'chart' | 'zone' | 'upload';

/** Flat and primitive, so that it fits in a link. */
export interface State {
  tab: TabId;
  image: ImageId;
  bits: number;
  /** Word length of coefficients and twiddles. 0 follows `bits`. */
  coef: number;
  rounding: Rounding;
  border: Border;
  kernel: KernelId;
  sigma: number;
  /** Coefficients of the custom kernel, separated by spaces. */
  custom: string;
  /** Run the kernel as a row and then a column. */
  split: number;
  gradient: GradientId;
  /** How fixed point gets the size of the gradient. */
  size: GradientSize;
  smooth: number;
  low: number;
  high: number;
  edgeView: 'edges' | 'gradient';
  filter: FilterKind;
  shape: FilterShape;
  cutoff: number;
  width: number;
  scaling: Scaling;
  /** Subtracted before the FFT and added back after it. */
  centre: Centre;
  chain: number;
  /** Which operation the map of word lengths shows. */
  map: 'conv' | 'fft';
  /** Draw the predicted noise on the chart. */
  model: number;
  /** Inspected pixel. */
  x: number;
  y: number;
  /** Inspected point of the spectrum, with zero frequency at 128, 128. */
  u: number;
  v: number;
}

export const DEFAULTS: State = {
  tab: 'conv', image: 'camera', bits: 10, coef: 0, rounding: 'nearest', border: 'mirror',
  kernel: 'gauss', sigma: 1, custom: '0 -1 0 -1 5 -1 0 -1 0', split: 0,
  gradient: 'sobel', size: 'root', smooth: 1.4, low: 3, high: 8, edgeView: 'edges',
  filter: 'low', shape: 'gauss', cutoff: 0.12, width: 0.08, scaling: 'half', centre: 'none',
  chain: 0, map: 'conv', model: 0, x: 75, y: 54, u: 140, v: 120,
};

const CHOICES: { [K in keyof State]?: readonly State[K][] } = {
  tab: ['conv', 'edges', 'fourier', 'precision', 'report'],
  image: ['camera', 'coins', 'brick', 'chart', 'zone'], // an upload cannot travel in a link
  coef: [0, ...Array.from({ length: MAX_BITS - MIN_BITS + 1 }, (_, i) => MIN_BITS + i)],
  rounding: ['nearest', 'truncate', 'even'],
  border: ['mirror', 'replicate', 'wrap', 'zero'],
  kernel: ['gauss', 'box', 'motion', 'sharpen', 'emboss', 'laplacian', 'sobelx', 'sobely', 'identity', 'custom'],
  split: [0, 1],
  gradient: ['sobel', 'prewitt', 'scharr'],
  size: ['root', 'sum', 'mix'],
  edgeView: ['edges', 'gradient'],
  filter: ['none', 'low', 'high', 'band'],
  shape: ['ideal', 'gauss', 'butter'],
  scaling: ['half', 'block', 'guard', 'none'],
  centre: ['none', 'mid', 'mean'],
  chain: [0, 1],
  map: ['conv', 'fft'],
  model: [0, 1],
};

const RANGES: { [K in keyof State]?: [min: number, max: number, whole?: boolean] } = {
  bits: [MIN_BITS, MAX_BITS, true], sigma: [0.4, 3], smooth: [0, 3], low: [0, 60], high: [0, 60],
  cutoff: [0.01, 0.5], width: [0.02, 0.3], x: [0, 255, true], y: [0, 255, true], u: [0, 255, true], v: [0, 255, true],
};

/** Nine, 25 or 49 finite numbers of sensible size, or null. */
export function parseCustom(text: string): Kernel | null {
  const parts = text.trim().split(/[\s,;]+/).map((t) => (t === '' ? NaN : Number(t)));
  const size = Math.sqrt(parts.length);
  if (![3, 5, 7].includes(size) || !parts.every((v) => Number.isFinite(v) && Math.abs(v) <= 1000)) return null;
  return { size, c: parts };
}

/** Links are untrusted: anything unknown, out of range or malformed falls back to the default. */
export function decodeState(hash: string): State {
  const s: Record<string, unknown> = { ...DEFAULTS };
  for (const [key, text] of new URLSearchParams(hash.replace(/^#/, ''))) {
    if (!Object.hasOwn(DEFAULTS, key)) continue;
    const k = key as keyof State;
    const value = typeof DEFAULTS[k] === 'number' ? (text.trim() === '' ? NaN : Number(text)) : text;
    const range = RANGES[k];
    if (range) {
      const v = value as number;
      if (v >= range[0] && v <= range[1] && (!range[2] || Number.isInteger(v))) s[k] = v;
    } else if (k === 'custom') {
      if (parseCustom(text)) s[k] = text;
    } else if ((CHOICES[k] as unknown[]).includes(value)) s[k] = value;
  }
  const out = s as unknown as State;
  if (out.low > out.high) out.low = out.high;
  return out;
}

export function encodeState(s: State): string {
  const q = new URLSearchParams();
  for (const k of Object.keys(DEFAULTS) as (keyof State)[]) {
    if (s[k] === DEFAULTS[k] || (k === 'image' && s.image === 'upload')) continue;
    q.set(k, String(s[k]));
  }
  return q.toString();
}

export const kernelOf = (s: State): Kernel =>
  s.kernel === 'gauss' ? gaussian(s.sigma, 7) : s.kernel === 'custom' ? parseCustom(s.custom) ?? FIXED_KERNELS.identity : FIXED_KERNELS[s.kernel];

export const settings = (s: State): Settings => ({
  bits: s.bits, coefBits: s.coef || null, rounding: s.rounding, border: s.border, kernel: kernelOf(s), split: s.split === 1,
  edges: { gradient: s.gradient, size: s.size, sigma: s.smooth, low: s.low, high: s.high },
  filter: { kind: s.filter, shape: s.shape, cutoff: s.cutoff, width: s.width },
  scaling: s.scaling, centre: s.centre, chain: s.chain === 1,
});

export class Store {
  state: State;
  private listeners: (() => void)[] = [];
  constructor(state: State) {
    this.state = state;
  }
  set(patch: Partial<State>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }
  subscribe(l: () => void) {
    this.listeners.push(l);
  }
}
