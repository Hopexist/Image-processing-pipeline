# Plan

## Goal

Show what a word length costs. The same three operations run in floating point and in fixed point, side by side, and every difference can be traced to one pixel and its bits.

## Done

1. **Engine in floating point.** Convolution with four border modes, Sobel, Prewitt and Scharr gradients, Canny, a radix-2 2-D FFT and its inverse, radial filters.
2. **Engine in fixed point.** Word lengths from 6 to 24 bits, three rounding modes, saturation, and three ways to scale the FFT.
3. **Independent references.** SciPy for convolution, NumPy for the FFT, OpenCV for Canny, and a second fixed-point implementation on Python's exact integers. All fixed-point tests ask for equality, not closeness.
4. **Measurements.** `npm run results` writes `results/word-length.csv` and `results/fft-scaling.csv` for five images.
5. **Web app.** Convolution, Edges, Fourier and Precision, with keyboard access, two themes, a phone layout and shareable links.
6. **Subtract before the FFT.** Nothing, 128 or the rounded mean, added back in fixed point after the inverse.
7. **Block scaling with guard bits.** Each stage is kept exact, then shifted by the least that clips nothing.
8. **Separate word lengths** for the data and for coefficients, twiddles and gains, with a map of which one sets the limit.
9. **Predicted noise.** The textbook model beside every measured line on the Precision chart.
10. **Separable convolution.** A row pass, a rounded result, and a column pass.
11. **Cheaper gradient size.** |x| + |y| or max + 3/8 min in place of the integer square root, in fixed point only.
12. **Export for hardware.** Coefficients, twiddles and test vectors as a C header and as hex files.
13. **Speed.** The arithmetic of every tool runs in a worker, and pictures that did not change are not painted again.
14. **Accessibility and phone pass.** Text can grow to 200%, and Tab follows the order on the page.
15. **Demo and report.** A guided walk in six steps on the real tools, a report on any picture, and images by file, drop or paste.

## Decisions

