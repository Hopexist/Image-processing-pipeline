# Image processing pipeline

Convolution, Canny edge detection and a 2-D FFT, written from scratch and run twice: once in floating point, once in fixed point with any word length from 6 to 24 bits. The app puts the two side by side and lets you follow a single pixel down to its bits.

![The Fourier tool at 10 bits. The left half of the image is rebuilt in floating point and looks clean. The right half, in fixed point, is full of noise.](docs/images/fourier-dark.png)

At 10 bits a blur is fine and an FFT is not. This project measures why, and by how much.

## Results

Shortest word that brings each operation within 50 dB PSNR of floating point, a typical error of 0.8 grey levels:

| Image | Convolution | Edge gradient | FFT, halve every stage | FFT, block scaling | FFT, guard bits | Guard bits, mean removed |
|---|---|---|---|---|---|---|
| Camera | 9 bits | 8 bits | 16 bits | 17 bits | 16 bits | 13 bits |
| Coins | 8 bits | 8 bits | 16 bits | 16 bits | 15 bits | 13 bits |
| Brick | 8 bits | 7 bits | 16 bits | 17 bits | 15 bits | 11 bits |
| Test chart | 10 bits | 7 bits | 16 bits | 17 bits | 16 bits | 12 bits |
| Zone plate | 9 bits | 7 bits | 16 bits | 17 bits | 15 bits | 10 bits |

Settings: Gaussian blur with σ = 1, Sobel after a σ = 1.4 blur, and a forward and inverse 256 × 256 FFT with a Gaussian low-pass filter at 0.12 cycles per pixel. Every row of data is in [`results/`](results), and `npm run results` measures it again.

- **The FFT needs about twice the bits.** Its values can double at each of 16 stages, so a fixed word has to give up low bits to make room.
- **Block scaling did not help as expected.** It shifts only when it must, but it has to keep headroom for the worst case. On four of the five images it ended up about 5 dB behind simply halving at every stage.
- **Taking the average out first fixes that.** With the mean subtracted before the FFT and added back after it, block scaling reaches 50 dB with 11 to 14 bits instead of 16 or 17. Halving does not gain from it, because it shifts by the same amount whatever the numbers are.
- **Guard bits are worth another bit or two.** Block scaling picks its shift before a stage runs. Keeping the whole stage at twice the word length and shifting afterwards saves one or two bits on every image, for a memory twice as wide or twice the time.
- **Twiddles can be shorter than the data.** With 16-bit data that halves at every stage, 10-bit twiddles still reach 50 dB on every image, and 12 bits are as good as 24. A convolution is different: with short coefficients, longer data gains nothing.
- **The textbook noise model is close for long words.** At 24 bits it is within 0.1 dB for convolution on every image but the test chart. For the FFT it is about 2 dB too kind on every image but the zone plate, because the errors in a mirrored spectrum are not independent. For short words it is far too harsh, by 7 dB at 10 bits on Camera: most waves are then smaller than one step, and rounding them away costs little.
- **Two short passes are almost as good as one long one.** The 7 × 7 Gaussian is a column times a row, so it can run with 14 multiplications per pixel instead of 49. The extra rounding costs 1.2 to 1.7 dB on average over all word lengths on four images, and gains 1.1 dB on the test chart. A 5 × 5 box goes from 25 to 10, for 2.2 to 2.6 dB on the same four.
- **Edges move before the gradient looks wrong.** Canny makes yes-or-no decisions. On the camera image at 10 bits the gradient is at 66 dB, yet 202 of 3318 edge pixels differ.
- **Leaving out the square root costs more edges than short words do.** With |x| + |y|, 967 edge pixels change on Camera at 10 bits instead of 202, and more bits do not bring them back. The larger part plus 3/8 of the smaller one changes 385 at 10 bits and 272 at 24.

![The Precision tool: PSNR against word length for every measurement](docs/images/precision.png)

## Run it

You need Node 22.18 or later.

```bash
npm ci
npm run dev
```

Your own images stay in the browser. They are cropped to a square, scaled to 256 × 256 and made grey.

## What you can do

- **Convolution:** pick or edit a kernel, and see the pixels, the integer coefficients, the exact sum and the accumulator width it needs. Split a kernel into a row and a column where that is possible.
- **Edges:** see where the two versions disagree, and why each pixel was kept or dropped. Try the gradient without its square root.
- **Fourier:** filter by frequency, choose how the FFT makes room and what to subtract first, and see how many bits each FFT stage shifts out.
- **Precision:** sweep every word length for your own kernel, filter and image, and see on a map whether the data or the coefficients set the limit.

The Convolution and Fourier tools also export their integers and a test vector, as a C header or as files for `$readmemh`. [`scripts/check_export.c`](scripts/check_export.c) shows how to use the header:

```bash
cc -DCONV -include conv.h scripts/check_export.c -o check && ./check   # 0 of 1024 differ
```

Drag the row of bits to change the word length. Click an image, or use the arrow keys, to inspect a pixel. The link in the address bar keeps your settings.

![The Convolution tool, with the pixels under the kernel and the integer coefficients](docs/images/convolution.png)

<img src="docs/images/phone.png" width="300" alt="The Fourier tool on a phone">

## How it was checked

The reference values come from code that shares nothing with the engine:

| Part | Checked against | Agreement |
|---|---|---|
| Convolution, 4 border modes, also as two 1-D passes | SciPy | within 1e-10 |
| 2-D FFT | NumPy | within 1e-9 |
| Exported header, convolution and FFT | a C program that shares no code with the app | every bit |
| Rounding-noise model | simulated random errors in NumPy | within 5% |
| Canny on three photographs, with the square root and with \|x\| + \|y\| | OpenCV | every pixel |
| Fixed-point convolution, FFT, and the whole edge and Fourier paths, 3 rounding modes | a second version on Python's exact integers | every bit |

Convolution is also compared with multiplication in the Fourier domain. The app does its arithmetic in a worker, so a slider step never waits for it. Browser tests cover both a desktop and a phone, with an accessibility check on each tool in both themes.

```bash
npm run check                # unit tests, type check, build
npm run e2e -- --trace off   # browser tests; run `npx playwright install chromium` once
```

## Fixed-point model

One word length is used for stored results. Coefficients, twiddle factors and filter gains follow it, or have a length of their own. Products add up exactly in a wide accumulator and are rounded once. The binary point of a convolution is set by the kernel's worst-case gain, as it would be in hardware. The FFT shares one exponent across the frame. [`docs/PLAN.md`](docs/PLAN.md) has the reasons and the backlog.

## Licence

MIT for the code. The camera (Lav Varshney) and brick (CC0Textures) photographs are CC0. The coins photograph is from the Brooklyn Museum and has no known copyright restrictions. All three come with scikit-image. The Archivo typeface is under the SIL Open Font License.
