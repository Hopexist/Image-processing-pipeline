import type { FixedConvolution, Rounding } from './fixed.ts';
import { centreValue, fixedTransform, pixelsToWords, twiddleFrac, encode } from './fixed.ts';
import { twiddles } from './fft.ts';
import { type Settings, runConvolution, stageInputs } from './pipeline.ts';
import { type Border, type Plane, plane } from './plane.ts';

/** Integers for hardware or firmware: constants, and a test vector with the output they must give. */
export interface Bundle {
  /** Prefix of every name. */
  name: 'conv' | 'fft';
  about: string[];
  constants: { name: string; value: number; note: string }[];
  arrays: { name: string; bits: number; signed: boolean; note: string; values: number[] }[];
}

const ROUND: Record<Rounding, number> = { truncate: 0, nearest: 1, even: 2 };
const BORDER: Record<Border, number> = { zero: 0, replicate: 1, mirror: 2, wrap: 3 };
const rounding = (r: Rounding) => ({ name: 'round', value: ROUND[r], note: '0: down, 1: halves up, 2: halves to even' });
/** Side of the piece of the image that serves as test vector. */
export const PATCH = 32;

/** The kernel as it runs, on the 32 x 32 pixels around (x, y). */
export function exportConvolution(img: Plane, s: Settings, x: number, y: number): Bundle {
  const left = Math.max(0, Math.min(img.w - PATCH, x - PATCH / 2));
  const top = Math.max(0, Math.min(img.h - PATCH, y - PATCH / 2));
  const patch = plane(PATCH, PATCH);
  for (let j = 0; j < PATCH; j++) patch.data.set(img.data.subarray((top + j) * img.w + left, (top + j) * img.w + left + PATCH), j * PATCH);
  const { fixed } = runConvolution(patch, s);
  const n = s.kernel.size;
  const mid = (n - 1) / 2;
  const { first } = fixed;
  // Only the middle row and the middle column of a split kernel are not zero.
  const passes: { run: FixedConvolution; w: number; h: number; codes: number[] }[] = first
    ? [{ run: first, w: n, h: 1, codes: first.coef.c.slice(mid * n, (mid + 1) * n) }, { run: fixed, w: 1, h: n, codes: fixed.coef.c.filter((_, i) => i % n === mid) }]
    : [{ run: fixed, w: n, h: n, codes: fixed.coef.c }];
  const small = (name: string, note: string, values: number[]) => ({ name, bits: 8, signed: false, note, values });
  return {
    name: 'conv',
    about: [
      'For each pass: out(x, y) = the sum of coef(i, j) * in(x + i - w / 2, y + j - h / 2), shifted right by pass_shift, rounded once, and clipped to a signed word.',
      'The coefficients are already flipped. A second pass starts where the first one ends in coef, and reads the output of the first.',
      `The test vector is a ${PATCH} x ${PATCH} piece of the image, with its own border.`,
    ],
    constants: [
      { name: 'bits', value: s.bits, note: 'word length of the results' },
      { name: 'coef_bits', value: s.coefBits ?? s.bits, note: 'word length of the coefficients' },
      rounding(s.rounding),
      { name: 'border', value: BORDER[s.border], note: 'beyond the edge, 0: zero, 1: repeat the edge pixel, 2: mirror, 3: wrap around' },
      { name: 'passes', value: passes.length, note: '' },
      { name: 'acc_bits', value: Math.max(...passes.map((p) => p.run.accumulatorBits)), note: 'signed accumulator that cannot overflow' },
      { name: 'out_frac', value: fixed.out.frac, note: 'a result is worth code / 2^out_frac grey levels' },
      { name: 'size', value: PATCH, note: 'width and height of the test vector' },
    ],
    arrays: [
      small('pass_w', 'width of the kernel in each pass', passes.map((p) => p.w)),
      small('pass_h', 'height of the kernel in each pass', passes.map((p) => p.h)),
      small('pass_shift', 'right shift after each pass', passes.map((p) => p.run.sumFrac - p.run.out.frac)),
      { name: 'coef', bits: s.coefBits ?? s.bits, signed: true, note: 'coefficients, row by row, flipped', values: passes.flatMap((p) => p.codes.slice().reverse()) },
      { name: 'in', bits: 8, signed: false, note: 'test input, row by row', values: Array.from(patch.data) },
      { name: 'out', bits: s.bits, signed: true, note: 'expected output, row by row', values: Array.from(fixed.out.data) },
    ],
  };
}

