/*
 * Runs an exported header and compares the result with its expected output, bit for bit. Shares no code with the app.
 *   cc -DCONV -include conv.h scripts/check_export.c -o check && ./check
 *   cc -DFFT  -include fft.h  scripts/check_export.c -o check && ./check
 */
#include <stdint.h>
#include <stdio.h>

static int64_t shift_round(int64_t v, int s, int how) {
  if (s <= 0) return v * ((int64_t)1 << -s);
  int64_t down = v >> s, rest = v - down * ((int64_t)1 << s), half = (int64_t)1 << (s - 1);
  if (how == 0 || rest < half) return down;
  if (rest > half || how == 1) return down + 1;
  return down + (down & 1);
}

static int64_t clip(int64_t v, int bits) {
  int64_t top = (int64_t)1 << (bits - 1);
  return v >= top ? top - 1 : v < -top ? -top : v;
}

#ifdef CONV
#define SIDE CONV_SIZE
static int64_t in[SIDE * SIDE], out[SIDE * SIDE];

static int outside(int i) { /* index inside the image, or -1 for zero */
  if (i >= 0 && i < SIDE) return i;
  if (CONV_BORDER == 1) return i < 0 ? 0 : SIDE - 1;
  if (CONV_BORDER == 2) return i < 0 ? -i : 2 * (SIDE - 1) - i;
  return CONV_BORDER == 3 ? (i + SIDE) % SIDE : -1;
}

int main(void) {
  const int64_t limit = (int64_t)1 << (CONV_ACC_BITS - 1);
  int bad = 0, at = 0;
  for (int i = 0; i < SIDE * SIDE; i++) in[i] = conv_in[i];
  for (int p = 0; p < CONV_PASSES; p++) {
    int w = conv_pass_w[p], h = conv_pass_h[p];
    for (int y = 0; y < SIDE; y++) for (int x = 0; x < SIDE; x++) {
      int64_t sum = 0;
      for (int j = 0; j < h; j++) for (int i = 0; i < w; i++) {
        int sx = outside(x + i - w / 2), sy = outside(y + j - h / 2);
        if (sx >= 0 && sy >= 0) sum += conv_coef[at + j * w + i] * in[sy * SIDE + sx];
      }
      if (sum >= limit || sum < -limit) bad++;
      out[y * SIDE + x] = clip(shift_round(sum, conv_pass_shift[p], CONV_ROUND), CONV_BITS);
    }
    at += w * h;
    for (int i = 0; i < SIDE * SIDE; i++) in[i] = out[i];
  }
  for (int i = 0; i < SIDE * SIDE; i++) bad += out[i] != conv_out[i];
  printf("%d of %d differ\n", bad, SIDE * SIDE);
  return bad != 0;
}
#endif

#ifdef FFT
int main(void) {
  static int64_t re[FFT_N], im[FFT_N];
  int bad = 0, stage = 0;
  for (int i = 0; i < FFT_N; i++) {
    int r = 0;
    for (int bit = 1; bit < FFT_N; bit *= 2) r = 2 * r + ((i & bit) != 0);
    re[r] = fft_in_re[i];
  }
  for (int len = 2; len <= FFT_N; len *= 2, stage++)
    for (int start = 0; start < FFT_N; start += len)
      for (int k = 0; k < len / 2; k++) {
        int a = start + k, b = a + len / 2, t = k * (FFT_N / len), s = FFT_TW_FRAC + fft_shift[stage];
        int64_t c = fft_tw_re[t], d = fft_tw_im[t], one = (int64_t)1 << FFT_TW_FRAC;
        int64_t xr = re[b] * c - im[b] * d, xi = re[b] * d + im[b] * c, ar = re[a] * one, ai = im[a] * one;
        re[a] = clip(shift_round(ar + xr, s, FFT_ROUND), FFT_BITS);
        im[a] = clip(shift_round(ai + xi, s, FFT_ROUND), FFT_BITS);
        re[b] = clip(shift_round(ar - xr, s, FFT_ROUND), FFT_BITS);
        im[b] = clip(shift_round(ai - xi, s, FFT_ROUND), FFT_BITS);
      }
  for (int i = 0; i < FFT_N; i++) bad += re[i] != fft_out_re[i] || im[i] != fft_out_im[i];
  printf("%d of %d differ\n", bad, FFT_N);
  return bad != 0;
}
#endif
