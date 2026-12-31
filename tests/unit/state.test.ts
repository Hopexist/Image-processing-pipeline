import { describe, expect, it } from 'vitest';
import { DEFAULTS, type State, decodeState, encodeState, kernelOf, parseCustom } from '../../src/state.ts';
import { bitsOf, weight } from '../../src/ui/register.ts';

describe('links', () => {
  it('round-trips, and leaves defaults out', () => {
    expect(encodeState(DEFAULTS)).toBe('');
    const s: State = { ...DEFAULTS, tab: 'fourier', bits: 17, kernel: 'custom', custom: '1 2 3 4 5 6 7 8 9', filter: 'band', chain: 1, low: 0, scaling: 'none', centre: 'mean', coef: 12, map: 'fft', model: 1, split: 1, size: 'mix' };
    expect(decodeState(`#${encodeState(s)}`)).toEqual(s);
  });
  it('falls back on anything it does not know', () => {
    expect(decodeState('#bits=9.5&x=abc&image=upload&tab=&chain=2&toString=1&low=99&coef=3&map=x&sigma=Infinity')).toEqual(DEFAULTS);
    expect(decodeState('#low=20&high=10')).toMatchObject({ low: 10, high: 10 });
  });
  it('accepts square kernels only', () => {
    expect(parseCustom('1, 2; 3 4 5 6 7 8 9')?.size).toBe(3);
    for (const bad of ['', '1 2 3 4', '1 2 3 4 5 6 7 8 x', '1 2 3 4 5 6 7 8 1e9']) expect(parseCustom(bad)).toBeNull();
    expect(kernelOf({ ...DEFAULTS, kernel: 'gauss', sigma: 3 }).size).toBe(7);
  });
});

describe('register', () => {
  it('writes two\'s complement', () => {
    expect(bitsOf(5, 6).join('')).toBe('000101');
    expect(bitsOf(-1, 6).join('')).toBe('111111');
    expect(bitsOf(-32, 6).join('')).toBe('100000');
  });
  it('names bit weights', () => {
    expect([7, 0, -1, -4, 14].map(weight)).toEqual(['128', '1', '½', '2⁻⁴', '2¹⁴']);
  });
});
