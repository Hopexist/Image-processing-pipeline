import { convolve } from './convolve.ts';
import type { EdgeOptions, FixedEdges } from './edges.ts';
import type { Spectrum } from './fft.ts';
import { type FixedConvolution, type FixedSpectrum, type Rounding, twiddleFrac } from './fixed.ts';
import { type Factors, GRADIENTS, type Kernel, gaussian, kernelSum } from './kernels.ts';
import type { Border, Plane } from './plane.ts';

/*
 * The textbook model of rounding noise. Each rounding that really happens adds an error spread evenly over one step,
 * and all errors are independent of each other and of the image. Results are mean square errors in grey levels.
 */

/** Mean square of an error spread evenly over one step: around zero, or below it when truncating. */
const spread = (step: number, mode: Rounding) => step ** 2 / (mode === 'truncate' ? 3 : 12);
const meanSquare = (data: Float64Array) => data.reduce((a, v) => a + v * v, 0) / data.length;

/** Sum of the squared errors to expect in the coefficients. Those that are exact do not count. */
const coefficientError = (kernel: Kernel, { coef }: FixedConvolution) =>
  kernel.c.filter((v) => !Number.isInteger(v * 2 ** coef.rounded)).length * spread(2 ** -coef.rounded, 'nearest');

/** Rounding of the result: how much it scatters, and the constant offset that truncation adds. */
function outputRounding(c: FixedConvolution, mode: Rounding) {
  const step = c.sumFrac > c.out.frac ? 2 ** -c.out.frac : 0;
  return { scatter: spread(step, 'nearest'), offset: mode === 'truncate' ? -step / 2 : 0 };
}
const power = (r: { scatter: number; offset: number }) => r.scatter + r.offset ** 2;

export const convolutionNoise = (input: Plane, kernel: Kernel, c: FixedConvolution, mode: Rounding) =>
  coefficientError(kernel, c) * meanSquare(input.data) + power(outputRounding(c, mode));

/** A row pass and then a column pass, with a rounding after each. */
export function separableNoise(input: Plane, { row, col }: Factors, first: FixedConvolution, second: FixedConvolution, border: Border, mode: Rounding): number {
  const [a, b] = [outputRounding(first, mode), outputRounding(second, mode)];
  return coefficientError(row, first) * meanSquare(convolve(input, col, border).data)
    + coefficientError(col, second) * meanSquare(convolve(input, row, border).data)
    + a.scatter * col.c.reduce((t, v) => t + v * v, 0) + b.scatter
    + (a.offset * kernelSum(col) + b.offset) ** 2; // the column scatters the first errors, but passes on their offset whole
}

/** For the size of the gradient, taken with the square root. An error across the gradient hardly changes its size, so only the part along it counts. */
export function gradientNoise(input: Plane, o: EdgeOptions, e: FixedEdges, mode: Rounding): number {
  const g = GRADIENTS[o.gradient];
  let sum = 0;
  for (const [kernel, stage] of [[g.x, e.stages.x], [g.y, e.stages.y]] as const) {
    if (e.stages.smooth) {
      // Wrong coefficients blur the gradient of the image a little differently. Rounded pixels go through the derivative, which cancels an offset.
      sum += coefficientError(gaussian(o.sigma), e.stages.smooth) * meanSquare(convolve(input, kernel, o.border).data);
      sum += outputRounding(e.stages.smooth, mode).scatter * kernel.c.reduce((a, v) => a + v * v, 0);
    }
    sum += power(outputRounding(stage, mode));
  }
  return (sum / 2 + spread(2 ** -e.code.frac, 'truncate')) / g.norm ** 2; // the integer square root always rounds down
}

export interface FourierRun {
  /** Float spectrum of the image, and the gain of the filter. */
  spectrum: Spectrum;
  gain: Float64Array;
  words: FixedSpectrum;
  /** After the forward transform, after the inverse, and with the constant added back. */
  forward: FixedSpectrum;
  back: FixedSpectrum;
  out: FixedSpectrum;
}

/** Mean square error of the filtered image. The shifts are taken from the run, because block scaling picks them from the image. */
export function fourierNoise({ spectrum, gain, words, forward, back, out }: FourierRun, mode: Rounding): number {
  const { w, h, bits, coefBits } = words;
  const n = w * h;
  const step = (exp: number) => 2 ** (exp - (bits - 1));
  const constant = spread(2 ** -twiddleFrac(coefBits), 'nearest');
  // Power per bin, without the average: it only ever meets the twiddle 1, which is exact.
  let before = 0;
  let after = 0;
  let gainSquared = 0;
  let inexact = 0;
  for (let i = 0; i < n; i++) {
    const power = i === 0 ? 0 : spectrum.re[i] ** 2 + spectrum.im[i] ** 2;
    before += power / n;
    after += (power * gain[i] ** 2) / n;
    gainSquared += gain[i] ** 2 / n;
    if (gain[i] !== 0 && gain[i] !== 1) inexact += 1 / n;
  }
  /** Noise per real or imaginary part after all stages. `signal` is the power per value going in. */
  const stages = (noise: number, signal: number, exp: number, shifts: number[]) => {
    const lengths = [w, h].flatMap((side) => Array.from({ length: Math.log2(side) }, (_, i) => 2 ** (i + 1)));
    lengths.forEach((len, i) => {
      exp += shifts[i];
      const turning = 1 - Math.min(1, 4 / len); // butterflies whose twiddle is neither 1 nor -j
      noise = 2 * noise + turning * signal * constant + (shifts[i] > 0 ? 1 : turning) * spread(step(exp), mode);
      signal *= 2;
    });
    return noise;
  };
  let noise = step(words.exp) > 1 ? spread(step(words.exp), mode) : 0;
  noise = stages(noise, before / n, words.exp, forward.shifts);
  noise = noise * gainSquared + inexact * ((before * constant) / 2 + spread(step(forward.exp), mode));
  noise = stages(noise, after, forward.exp, back.shifts) / n ** 2;
  return noise + (out.exp > back.exp ? spread(step(out.exp), mode) : 0);
}