| Decision | Reason |
|---|---|
| TypeScript engine, Python only as a reference | One engine serves the site, the measurements and the tests. The reference stays independent because it shares no code. |
| Coefficients, twiddles and filter gains share one length, which follows the data by default | One control keeps the comparison readable. The second length is there when you want to know which one matters. |
| The noise model stays the textbook one, and is not tuned to fit | Where it misses is the interesting part. It takes the shifts from the run, counts only roundings that lose something, and leaves the average out of the twiddle errors, because it only meets the twiddle 1. |
| In two passes, the row keeps the gain and the sizes in the column add up to 1 | The first result then uses its whole word, and the second pass cannot outgrow it. |
| Splitting applies to the Convolution tool, not to the blur before Canny | One switch, one place to see what it does. The convolved image can still feed the other tools. |
| The map measures every second length | 100 pairs take a few seconds. All 361 would take four times as long and show the same line. |
| Integers held in doubles | Exact below 2^53, and faster than BigInt. This is what limits words to 24 bits. |
| Exact accumulator, one rounding | This is how DSP blocks work. The app shows the width the accumulator needs. |
| Binary point from the kernel's worst-case gain | Hardware fixes it at design time, so it cannot depend on the image. |
| Twiddles with 2 integer bits | 1 and −1 are then exact, which avoids an error in every trivial butterfly. |
| Block scaling shares one exponent per frame and reserves 1 + √2 of headroom | It never clips and needs no second pass. The price is measured below. |
| Halve at every stage is the default | It measured better than block scaling on four of five images with the default filter. |
| The mean is rounded to a whole grey level, and 128 halves the full scale of the input words | Both subtractions are then exact. 128 needs no arithmetic at all in hardware: it flips the top bit. The mean needs one pass over the frame first. |
| Headroom after the filter comes from its impulse response, for the worst image it could meet | A sharp filter overshoots. Without room it clips, and more bits do not help. The rule looks only at the filter, so it holds for every image, and it costs nothing for a Gaussian low-pass. |
| Guard bits keep the whole exact result, not one or two extra bits | It is the best that choosing a shift per stage can do, and it still rounds once per stage. Fewer guard bits would round twice. |
| Nothing is subtracted by default | The plain FFT is the textbook case, and it is what older links mean. |
| The cheap gradient sizes keep the same thresholds | OpenCV does the same without `L2gradient`, and the change in edges is then the full price. |
| max + 3/8 min, not another pair of constants | Two shifts and two additions, exact until one rounding. Its error runs from −2.8% to +6.8%. |
| Float magnitudes drop their last bits before Canny | On a clean step two pixels tie exactly. Errors near 1e-15 used to pick the winner, which put 1422 needless edge pixels on the test chart. |
| The export holds a 32 × 32 piece of the image, and one row for the FFT | Small enough to read and to simulate, and each piece is complete: the same rules, with its own border and its own shifts. |
| Coefficients are exported already flipped, and a split kernel as 1 × n and n × 1 | The receiving side is then a plain sum of products, the same for one pass or two. |
| In the register, the 7 × 7 kernel, the FFT stages and the map, text grows only as far as its cell allows | These grids have to stay on one line to make sense. The bits, the marked pixel and the result are also written out above or beside them, in text that grows in full. |
| Large text on a desktop gets the layout for a small screen | Two columns at 200% leave neither enough room. |
| Canny ties go to the left or upper pixel | Same as OpenCV, so the two can be compared pixel for pixel. |
| 256 × 256 images | A power of two, and fast enough to follow a slider. |
| One worker, and only the newest request waits | A slider then never builds a queue. The page keeps the last result, whole, until the next one is there, so that the picture, the bits and the sentence always agree. |
| The demo runs on the real tools, and gives the settings back at the end | Nothing in it is staged, and a visitor can touch everything along the way. Each step starts from the defaults, so that its text is true. A test checks those claims against the engine. |
| The button at the top leads to the report; a drop, a paste or the link in the settings stays in the tool | Someone at the top wants an answer about a picture. Someone in a tool wants that tool on another picture. |
| The report ignores "Use the convolved image as input" | It compares three operations on one picture. In a chain the second would inherit the errors of the first. |
| Every push to `main` updates the live site, if the checks pass | The site and the README then always describe the same version. |
| If the worker cannot load, the page does the work itself | Slower, but nothing is lost. |

## Findings

