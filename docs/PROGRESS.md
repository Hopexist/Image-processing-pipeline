# Progress

Run started 2026-12-31 00:50 UTC on `claude/optimistic-edison-wa20k2`. It stops by 08:50 UTC.

## State at the start

`npm run check` was green, and so were the browser tests: 27 passed, 1 skipped (the Tab-key test, which does not apply to a phone). `python scripts/make_reference.py` and `npm run results` reproduced the committed files byte for byte.

## Done

1. **Subtract before the FFT** (nothing, 128 or the mean). 270 whole-path cases match Python's exact integers bit for bit. Block scaling with the mean removed needs 11 to 14 bits for 50 dB instead of 16 or 17. The review found that 128 clipped with high-pass filters; the inverse now reserves a bit when the filter can overshoot.

2. **Block scaling with guard bits.** 90 more whole-path cases match, with the shift found by brute force in Python. For 50 dB it saves 1 or 2 bits over block scaling. With the mean removed too, the FFT needs 10 to 13 bits, against 16 with plain halving. Also fixed: a band filter that starts at zero was shown too bright.

## Now: 3. Separate word lengths

Done means: coefficients and twiddles can have their own word length, or follow the data as before. The Precision tool has a small map of data bits against coefficient bits, and says which one limits. Tool, link, results and README follow.

Check: mixed lengths match Python's exact integers bit for bit, for convolution and for the whole Fourier path.

## Next

The rest of the backlog in `docs/PLAN.md`, in order.

## Decisions

- **New reference cases go at the end of `reference.json`, with their own random generator.** After each regeneration I check that every older entry is unchanged, so no existing expectation can move.
