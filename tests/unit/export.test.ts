import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { type Bundle, cHeader, exportConvolution, exportFourier, hexFile } from '../../src/engine/export.ts';
import { plane } from '../../src/engine/plane.ts';
import { DEFAULTS, type State, settings } from '../../src/state.ts';

const camera = plane(256, 256, Float64Array.from(readFileSync(new URL('../../public/images/camera.gray', import.meta.url))));
const make = (kind: 'conv' | 'fft', patch: Partial<State>) => {
  const s = { ...DEFAULTS, ...patch };
  return kind === 'conv' ? exportConvolution(camera, settings(s), s.x, s.y) : exportFourier(camera, settings(s), s.y);
};
const cases: ['conv' | 'fft', Partial<State>][] = [
  ['conv', {}],
  ['conv', { bits: 24 }],
  ['conv', { bits: 6, rounding: 'truncate', border: 'wrap', kernel: 'sharpen', x: 0, y: 255 }],
  ['conv', { bits: 12, coef: 7, rounding: 'even', border: 'zero', kernel: 'custom', custom: '1 2 3 4 5 6 7 8 9' }], // no symmetry, so a missed flip shows
  ['conv', { bits: 16, split: 1, x: 200, y: 3 }],
  ['conv', { bits: 24, coef: 9, split: 1, kernel: 'sobelx', rounding: 'truncate', border: 'replicate' }],
  ['conv', { bits: 7, split: 1, kernel: 'motion' }], // cannot be split
  ['fft', {}],
  ['fft', { bits: 24, rounding: 'even' }],
  ['fft', { bits: 16, coef: 8, scaling: 'block', centre: 'mean' }],
  ['fft', { bits: 9, scaling: 'guard', centre: 'mid', rounding: 'truncate', y: 200 }],
  ['fft', { bits: 24, scaling: 'guard', centre: 'mean' }],
  ['fft', { bits: 8, scaling: 'none', chain: 1 }],
];

describe('export', () => {
  const dir = mkdtempSync(join(tmpdir(), 'export-'));
  afterAll(() => rmSync(dir, { recursive: true }));

  it.each(cases)('reads back from the header and the hex files, and fits its words: %s %o', (kind, patch) => {
    const b: Bundle = make(kind, patch);
    const header = cHeader(b, 'test');
    for (const { name, value } of b.constants) expect(header).toContain(`#define ${kind.toUpperCase()}_${name.toUpperCase()} (${value})`);
    for (const a of b.arrays) {
      const [lo, hi] = a.signed ? [-(2 ** (a.bits - 1)), 2 ** (a.bits - 1) - 1] : [0, 2 ** a.bits - 1];
      expect(a.values.every((v) => Number.isInteger(v) && v >= lo && v <= hi)).toBe(true);
      const body = new RegExp(`int(8|16|32)_t ${kind}_${a.name}\\[(\\d+)\\] = \\{([^}]*)\\}`).exec(header)!;
      expect(Number(body[1])).toBeGreaterThanOrEqual(a.bits);
      expect(Number(body[2])).toBe(a.values.length);
      expect(body[3].split(',').slice(0, -1).map(Number)).toEqual(a.values);
      const words = hexFile(a, 'test').split('\n').filter((l) => l && !l.startsWith('//'));
      expect(words.every((w) => w.length === Math.ceil(a.bits / 4))).toBe(true);
      expect(words.map((w) => parseInt(w, 16)).map((v) => (a.signed && v >= 2 ** (a.bits - 1) ? v - 2 ** a.bits : v))).toEqual(a.values);
    }
  });

  it('says what was subtracted, so that inputs and the average can be read as grey levels', () => {
    for (const centre of ['none', 'mid', 'mean'] as const) {
      const b = make('fft', { bits: 16, centre, y: 54 });
      const [n, bits, minus, inExp, outExp] = ['n', 'bits', 'minus', 'in_exp', 'out_exp'].map((k) => b.constants.find((c) => c.name === k)!.value);
      const [input, out] = ['in_re', 'out_re'].map((k) => b.arrays.find((x) => x.name === k)!.values);
      const row = Array.from(camera.data.slice(54 * 256, 55 * 256));
      expect(input.map((v) => v * 2 ** (inExp - (bits - 1)) + minus)).toEqual(row);
      const mean = out[0] * 2 ** (outExp - (bits - 1)) / n + minus;
      expect(Math.abs(mean - row.reduce((p, q) => p + q) / n)).toBeLessThan(0.05);
    }
  });

  // Needs a C compiler, which CI has.
  const cc = ['cc', 'gcc', 'clang'].find((c) => spawnSync(c, ['--version']).status === 0);
  it.skipIf(!cc)('gives the expected output in C, bit for bit', () => {
    cases.forEach(([kind, patch], i) => {
      const [header, program] = [join(dir, `${i}.h`), join(dir, `${i}`)];
      writeFileSync(header, cHeader(make(kind, patch), 'test'));
      execFileSync(cc!, ['-std=c99', '-Wall', '-Werror', `-D${kind.toUpperCase()}`, '-include', header, 'scripts/check_export.c', '-o', program]);
      const run = spawnSync(program, { encoding: 'utf8' });
      expect(`${i}: ${run.stdout}`).toBe(`${i}: 0 of ${kind === 'conv' ? 1024 : 256} differ\n`);
    });
  });
});