- Convolution reaches 50 dB with 8 to 10 bits, and the edge gradient with 7 or 8. The FFT round trip needs 16 or 17.
- Block scaling was expected to win and mostly did not. With a low-pass filter it is about 5 dB worse than halving on four images. A mean above about 106 grey levels (256 / (1 + √2)) forces one more shift than halving would. Coins has a mean of 97 and escapes it. With a high-pass filter the two are within 0.3 dB of each other, except on Coins, where block scaling is 6 dB better (all at 16 bits).
- Canny differs in a few pixels even at 14 bits, where the gradient error is far below one grey level, because each decision is yes or no.
- Subtracting the mean lets block scaling reach 50 dB with 11 to 14 bits where it needed 16 or 17 (low-pass filter, five images; a saving of 2 to 6 bits, 2 to 5 with a high-pass filter). Subtracting 128 saves 1 to 6. Halving gains nothing from the mean. From 128 it gains 5.5 to 5.7 dB with the low-pass filter and 2.3 to 2.6 dB with the high-pass one, at 16 bits, which is one bit either way.
- Rounding halves upwards leaves a constant bias in the spectrum, which the inverse gathers into a spike at pixel (0, 0). On Camera at 12 bits with block scaling and the mean removed, the largest error is 136 grey levels there. With half to even it is 12, and lies elsewhere. The typical error hardly changes (2.07 against 2.31).
- Guard bits against block scaling, low-pass filter: 1 or 2 bits shorter for 50 dB with nothing subtracted, and 1 bit shorter on every image with the mean removed (3.9 to 5.7 dB at 16 bits). With a high-pass filter and the mean removed the saving is 0 or 1 bit, and on Camera it is 0.3 dB worse at 16 bits.
- What guard bits cost: an exact butterfly result needs 2 × the word length, because the twiddle adds bits − 2 fraction bits and the sum grows by at most 1 + √2. So hardware needs a frame memory twice as wide, or runs each stage twice, once to find the shift and once to write.
- Twiddles can be shorter than the data. With 16-bit data and halving, 10-bit twiddles reach 50 dB on all five images, and 12 bits are within 1 dB of 24. With guard bits and the mean removed, the data is cleaner and asks for more: 12 to 16 bits for the same 1 dB.
- A convolution needs coefficients about as long as its data. At equal lengths of 10 bits it loses 1.8 to 3.3 dB against 24-bit coefficients. 18-bit coefficients are worse than 16-bit ones on Camera and Coins with 24-bit data (107 against 120 dB on Camera): which length suits a Gaussian is luck.
- Room for the filter, test chart, sharp low-pass at 0.12, 24 bits. Halving went from 46.3 to 92.6 dB, and guard bits with the mean removed from 46.3 to 125.3, because up to 920 values used to clip at any length. At 16 bits halving pays for the room: 46.1 became 44.5 dB.
- Noise model against measurement, halving FFT. At 24 bits it promises 99.95 dB on all five images, and four of them measure 97.8 to 98.2. The reason is measured too: on Camera the imaginary part, which is thrown away, holds one fifth of the error power that the real part holds, and the model expects them to be equal (2.2 dB). The zone plate, which is symmetric, measures 100.0.
- At 10 bits the model says 15.7 dB and Camera measures 22.8. There, 99% of the waves are smaller than one step, so rounding them to nothing loses less than the model's average error.
- For convolution the model is within 0.1 dB at 24 bits on the three photographs and the zone plate, and 4.3 dB too harsh on the test chart. In between, it misses by up to 6.9 dB on Camera (at 21 bits), because a kernel has only a few distinct coefficients and their errors do not average out.
- Two passes for the default Gaussian: 14 multiplications instead of 49. Averaged over all 19 word lengths it loses 1.2 to 1.7 dB on four images and gains 1.1 dB on the test chart. Single lengths range from 9.5 dB worse (Camera, 14 bits) to 7.8 dB better (Camera, 9 bits), because the two sets of coefficients round differently. Camera reaches 50 dB with 8 bits instead of 9.
- The 5 × 5 box goes from 25 to 10 and loses 2.2 to 2.6 dB on the same four images. Sobel goes from 6 to 5 and is unchanged from 9 bits up.

- Without the square root, edges change and stay changed. At 24 bits, where the root changes none on the photographs and the zone plate, |x| + |y| changes 982 pixels on Camera (3253 edge pixels in floating point), 1714 on Coins (5511), 783 on Brick (8957) and 372 on the zone plate (5592). Most are additions. max + 3/8 min changes 272, 513, 220 and 64.
- At 10 bits the root changes 202, 586, 314 and 134 pixels on those images, max + 3/8 min 385, 707, 421 and 162, and |x| + |y| 967, 1685, 887 and 398.
- On the test chart many edges are exact ties. In fixed point one rounding step can break a tie, which moves the edge sideways by a pixel: 1519 pixels still differ at 24 bits. No word length cures that, and neither side is wrong.

- The exported integers reproduce the expected output in a separate C program, bit for bit: 7 convolutions and 6 FFTs, from 6 to 24 bits, with every rounding, border and scaling.

- Speed, with the page's CPU slowed four times in Chromium, medians of five steps of the word length. The longest block of the page went from 167 to about 50 ms for convolution, from 277 to under 50 for edges, and from 312 to 53 for Fourier. Fourier still misses the goal of 50 ms by a little: it is what is left of painting three pictures. The slowdown does not reach the worker, so these numbers say how free the page is, not how soon the result comes.
- At full speed a new result shows after 38 ms for convolution and 78 ms for edges and Fourier.

## Backlog

Empty. A new item needs a reference or closed-form check, and a line in Findings with measured numbers.
