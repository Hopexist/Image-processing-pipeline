# Progress

Run started 2026-12-31 00:50 UTC on `claude/optimistic-edison-wa20k2`. It stops by 08:50 UTC.

## State at the start

`npm run check` was green, and so were the browser tests: 27 passed, 1 skipped (the Tab-key test, which does not apply to a phone). `python scripts/make_reference.py` and `npm run results` reproduced the committed files byte for byte.

## Done

1. **Subtract before the FFT** (nothing, 128 or the mean). 270 whole-path cases match Python's exact integers bit for bit. Block scaling with the mean removed needs 11 to 14 bits for 50 dB instead of 16 or 17. The review found that 128 clipped with high-pass filters; the inverse now reserves a bit when the filter can overshoot.

2. **Block scaling with guard bits.** 90 more whole-path cases match, with the shift found by brute force in Python. For 50 dB it saves 1 or 2 bits over block scaling. With the mean removed too, the FFT needs 10 to 13 bits, against 16 with plain halving. Also fixed: a band filter that starts at zero was shown too bright.

3. **Separate word lengths.** Coefficients, twiddles and gains can have their own length, and a 10 × 10 map in the Precision tool shows which word sets the limit. 36 mixed-length cases match Python bit for bit. With 16-bit data, 10-bit twiddles still reach 50 dB. The review found that overshooting filters clipped in every mode but one, before this run too; headroom now follows from the filter's worst case, and no number in `results/` moved.

4. **Predicted noise.** The textbook model can be drawn beside each line. It agrees within 5% with random errors simulated in NumPy (13 cases); that check caught a wrong coefficient step in my first version. At 24 bits it is about 2 dB too kind to the FFT, and at 10 bits about 7 dB too harsh. Both reasons are measured and explained in the app.

## Now: 5. Separable convolution

Done means: a kernel that is a column times a row can run as two 1-D passes with a rounded intermediate, in the engine, the Convolution tool, the results and the README, with the multiplications saved and the error added.

Check: both passes match Python's exact integers bit for bit, and the float result matches SciPy's `convolve1d` twice.

## Next

The rest of the backlog in `docs/PLAN.md`, in order.

## Decisions

- **New reference cases go at the end of `reference.json`, with their own random generator.** After each regeneration I check that every older entry is unchanged, so no existing expectation can move.
