import { DEFAULTS, type State } from './state.ts';

export interface Step {
  title: string;
  text: string;
  /** Settings that differ from the defaults. */
  state: Partial<State>;
  /** The part of the page the step is about. */
  look: 'pictures' | 'word';
}

/** The guided demo. What it claims about the Camera image is checked in tests/unit/demo.test.ts. */
export const STEPS: Step[] = [
  {
    title: 'One picture, worked out twice',
    text: 'Left of the line, a blur in floating point. Right of it, the same blur with whole numbers of only 10 bits. They look the same. The coloured map shows the tiny difference, made much stronger.',
    state: { tab: 'conv' },
    look: 'pictures',
  },
  {
    title: 'The same 10 bits, a harder job',
    text: 'Now the picture is split into waves, and put together again from the slow ones. The numbers grow at every stage, 10 bits cannot hold them, and noise takes over.',
    state: { tab: 'fourier' },
    look: 'pictures',
  },
  {
    title: 'Six more bits remove the noise',
    text: 'The word now has 16 bits, and the two halves match again. Drag the row of bits to the left to see where the noise comes back.',
    state: { tab: 'fourier', bits: 16 },
    look: 'word',
  },
  {
    title: 'Or work smarter, with 13',
    text: 'This matches as well with three bits fewer. The average brightness is taken out first, and each stage gives up only the bits it has to.',
    state: { tab: 'fourier', bits: 13, scaling: 'guard', centre: 'mean' },
    look: 'pictures',
  },
  {
    title: 'Edges are yes or no',
    text: 'Edge detection at 10 bits. Most edges agree. Each coloured dot in the map is a pixel that only one of the two versions calls an edge.',
    state: { tab: 'edges' },
    look: 'pictures',
  },
  {
    title: 'Now your own picture',
    text: 'The report runs all three on one picture, and measures how many bits each of them needs. Try it with yours. It stays on this device.',
    state: { tab: 'report' },
    look: 'pictures',
  },
];

/** Everything a step does not name goes back to the default, so that its text is true whatever was set before. */
export const stateOf = (step: Step): State => ({ ...DEFAULTS, ...step.state });
