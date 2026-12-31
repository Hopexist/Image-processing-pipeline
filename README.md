# Image processing pipeline

How many bits does image processing need? This project runs convolution, Canny edge detection and a 2-D FFT twice: once in floating point, and once in the fixed point that hardware uses, with any word length from 6 to 24 bits. A web app shows the two side by side and lets you follow one pixel down to its bits. All of the image arithmetic is written from scratch.

**[Open the app](https://hopexist.github.io/Image-processing-pipeline/)**. Start the demo for a guided walk in six steps, or use your own image and get a report on it. Everything runs in the browser, and your images never leave it.

![The Fourier tool at 10 bits. The left half of the image is rebuilt in floating point and looks clean. The right half, in fixed point, is full of noise.](docs/images/fourier-dark.png)

*Floating point on the left of the divider, 10-bit fixed point on the right. At this length a blur looks perfect, and an FFT does not.*

## What it found

The shortest word that reaches 50 dB PSNR against floating point, as every longer word also does. That is a typical error of 0.8 grey levels.

| Image | Convolution | Edge gradient | FFT | FFT, improved |
|---|---|---|---|---|
| Camera | 9 bits | 8 bits | 16 bits | 13 bits |
| Coins | 8 bits | 8 bits | 16 bits | 13 bits |
| Brick | 8 bits | 7 bits | 16 bits | 11 bits |
| Test chart | 10 bits | 7 bits | 16 bits | 12 bits |
| Zone plate | 9 bits | 7 bits | 16 bits | 10 bits |

- **An FFT needs about twice the bits of a blur.** Its values can double at each of 16 stages, so a fixed word gives up low bits to make room. The plain version halves at every stage.
- **Two changes win back 3 to 6 of those bits.** Subtract the average brightness first, and pick each stage's shift after computing it at full length. The second needs a memory twice as wide, or twice the time.
- **The usual remedy did not help.** Block scaling shifts only when it must, but has to keep room for the worst case. On four of the five images it ended about 5 dB behind simply halving.
- **Edges move before the gradient looks wrong.** Canny makes yes-or-no decisions. On Camera at 10 bits the gradient is at 66 dB, yet 202 of 3318 edge pixels differ.
- **Skipping the square root costs more edges than short words do.** With \|x\| + \|y\| in its place, 967 edge pixels change instead of 202, and more bits do not bring them back.

These use a Gaussian blur with σ = 1, Sobel after a σ = 1.4 blur, and a 256 × 256 FFT there and back with a Gaussian low-pass filter at 0.12 cycles per pixel. Every measurement is in [`results/`](results). The [plan](docs/PLAN.md#findings) has more findings, on short coefficients, two-pass kernels and the textbook noise model.

![The Precision tool: PSNR against word length for every measurement](docs/images/precision.png)

## Try your own image

Choose a file at the top of the page, or drop or paste a picture anywhere on it. The report then runs all three operations on it, measures the shortest word each of them needs, and describes the picture: its average brightness, its contrast, how much fine detail it has and how many edges. You can save the three results as PNG files.

![The Report tool, with a photograph of coins blurred, reduced to its edges and rebuilt from its waves, and the bits each operation needs](docs/images/report.png)

Pictures are cropped to a square, scaled to 256 × 256 and made grey.

## The tools

**Convolution.** Pick or edit a kernel, and see the pixels, the integer coefficients, the exact sum and the accumulator width it needs. Split a kernel into a row and a column where that is possible.

![The Convolution tool, with the pixels under the kernel and the integer coefficients](docs/images/convolution.png)

**Edges.** See where the two versions disagree, and why each pixel was kept or dropped. Try the gradient without its square root.

![The Edges tool, with a map of the edge pixels that only one version found](docs/images/edges.png)

**Fourier.** Filter by frequency, choose how the FFT makes room, and see how many bits each stage shifts out.

**Precision.** Sweep every word length for your own kernel, filter and image. A map shows whether the data or the coefficients set the limit.

Drag the row of bits to change the word length. Click an image, or use the arrow keys, to inspect a pixel. The link in the address bar keeps your settings. Everything also works on a phone.

## Run it yourself

You need Node 22.18 or later.

```bash
git clone https://github.com/Hopexist/Image-processing-pipeline.git
cd Image-processing-pipeline
npm ci
npm run dev
```

| Command | What it does |
|---|---|
| `npm run check` | Unit tests, type check and build |
| `npm run e2e -- --trace off` | Browser tests, on a desktop and a phone size. Run `npx playwright install chromium` once first |
| `npm run results` | Measures everything in `results/` again |

## Take it to hardware

The Convolution and Fourier tools export their integers and a test vector, as a C header or as files for `$readmemh`. [`scripts/check_export.c`](scripts/check_export.c) shows how to use the header:

```bash
cc -DCONV -include conv.h scripts/check_export.c -o check && ./check   # 0 of 1024 differ
```

The model follows what hardware does:

- Products add up exactly in a wide accumulator, and are rounded once.
- The binary point of a convolution comes from the kernel's worst case, never from the image.
- The FFT shares one exponent across the frame.
- Coefficients, twiddle factors and filter gains follow the word length, or have their own.

## How it was checked

The reference values come from code that shares nothing with the engine:

| Part | Checked against | Agreement |
|---|---|---|
| Fixed-point convolution, FFT, and the whole edge and Fourier paths | a second version on Python's exact integers | every bit |
| Exported header, convolution and FFT | a C program | every bit |
| Canny on three photographs | OpenCV | every pixel |
| Convolution, 4 border modes, also as two passes | SciPy | within 1e-10 |
| 2-D FFT | NumPy | within 1e-9 |
| Rounding-noise model | simulated random errors in NumPy | within 5% |

Browser tests cover each tool on a desktop and a phone, with an accessibility check in both themes and a check at 200% text size.

## Find your way around

| Folder | Contents |
|---|---|
| `src/engine/` | The arithmetic, in floating and fixed point, with no browser code |
| `src/views/`, `src/ui/` | One file per tool, and the parts they share |
| `scripts/` | The Python references, the measurements and the C example |
| `tests/` | Unit and browser tests |
| `docs/PLAN.md` | Design decisions, with their reasons, and all findings |

## Licence

MIT for the code. The camera (Lav Varshney) and brick (CC0Textures) photographs are CC0. The coins photograph is from the Brooklyn Museum and has no known copyright restrictions. All three come with scikit-image. The Archivo typeface is under the SIL Open Font License.
