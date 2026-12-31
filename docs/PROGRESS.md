# Progress

Run started 2026-12-31 00:50 UTC on `claude/optimistic-edison-wa20k2`. It ended at 02:18 UTC, with the backlog and the last passes done.

## Summary

**What works now.** All nine backlog items and the four last passes are done and pushed. New in the app: subtract 128 or the mean before the FFT, guard bits, a separate length for coefficients with a map of which word sets the limit, a predicted-noise line, kernels in two passes, gradients without a square root, and export as a C header or hex files. The tools compute in a worker, and the page works by keyboard, on a phone and with text at 200%.

**How it was checked.** 877 unit tests and 104 browser tests pass; 4 are skipped because they need a mouse and keyboard or a touch screen. Fixed point matches a separate version on Python's exact integers bit for bit. Floating point is checked against SciPy, NumPy and OpenCV, and the exported header against a C program. No older reference value changed when new ones were added.

| Measured | Before | After |
|---|---|---|
| FFT word for 50 dB, five images | 16 bits (halving), 16 or 17 (block scaling) | 10 to 13 (guard bits, mean removed) |
| Multiplications per pixel, 7 × 7 Gaussian | 49 | 14, for 1.2 to 1.7 dB on four images; the test chart gains 1.1 |
| Edge pixels on the test chart, floating point | 6222, some decided by rounding noise | 4800 |
| Longest block of the page in one slider step, CPU slowed four times | 167, 277, 312 ms (Convolution, Edges, Fourier) | about 50, under 50, 53 ms |
| Unit tests | 118 | 877 |

**Not as hoped.** Fourier misses the 50 ms goal by a little. The noise model is about 7 dB too harsh for a 10-bit FFT on Camera. At 24 bits, 1519 edge pixels on the test chart still differ, because rounding breaks exact ties.

**Unfinished.** Nothing from the backlog. The phone checks ran in an emulated Pixel 7 in Chromium, not on a real phone or in Safari.

**Look at these decisions first**, all in `docs/PLAN.md`:

1. Floating-point gradients are rounded to 2^-30 before Canny, so that ties follow the rule. This is the one change to the floating-point side.
2. Plain halving, the square root and a single pass stay the defaults, although guard bits with the mean removed do better. The first screen still shows the problem, and old links keep their meaning.
3. Filters that can overshoot now reserve headroom from their worst case. With plain halving, a sharp low-pass at 24 bits gains 46 dB on the test chart, and loses 1.6 dB at 16 bits.

## State at the start

`npm run check` was green, and so were the browser tests: 27 passed, 1 skipped (the Tab-key test, which does not apply to a phone). `python scripts/make_reference.py` and `npm run results` reproduced the committed files byte for byte.

## Done

1. **Subtract before the FFT** (nothing, 128 or the mean). 270 whole-path cases match Python's exact integers bit for bit. Block scaling with the mean removed needs 11 to 14 bits for 50 dB instead of 16 or 17. The review found that 128 clipped with high-pass filters; the inverse now reserves a bit when the filter can overshoot.

2. **Block scaling with guard bits.** 90 more whole-path cases match, with the shift found by brute force in Python. For 50 dB it saves 1 or 2 bits over block scaling. With the mean removed too, the FFT needs 10 to 13 bits, against 16 with plain halving. Also fixed: a band filter that starts at zero was shown too bright.

3. **Separate word lengths.** Coefficients, twiddles and gains can have their own length, and a 10 × 10 map in the Precision tool shows which word sets the limit. 36 mixed-length cases match Python bit for bit. With 16-bit data, 10-bit twiddles still reach 50 dB. The review found that overshooting filters clipped in every mode but one, before this run too; headroom now follows from the filter's worst case, and no number in `results/` moved.

4. **Predicted noise.** The textbook model can be drawn beside each line. It agrees within 5% with random errors simulated in NumPy (13 cases); that check caught a wrong coefficient step in my first version. At 24 bits it is about 2 dB too kind to the FFT, and at 10 bits about 7 dB too harsh. Both reasons are measured and explained in the app.

5. **Separable convolution.** Row and column passes match Python bit for bit in 72 cases. The default Gaussian needs 14 multiplications instead of 49, for 1.2 to 1.7 dB on four images. The review found that truncation was modelled as noise in the first pass, when it is an offset; that is fixed and checked by simulation.

6. **Cheaper gradient size.** |x| + |y| and max + 3/8 min can replace the integer square root in the fixed path. The whole fixed edge path now has a second version in Python: 54 cases match in every gradient, size and verdict. |x| + |y| matches OpenCV's `L2gradient=False` on every pixel of three photographs, and both errors reach their closed-form bounds. Also fixed: floating-point noise decided ties on the test chart, which had 6222 edge pixels where 4800 is right.

7. **Export for hardware.** The Convolution and Fourier tools download their integers and a test vector as a C header and as hex files. A test reads both formats back, and a C program that shares no code with the app gets the expected output bit for bit in 13 cases. The review found that the header left out the constant subtracted before the FFT; it is now there.

8. **Speed.** Each tool now computes in a worker, and painting no longer repeats pictures that did not change. With the CPU slowed four times, a word-length step blocks the page for about 50 ms (convolution), under 50 (edges) and 53 (Fourier), against 167, 277 and 312. The pictures are the same to within one level of 255. The Precision sweep takes as long as before, about 6 s. The review found that a download could be labelled with settings newer than its numbers; it is now built from the state at the click.

9. **Accessibility and phone pass.** Body text ignored the reader's text size, and the parts that did grow were cut off. At 200% nothing is cut off or scrolls sideways now, on a desktop and a phone, in all four tools. The settings came after the detail in Tab order but before it on small screens; the page structure now matches. Both have browser tests.

## Last passes

- **README from a clean clone.** `npm ci`, `npm run check`, the dev server, `npm run results` and the C example all work as written, and the results come out identical. Nothing to fix. The pictures in the README are new.
- **Unusual input.** 80 new tests run flat, black, white, noisy and checkerboard images through extreme kernels, the edge path and the FFT at every word length. The numbers held. What failed was the text: large coefficients were cut off in their boxes, some minus signs were hyphens, and a kernel of zeros was told that the data set its limit.
- **Keyboard and phone.** Every setting can be reached with Tab, except that a click on the map has two other controls that do the same. On a phone, a finger on the word or on a divider could not scroll the page, and touching the word at the start of a scroll changed it. Both are fixed and tested with real touch events. Sliders and kernel boxes are 44 px high there now.
- **Dead code.** No unused file, style or function. Thirteen names were exported without need.

## Decisions

- **New reference cases go at the end of `reference.json`, with their own random generator.** After each regeneration I check that every older entry is unchanged, so no existing expectation can move.
