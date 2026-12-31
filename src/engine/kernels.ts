export interface Kernel {
  /** Odd side length. */
  size: number;
  /** Row by row. Convolution flips it, so these are not correlation weights. */
  c: number[];
}

export type KernelId = 'identity' | 'box' | 'gauss' | 'sharpen' | 'laplacian' | 'emboss' | 'sobelx' | 'sobely' | 'motion' | 'custom';

const k = (size: number, c: number[]): Kernel => ({ size, c });

/** Normalised Gaussian that covers about 3 sigma each side, at most `maxSize` wide. */
export function gaussian(sigma: number, maxSize = 31): Kernel {
  const r = Math.min((maxSize - 1) / 2, Math.max(1, Math.ceil(3 * sigma)));
  const size = 2 * r + 1;
  const c: number[] = [];
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) c.push(Math.exp(-(x * x + y * y) / (2 * sigma * sigma)));
  const sum = c.reduce((a, b) => a + b, 0);
  return k(size, c.map((v) => v / sum));
}

export const FIXED_KERNELS: Record<Exclude<KernelId, 'gauss' | 'custom'>, Kernel> = {
  identity: k(3, [0, 0, 0, 0, 1, 0, 0, 0, 0]),
  box: k(5, Array(25).fill(1 / 25)),
  sharpen: k(3, [0, -1, 0, -1, 5, -1, 0, -1, 0]),
  laplacian: k(3, [0, 1, 0, 1, -4, 1, 0, 1, 0]),
  emboss: k(3, [2, 1, 0, 1, 0, -1, 0, -1, -2]),
  sobelx: k(3, [1, 0, -1, 2, 0, -2, 1, 0, -1]),
  sobely: k(3, [1, 2, 1, 0, 0, 0, -1, -2, -1]),
  motion: k(7, Array.from({ length: 49 }, (_, i) => (i % 8 === 0 ? 1 / 7 : 0))),
};

export type GradientId = 'sobel' | 'prewitt' | 'scharr';

/**
 * Derivative kernels, already flipped for true convolution, so that brighter to the right
 * gives a positive gx and brighter below gives a positive gy. `norm` turns the sum into grey levels per pixel.
 */
export const GRADIENTS: Record<GradientId, { x: Kernel; y: Kernel; norm: number }> = (() => {
  const make = (a: number, b: number) => ({
    x: k(3, [a, 0, -a, b, 0, -b, a, 0, -a]),
    y: k(3, [a, b, a, 0, 0, 0, -a, -b, -a]),
    norm: 2 * (2 * a + b),
  });
  return { sobel: make(1, 2), prewitt: make(1, 1), scharr: make(3, 10) };
})();

export const kernelSum = (kr: Kernel) => kr.c.reduce((a, b) => a + b, 0);
/** Kernels that sum to zero measure change, so their output is signed around zero. */
export const isSigned = (kr: Kernel) => Math.abs(kernelSum(kr)) < 1e-9;

export interface Factors {
  /** Applied first, along each row. It carries the gain of the kernel. */
  row: Kernel;
  /** Applied to the result, down each column. Its sizes add up to 1, so the second pass never needs a larger word. */
  col: Kernel;
}

/** Split a kernel into a column times a row, or null when that is impossible. Both keep the square shape, with zeros around them. */
export function factorise({ size, c }: Kernel): Factors | null {
  let p = 0;
  for (let i = 1; i < c.length; i++) if (Math.abs(c[i]) > Math.abs(c[p])) p = i;
  if (c[p] === 0) return null;
  const [y, x] = [Math.floor(p / size), p % size];
  const row = Array.from({ length: size }, (_, i) => c[y * size + i]);
  const col = Array.from({ length: size }, (_, j) => c[j * size + x] / c[p]);
  if (!c.every((v, i) => Math.abs(v - col[Math.floor(i / size)] * row[i % size]) <= 1e-12 * Math.abs(c[p]))) return null;
  const total = col.reduce((a, v) => a + Math.abs(v), 0);
  const middle = (size - 1) / 2;
  return {
    row: k(size, c.map((_, i) => (Math.floor(i / size) === middle ? row[i % size] * total : 0))),
    col: k(size, c.map((_, i) => (i % size === middle ? col[Math.floor(i / size)] / total : 0))),
  };
}

/** Multiplications per pixel. Zeros are skipped. */
export const multiplications = (kr: Kernel) => kr.c.filter((v) => v !== 0).length;
