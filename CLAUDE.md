# Image processing pipeline

Convolution, Canny edge detection and a 2-D FFT written from scratch, each run twice: in floating point, and in fixed point at a word length from 6 to 24 bits. A static web app compares the two. Vite and TypeScript, no UI framework, one font as the only runtime dependency. `docs/PLAN.md` holds the design decisions, their reasons and the backlog.

## Commands

```
npm run dev                  # development server
npm run check                # unit tests, type check, build. Run before every commit
npm run e2e -- --trace off   # browser tests, desktop and phone (builds first)
npm run results              # re-measure results/*.csv (about 40 s on 4 cores)
npx vitest run tests/unit/engine.test.ts    # one file
```

Stop a running `npm run preview` before `npm run e2e`: both use port 4174.

`tests/unit/reference.json` is generated: `pip install -r scripts/requirements.txt && python scripts/make_reference.py`. Never edit it by hand, and never regenerate it to make a failing test pass.

## Layout

- `src/engine/` is pure numerics with no DOM access. `plane`, `kernels` → `convolve`, `fft` → `fixed` → `edges` → `pipeline`. Nothing outside it does arithmetic on images.
- `src/state.ts` holds one flat state object, its link encoding, and `settings()`, which turns it into engine input.
- `src/ui/` holds the shared parts: image frames, the bit register, the chart, form fields.
- `src/views/` has one file per tool. The slow part is a task in `src/compute.ts`, run in a worker when its inputs change. `accept` takes the result, `paint` draws it, and `probe` runs whenever the inspected point moves. Until a new result arrives, everything shown describes the last one.
- `src/demo.ts` holds the steps of the guided demo. Its texts make claims, and `tests/unit/demo.test.ts` checks them.
- `src/sweep.worker.ts` measures every word length off the main thread.
- `scripts/results.ts` and the tests import the engine directly in Node. Keep the `.ts` in engine import paths, and use only erasable TypeScript there (no enums).

## Rules for the engine

- **No library does the image work.** No FFT, convolution or edge-detection package in `src/`. SciPy, NumPy and OpenCV are for `scripts/make_reference.py` only.
- **Fixed point means integers.** Codes are whole numbers in a `Float64Array`. Every product and sum must stay below 2^53, or the simulation is silently wrong. Check this first when you add an operation or raise `MAX_BITS`.
- **Only round where hardware would.** Sums of products are exact, then rounded once. If a new step rounds, say so in its comment.
- **Convolution flips the kernel.** The derivative kernels in `GRADIENTS` are stored already flipped, so that positive means brighter to the right and below.
- The binary point of a convolution comes from the worst-case gain of the ideal kernel, never from the image. Hardware has to be right for every image.
- The value of a code is `code / 2^frac`. `frac` may be negative, when one step is worth more than one grey level.
- FFT bins are unnormalised: bin 0 is the sum of all pixels. The fixed FFT keeps one exponent for the whole frame. Sides must be powers of two.
- Gradients and thresholds are in grey levels per pixel. The stored magnitude is not divided by the kernel norm; only the display is.
- Changing the fixed-point rules means changing `scripts/make_reference.py` by hand too, from the written rule and not by translating the TypeScript. The two must stay independent.

## No invented results

Every number in the README, the app text and the docs comes from `results/`, a test, or a live run. If you change the engine or the defaults, run `npm run results` and check that the prose is still true, including the paragraph about block scaling in `src/views/fourier.ts`.

## Interface rules

- Cyan is always floating point and magenta is always fixed point, in text, maps and marks. Do not use either for anything else. The error map uses them as its two poles.
- The surround is pure grey, with no tint. A coloured surround changes how a grey image looks.
- The register is the one bold element: it sets the word length and shows the bits of the inspected value. Keep the rest quiet.
- The images, the verdict and the register must fit in 1366 × 700. A browser test checks this.
- On a phone, buttons are at least 44 px high, and the settings come straight after the register.
- Text sizes are in rem and breakpoints in em, so that the reader's text size counts. A browser test at 200% checks that nothing is cut off or scrolls sideways.
- The order in the page is the order on a phone and of the Tab key. The wide layout moves the settings beside it with the grid, never with `order`.
- Dark colours appear twice in `style.css` (theme button, and system setting). Change both.
- Build DOM with `h()` and `svg()`, which create text nodes. Do not use `innerHTML`.
- A new state key goes in `DEFAULTS`, with its choices or range beside it, because links are untrusted input.
- Text is sentence case, plain and short. Errors say what to fix.
- `tests/e2e/a11y.spec.ts` runs axe in both themes. Add new screens to its list.
- Look at a screenshot at 1366 px and 390 px, light and dark, before calling a visual change done.

## Plugins

Use the `frontend-design` and `dataviz` skills for anything visible, the installed Playwright to look at it, and `code-review` on the diff before pushing.
