# Plan

## Goal

Show what a word length costs. The same three operations run in floating point and in fixed point, side by side, and every difference can be traced to one pixel and its bits.

## Done

1. **Engine in floating point.** Convolution with four border modes, Sobel, Prewitt and Scharr gradients, Canny, a radix-2 2-D FFT and its inverse, radial filters.
2. **Engine in fixed point.** Word lengths from 6 to 24 bits, three rounding modes, saturation, and three ways to scale the FFT.
3. **Independent references.** SciPy for convolution, NumPy for the FFT, OpenCV for Canny, and a second fixed-point implementation on Python's exact integers. All fixed-point tests ask for equality, not closeness.
4. **Measurements.** `npm run results` writes `results/word-length.csv` and `results/fft-scaling.csv` for five images.
5. **Web app.** Convolution, Edges, Fourier and Precision, with keyboard access, two themes, a phone layout and shareable links.

## Decisions

| Decision | Reason |
|---|---|
| TypeScript engine, Python only as a reference | One engine serves the site, the measurements and the tests. The reference stays independent because it shares no code. |
| One word length for coefficients, stored results and twiddles | One control keeps the comparison readable. Separate lengths are in the backlog. |
| Integers held in doubles | Exact below 2^53, and faster than BigInt. This is what limits words to 24 bits. |
| Exact accumulator, one rounding | This is how DSP blocks work. The app shows the width the accumulator needs. |
| Binary point from the kernel's worst-case gain | Hardware fixes it at design time, so it cannot depend on the image. |
| Twiddles with 2 integer bits | 1 and −1 are then exact, which avoids an error in every trivial butterfly. |
| Block scaling shares one exponent per frame and reserves 1 + √2 of headroom | It never clips and needs no second pass. The price is measured below. |
| Halve at every stage is the default | It measured better than block scaling on four of five images with the default filter. |
| Canny ties go to the left or upper pixel | Same as OpenCV, so the two can be compared pixel for pixel. |
| 256 × 256 images | A power of two, and fast enough to follow a slider without a worker. |

## Findings

- Convolution reaches 50 dB with 8 to 10 bits, and the edge gradient with 7 or 8. The FFT round trip needs 16 or 17.
- Block scaling was expected to win and mostly did not. With a low-pass filter it is about 5 dB worse than halving on four images. A mean above about 106 grey levels (256 / (1 + √2)) forces one more shift than halving would. Coins has a mean of 97 and escapes it. With a high-pass filter the two are within 0.3 dB of each other, except on Coins, where block scaling is 6 dB better (all at 16 bits).
- Canny differs in a few pixels even at 14 bits, where the gradient error is far below one grey level, because each decision is yes or no.

## Backlog

Take these in order. Each needs a reference or closed-form check, and a line in Findings with measured numbers.

1. **Remove the mean before the FFT.** Subtract it (or 128), and add it back after the inverse. Measure how many bits it saves in both scaling modes.
2. **Block scaling with guard bits.** Pick the shift from the values a stage actually produced instead of the worst case. Compare with the current rule and say what it costs in hardware.
3. **Separate word lengths** for coefficients or twiddles and for data, with a small map of which one limits the result.
4. **Predicted noise.** Overlay the textbook rounding-noise model on the Precision chart, and explain where the measurement leaves it.
5. **Separable convolution.** Two 1-D passes with a rounded intermediate: multiplications saved, error added.
6. **Cheaper gradient size.** |gx| + |gy| and alpha-max-beta-min beside the integer square root, judged by the edges they change.
7. **Export for hardware.** Coefficients, twiddles and test vectors as a C header and as hex files, with a test that reads them back.
8. **Speed.** Move the per-frame work to a worker if a slider step takes over 50 ms on a slow machine. Measure first.
9. **Accessibility and phone pass**, by keyboard and with 200% text.