/** The forward FFT along row y of the image, with its twiddles. */
export function exportFourier(img: Plane, s: Settings, y: number): Bundle {
  const input = stageInputs(img, s).fixed;
  const coefBits = s.coefBits ?? s.bits;
  const words = pixelsToWords(input, s.bits, s.rounding, s.centre, coefBits);
  const n = input.w;
  const line = { ...words, h: 1, re: words.re.slice(y * n, (y + 1) * n), im: new Float64Array(n) };
  const out = fixedTransform(line, false, s.scaling, s.rounding);
  const t = twiddles(n);
  const frac = twiddleFrac(coefBits);
  const word = (name: string, note: string, values: Float64Array) => ({ name, bits: s.bits, signed: true, note, values: Array.from(values) });
  const turn = (name: string, note: string, values: Float64Array) => ({ name, bits: coefBits, signed: true, note, values: Array.from(values, (v) => encode(v, frac)) });
  return {
    name: 'fft',
    about: [
      'Radix-2, decimation in time: put the input in bit-reversed order, then run log2(n) stages. In the stage of length len, butterfly k uses twiddle k * n / len.',
      'a + w b and a - w b are kept exact, with tw_frac more fraction bits than the word. They are then shifted right by tw_frac + shift, rounded once, and clipped.',
      'The test vector is one row of the image on its own. In a 2-D transform, block scaling picks one shift per stage for the whole frame.',
    ],
    constants: [
      { name: 'n', value: n, note: 'points' },
      { name: 'bits', value: s.bits, note: 'word length of the data' },
      { name: 'tw_bits', value: coefBits, note: 'word length of the twiddles' },
      { name: 'tw_frac', value: frac, note: 'a twiddle is worth code / 2^tw_frac' },
      rounding(s.rounding),
      { name: 'minus', value: centreValue(input, s.centre), note: 'already subtracted from every pixel of the test input' },
      { name: 'in_exp', value: line.exp, note: 'an input is worth code * 2^(in_exp - (bits - 1)) grey levels, plus minus' },
      { name: 'out_exp', value: out.exp, note: 'an output is worth code * 2^(out_exp - (bits - 1)); bin 0 also lacks n * minus' },
    ],
    arrays: [
      turn('tw_re', 'cos(2 pi k / n), for k below n / 2', t.cos),
      turn('tw_im', '-sin(2 pi k / n)', t.sin),
      { name: 'shift', bits: 8, signed: true, note: 'right shift of each stage, negative for a left shift', values: out.shifts },
      word('in_re', 'test input, in natural order; the imaginary part is zero', line.re),
      word('out_re', 'expected output, real part', out.re),
      word('out_im', 'expected output, imaginary part', out.im),
    ],
  };
}

/** Everything in one C header. `made` says which settings it came from. */
export function cHeader({ name, about, constants, arrays }: Bundle, made: string): string {
  const guard = `${name.toUpperCase()}_H`;
  const width = (bits: number) => (bits <= 8 ? 8 : bits <= 16 ? 16 : 32);
  return [
    `// ${made}`, ...about.map((l) => `// ${l}`), `#ifndef ${guard}`, `#define ${guard}`, '#include <stdint.h>', '',
    ...constants.map((c) => `#define ${name.toUpperCase()}_${c.name.toUpperCase()} (${c.value})${c.note && ` // ${c.note}`}`),
    ...arrays.flatMap((a) => {
      const lines: string[] = [];
      for (let i = 0; i < a.values.length; i += 16) lines.push(`  ${a.values.slice(i, i + 16).join(', ')},`);
      return ['', `// ${a.note}, ${a.bits} bits`, `static const ${a.signed ? '' : 'u'}int${width(a.bits)}_t ${name}_${a.name}[${a.values.length}] = {`, ...lines, '};'];
    }),
    '', '#endif', '',
  ].join('\n');
}

/** One array for $readmemh: a word per line, negative numbers in two's complement. */
export function hexFile(a: Bundle['arrays'][number], made: string): string {
  const digits = Math.ceil(a.bits / 4);
  return [`// ${made}`, `// ${a.note}, ${a.bits} bits${a.signed ? ', two\'s complement' : ''}`,
    ...a.values.map((v) => (v < 0 ? v + 2 ** a.bits : v).toString(16).padStart(digits, '0')), ''].join('\n');
}
