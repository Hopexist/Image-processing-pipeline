"""Reference values for the unit tests, from code that shares nothing with src/engine.

  convolution   scipy.ndimage.convolve
  FFT           numpy.fft
  Canny         cv2.Canny on given integer gradients, with and without the square root
  fixed point   written here again, from the documented rules, on Python's exact integers

Run: pip install -r scripts/requirements.txt && python scripts/make_reference.py
Never edit the JSON by hand, and never regenerate it to make a failing test pass.
"""
import json
import math
from fractions import Fraction
from pathlib import Path

import cv2
import numpy as np
from scipy import ndimage

ROOT = Path(__file__).parent.parent
rng = np.random.default_rng(2026)
MODES = {"zero": "constant", "replicate": "nearest", "mirror": "mirror", "wrap": "wrap"}


def rnd(value: Fraction, mode: str) -> int:
    floor = math.floor(value)
    rest = value - floor
    if mode == "truncate" or rest < Fraction(1, 2):
        return floor
    if rest > Fraction(1, 2) or mode == "nearest":
        return floor + 1
    return floor + (floor % 2)


def pow2(e: int) -> Fraction:
    return Fraction(2) ** e


def encode(v: float, frac: int) -> int:
    return rnd(Fraction(v) * pow2(frac), "nearest")


def clip(v: int, bits: int) -> int:
    return max(-(2 ** (bits - 1)), min(2 ** (bits - 1) - 1, v))


def fixed_conv(img, kernel, bits, mode, border, coef_bits=None):
    """Pixels are unsigned 8-bit integers. Returns codes and their fraction bits."""
    flat = [float(v) for v in kernel.ravel()]
    frac = 26
    limit = 2 ** ((coef_bits or bits) - 1)
    while any(not -limit <= encode(v, frac) < limit for v in flat):
        frac -= 1
    codes = [encode(v, frac) for v in flat]
    while frac > 0 and any(codes) and all(c % 2 == 0 for c in codes):
        codes = [c // 2 for c in codes]
        frac -= 1
    hi = 255 * max(sum(v for v in flat if v > 0), -sum(v for v in flat if v < 0))
    integer = max(0, math.ceil(math.log2(hi + 1e-9)))
    out_frac = min(frac, bits - 1 - integer)
    total = ndimage.convolve(img.astype(np.int64), np.array(codes, dtype=np.int64).reshape(kernel.shape), mode=MODES[border], cval=0)
    return [clip(rnd(Fraction(int(t)) / pow2(frac - out_frac), mode), bits) for t in total.ravel()], out_frac


def reverse_bits(i: int, width: int) -> int:
    return int(format(i, f"0{width}b")[::-1], 2) if width else 0


def fixed_fft2(re, im, bits, inverse, scaling, mode, room=0, coef_bits=None):
    """Radix-2 decimation in time over nested lists, rows and then columns."""
    tf = (coef_bits or bits) - 2
    top = 2 ** (bits - 1)
    shifts = []

    def lines(re, im):
        n = len(re[0])
        width = n.bit_length() - 1
        re = [[row[reverse_bits(i, width)] for i in range(n)] for row in re]
        im = [[row[reverse_bits(i, width)] for i in range(n)] for row in im]
        size = 2
        while size <= n:
            shift = 1 if (scaling == "half" and not inverse) or len(shifts) < room else 0
            if scaling == "block":
                peak = max(abs(v) for part in (re, im) for row in part for v in row)
                shift = max(-tf, math.ceil(math.log2(peak * (1 + math.sqrt(2)) / (top - 2)))) if peak else 0
            for r, i in zip(re, im):
                for start in range(0, n, size):
                    for k in range(size // 2):
                        angle = 2 * math.pi * k / size
                        c, s = {0: (1, 0), size // 4 if size > 2 else -1: (0, -1)}.get(k, (math.cos(angle), -math.sin(angle)))
                        wr, wi = encode(c, tf), encode(s, tf)
                        if inverse:
                            wi = -wi
                        a, b = start + k, start + k + size // 2
                        xr, xi = r[b] * wr - i[b] * wi, r[b] * wi + i[b] * wr
                        ar, ai = r[a] << tf, i[a] << tf
                        r[a], i[a], r[b], i[b] = ar + xr, ai + xi, ar - xr, ai - xi
            every = [v for part in (re, im) for row in part for v in row]
            if scaling == "guard" and any(every):
                # Try every shift from the smallest up, and stop at the first that clips nothing.
                shift = next(s for s in range(-tf, 99) if all(clip(q, bits) == q for q in (rnd(v / pow2(tf + s), mode) for v in every)))
            shifts.append(shift)
            re, im = ([[clip(rnd(v / pow2(tf + shift), mode), bits) for v in row] for row in part] for part in (re, im))
            size *= 2
        return re, im

    def turn(m):
        return [list(c) for c in zip(*m)]

    re, im = lines(re, im)
    re, im = lines(turn(re), turn(im))
    return turn(re), turn(im), shifts


flat = lambda a: np.asarray(a).ravel().tolist()  # noqa: E731
ref = {}

img = rng.integers(0, 256, (9, 12))
kernels = {"asymmetric5": rng.normal(size=(5, 5)), "sobelx": np.array([[1, 0, -1], [2, 0, -2], [1, 0, -1]], float), "box3": np.full((3, 3), 1 / 9)}
ref["image"] = {"w": 12, "h": 9, "data": flat(img)}
ref["conv"] = [
    {"kernel": name, "size": k.shape[0], "c": flat(k), "border": b, "out": flat(ndimage.convolve(img.astype(float), k, mode=m, cval=0))}
    for name, k in kernels.items() for b, m in MODES.items()
]
ref["fixedConv"] = []
for name, k in kernels.items():
    for bits in (6, 8, 12, 16, 24):
        for mode in ("nearest", "truncate", "even"):
            out, frac = fixed_conv(img, k, bits, mode, "mirror")
            ref["fixedConv"].append({"kernel": name, "size": k.shape[0], "c": flat(k), "bits": bits, "mode": mode, "frac": frac, "out": out})

field = rng.integers(0, 256, (8, 16)).astype(float)
spec = np.fft.fft2(field)
ref["fft"] = {"w": 16, "h": 8, "data": flat(field), "re": flat(spec.real), "im": flat(spec.imag)}
ref["fixedFft"] = []
for bits in (8, 12, 16, 24):
    for mode in ("nearest", "truncate", "even"):
        for scaling in ("half", "block", "none"):
            words = [[min(2 ** (bits - 1) - 1, rnd(Fraction(int(v)) * pow2(bits - 9), mode)) for v in row] for row in field]
            re, im, s1 = fixed_fft2(words, [[0] * 16 for _ in range(8)], bits, False, scaling, mode)
            bre, bim, s2 = fixed_fft2(re, im, bits, True, scaling, mode)
            ref["fixedFft"].append({"bits": bits, "mode": mode, "scaling": scaling, "re": flat(re), "im": flat(im), "shifts": s1, "backRe": flat(bre), "backIm": flat(bim), "backShifts": s2})

ref["canny"] = []
for name in ("camera", "coins", "brick"):
    photo = np.frombuffer((ROOT / "public/images" / f"{name}.gray").read_bytes(), np.uint8).reshape(256, 256)
    gx = cv2.Sobel(photo, cv2.CV_16S, 1, 0, ksize=3, borderType=cv2.BORDER_REFLECT_101)
    gy = cv2.Sobel(photo, cv2.CV_16S, 0, 1, ksize=3, borderType=cv2.BORDER_REFLECT_101)
    edges = cv2.Canny(gx, gy, 60, 150, L2gradient=True).ravel() > 0
    runs = np.flatnonzero(np.diff(np.concatenate([[False], edges, [False]]).astype(int)))
    ref["canny"].append({"image": name, "low": 60, "high": 150, "count": int(edges.sum()), "runs": runs.tolist()})


# Everything below was added later. It has its own generator, so that the cases above keep their values.
rng = np.random.default_rng(2027)


def gauss_gain(w, h, cutoff, high):
    fy, fx = np.meshgrid(np.fft.fftfreq(h), np.fft.fftfreq(w), indexing="ij")
    low = np.exp(-np.log(2) / 2 * (fx**2 + fy**2) / cutoff**2)
    return 1 - low if high else low


def sharp_gain(w, h, cutoff):
    fy, fx = np.meshgrid(np.fft.fftfreq(h), np.fft.fftfreq(w), indexing="ij")
    return (np.hypot(fx, fy) <= cutoff).astype(float)


def fixed_fourier(field, bits, scaling, mode, centre, gain, coef_bits=None):
    """Subtract a constant, transform, filter, transform back, add the constant again."""
    h, w = field.shape
    pixels = [int(v) for v in field.ravel()]
    minus = {"none": 0, "mid": 128, "mean": rnd(Fraction(sum(pixels), len(pixels)), "nearest")}[centre]
    exp = 7 if centre == "mid" else 8
    top = 2 ** (bits - 1)
    words = [[min(top - 1, rnd((int(v) - minus) * pow2(bits - 1 - exp), mode)) for v in row] for row in field]
    re, im, s1 = fixed_fft2(words, [[0] * w for _ in range(h)], bits, False, scaling, mode, coef_bits=coef_bits)
    gf = (coef_bits or bits) - 2
    g = [[encode(float(v), gf) for v in row] for row in gain]
    re, im = ([[rnd(Fraction(v * k) / pow2(gf), mode) for v, k in zip(a, b)] for a, b in zip(part, g)] for part in (re, im))
    # Room for the worst image this filter could meet, to within one grey level.
    impulse = np.fft.ifft2(gain).real
    positive, negative = impulse[impulse > 0].sum(), -impulse[impulse < 0].sum()
    plain = 255 * max(positive, negative)
    largest = 128 * (positive + negative) if centre == "mid" else plain
    room = 0
    while largest > 2 ** (exp + room) + 1 and scaling not in ("block", "guard"):
        room += 1
    full = 8
    while plain > 2**full + 1:
        full += 1
    re, im, s2 = fixed_fft2(re, im, bits, True, scaling, mode, room, coef_bits)
    exp += sum(s1) + sum(s2) - int(math.log2(w * h))
    add = minus * round(float(gain[0, 0]))
    if add:
        wide = max(full, exp)
        re = [[clip(rnd(v * pow2(exp - wide) + add * pow2(bits - 1 - wide), mode), bits) for v in row] for row in re]
        exp = wide
    return {"out": flat(re), "exp": exp}


bright = np.clip(rng.normal(170, 40, (8, 16)).round(), 0, 255)
ref["fourier"] = {"w": 16, "h": 8, "data": flat(bright), "filter": {"low": ["gauss", 0.1], "high": ["gauss", 0.2], "sharp": ["ideal", 0.26]}, "cases": []}
for bits in (6, 8, 9, 13, 24):
    for mode in ("nearest", "truncate", "even"):
        for scaling in ("half", "block", "guard", "none"):
            for centre in ("none", "mid", "mean"):
                for kind in ("low", "high", "sharp"):
                    cutoff = ref["fourier"]["filter"][kind][1]
                    gain = sharp_gain(16, 8, cutoff) if kind == "sharp" else gauss_gain(16, 8, cutoff, kind == "high")
                    got = fixed_fourier(bright, bits, scaling, mode, centre, gain)
                    ref["fourier"]["cases"].append({"bits": bits, "mode": mode, "scaling": scaling, "centre": centre, "kind": kind, **got})

# Coefficients and data with different word lengths.
ref["mixedConv"] = []
ref["mixedFourier"] = []
for bits, coef_bits in ((6, 24), (8, 12), (12, 6), (16, 9), (24, 7), (24, 23)):
    for name, k in kernels.items():
        out, frac = fixed_conv(img, k, bits, "nearest", "mirror", coef_bits)
        ref["mixedConv"].append({"kernel": name, "size": k.shape[0], "c": flat(k), "bits": bits, "coef": coef_bits, "frac": frac, "out": out})
    for scaling in ("half", "block", "guard"):
        got = fixed_fourier(bright, bits, scaling, "nearest", "mean", gauss_gain(16, 8, 0.1, False), coef_bits)
        ref["mixedFourier"].append({"bits": bits, "coef": coef_bits, "mode": "nearest", "scaling": scaling, "centre": "mean", "kind": "low", **got})

# The noise model, checked by simulation: exact arithmetic, plus a fresh random error wherever hardware would round
# or a constant is inexact. No formula for the size of the noise appears here.
rng = np.random.default_rng(2028)


def simulate_fourier(field, bits, coef_bits, gain, trials):
    """Halving at every forward stage, with a filter that needs no extra room. Returns the mean square error of the real part."""
    h, w = field.shape
    step = 2.0 ** (8 - (bits - 1))
    delta = 2.0 ** -(coef_bits - 2)
    jitter = lambda size, shape: size * (rng.random(shape) - 0.5)  # noqa: E731
    noise = lambda size, shape: jitter(size, shape) + 1j * jitter(size, shape)  # noqa: E731

    def lines(x, step, inverse):
        n = x.shape[-1]
        x = x[..., [reverse_bits(i, n.bit_length() - 1) for i in range(n)]]
        size = 2
        while size <= n:
            half = size // 2
            k = np.arange(half)
            turn = np.exp((2j if inverse else -2j) * np.pi * k / size)
            exact = (k == 0) | (4 * k == size)
            blocks = x.reshape(*x.shape[:-1], n // size, size)
            a, b = blocks[..., :half], blocks[..., half:]
            b = b * (turn + np.where(exact, 0, noise(delta, b.shape)))
            step *= 1 if inverse else 2
            rounded = ~exact | (not inverse)
            x = np.concatenate([a + b + rounded * noise(step, a.shape), a - b + rounded * noise(step, a.shape)], axis=-1).reshape(x.shape)
            size *= 2
        return x, step

    x = np.broadcast_to(field.astype(complex), (trials, h, w))
    for _ in range(2):  # rows, then columns
        x, step = lines(x, step, False)
        x = x.swapaxes(1, 2)
    inexact = (gain != 0) & (gain != 1)
    x = x * (gain + inexact * jitter(delta, x.shape)) + inexact * noise(step, x.shape)
    for _ in range(2):
        x, step = lines(x, step, True)
        x = x.swapaxes(1, 2)
    exact = np.fft.ifft2(np.fft.fft2(field) * gain).real
    return float(np.mean((x.real / (w * h) - exact) ** 2))


def simulate_conv(field, kernel, coef_step, out_step, trials):
    # Convolution is linear in the kernel, so one plane per coefficient is enough for any number of trials.
    units = np.eye(kernel.size).reshape(kernel.size, *kernel.shape)
    planes = np.array([ndimage.convolve(field, u, mode="mirror").ravel() for u in units])
    wrong = coef_step * (rng.random((trials, kernel.size)) - 0.5) @ planes
    wrong += out_step * (rng.random(wrong.shape) - 0.5)
    return float(np.mean(wrong**2))


tall = np.clip(rng.normal(120, 60, (32, 16)).round(), 0, 255)
ref["noise"] = {"w": 16, "h": 32, "data": flat(tall), "cutoff": 0.1, "fourier": [], "conv": []}
for bits, coef_bits in ((16, 16), (16, 8), (12, 20), (20, 10)):
    got = simulate_fourier(tall, bits, coef_bits, gauss_gain(16, 32, 0.1, False), 1000)
    ref["noise"]["fourier"].append({"bits": bits, "coef": coef_bits, "mse": got})
for name, k in kernels.items():
    for bits, coef_bits in ((12, 24), (20, 8), (14, 12)):
        # Same formats as the fixed-point version above. Coefficients that are exact get no error.
        limit, frac = 2 ** (coef_bits - 1), 26
        while any(not -limit <= encode(float(v), frac) < limit for v in k.ravel()):
            frac -= 1
        exact = all(float(v).is_integer() for v in k.ravel())
        _, out_frac = fixed_conv(tall.astype(int), k, bits, "nearest", "mirror", coef_bits)
        got = simulate_conv(tall, k, 0.0 if exact else 2.0**-frac, 2.0**-out_frac if frac > out_frac and not exact else 0.0, 20000)
        ref["noise"]["conv"].append({"kernel": name, "size": k.shape[0], "c": flat(k), "bits": bits, "coef": coef_bits, "mse": got})

# A kernel split into a row and a column, with a rounded result in between.
rng = np.random.default_rng(2029)


def split(kernel):
    """Row through the first largest entry, then the column that is left, scaled so that its sizes add up to 1."""
    y, x = np.unravel_index(np.abs(kernel).argmax(), kernel.shape)
    col = kernel[:, x] / kernel[y, x]
    total = sum(abs(v) for v in col.tolist())
    return [v * total for v in kernel[y].tolist()], [v / total for v in col.tolist()]


def fixed_line(codes, in_frac, lo, hi, taps, axis, bits, coef_bits, mode, border):
    """One 1-D pass over integers whose real values lie in [lo, hi]. Returns codes, fraction bits and the new bounds."""
    limit, frac = 2 ** (coef_bits - 1), 26
    while any(not -limit <= encode(v, frac) < limit for v in taps):
        frac -= 1
    c = [encode(v, frac) for v in taps]
    while frac > 0 and any(c) and all(v % 2 == 0 for v in c):
        c, frac = [v // 2 for v in c], frac - 1
    lo, hi = min(lo, 0), max(hi, 0)
    new_lo, new_hi = sum(v * (lo if v > 0 else hi) for v in taps), sum(v * (hi if v > 0 else lo) for v in taps)
    integer = max(0, math.ceil(math.log2(max(new_hi, -new_lo) + 1e-9)))
    out_frac = min(frac + in_frac, bits - 1 - integer)
    total = ndimage.convolve1d(codes, np.array(c, np.int64), axis=axis, mode=MODES[border], cval=0)
    out = [clip(rnd(Fraction(int(t)) / pow2(frac + in_frac - out_frac), mode), bits) for t in total.ravel()]
    return np.array(out, np.int64).reshape(codes.shape), out_frac, new_lo, new_hi


bell = np.exp(-(np.arange(-3, 4) ** 2) / 2)
separable = {
    "gauss7": np.outer(bell, bell) / np.outer(bell, bell).sum(),
    "sobelx": kernels["sobelx"],
    "box3": kernels["box3"],
    "random5": np.outer(rng.normal(size=5), rng.normal(size=5)),
}
ref["split"] = []
for name, k in separable.items():
    row, col = split(k)
    exact = ndimage.convolve1d(ndimage.convolve1d(img.astype(float), row, axis=1, mode="mirror"), col, axis=0, mode="mirror")
    entry = {"kernel": name, "size": k.shape[0], "c": flat(k), "row": row, "col": col, "float": flat(exact), "cases": []}
    for bits, coef_bits in ((6, 6), (8, 8), (12, 12), (16, 16), (24, 24), (16, 9)):
        for mode, border in (("nearest", "mirror"), ("truncate", "zero"), ("even", "wrap")):
            first = fixed_line(img.astype(np.int64), 0, 0, 255, row, 1, bits, coef_bits, mode, border)
            out, frac, *_ = fixed_line(first[0], *first[1:], col, 0, bits, coef_bits, mode, border)
            entry["cases"].append({"bits": bits, "coef": coef_bits, "mode": mode, "border": border, "firstFrac": first[1], "first": flat(first[0]), "frac": frac, "out": flat(out)})
    ref["split"].append(entry)


def simulate_split(field, row, col, steps, trials, truncate=False):
    """Random errors in both sets of coefficients and after both passes. `steps`: row, first result, column, second result."""
    n = len(row)
    shifted = lambda f, axis: np.array([ndimage.convolve1d(f, np.eye(n)[i], axis=axis, mode="mirror") for i in range(n)])  # noqa: E731
    jitter = lambda size, shape: size * (rng.random(shape) - 0.5)  # noqa: E731
    exact = ndimage.convolve1d(ndimage.convolve1d(field, row, axis=1, mode="mirror"), col, axis=0, mode="mirror")
    across, total = shifted(field, 1), 0.0
    for _ in range(trials):
        first = np.tensordot(row + jitter(steps[0], n), across, 1) + jitter(steps[1], field.shape) - truncate * steps[1] / 2
        second = np.tensordot(col + jitter(steps[2], n), shifted(first, 0), 1) + jitter(steps[3], field.shape) - truncate * steps[3] / 2
        total += np.mean((second - exact) ** 2)
    return float(total / trials)


def coef_step(taps, bits):
    frac = 26
    while any(not -(2 ** (bits - 1)) <= encode(v, frac) < 2 ** (bits - 1) for v in taps):
        frac -= 1
    return 2.0**-frac


ref["splitNoise"] = []
row, col = split(separable["random5"])
for bits, coef_bits, mode in ((12, 24, "nearest"), (24, 10, "nearest"), (12, 11, "nearest"), (12, 24, "truncate")):
    first = fixed_line(tall.astype(np.int64), 0, 0, 255, row, 1, bits, coef_bits, "nearest", "mirror")
    second = fixed_line(*first, col, 0, bits, coef_bits, "nearest", "mirror")
    steps = [coef_step(row, coef_bits), 2.0 ** -first[1], coef_step(col, coef_bits), 2.0 ** -second[1]]
    ref["splitNoise"].append({"bits": bits, "coef": coef_bits, "mode": mode, "mse": simulate_split(tall, np.array(row), np.array(col), steps, 6000, mode == "truncate")})

# The whole fixed edge path, with three ways to get the size of the gradient.
rng = np.random.default_rng(2030)


def fixed_plane(codes, in_frac, lo, hi, kernel, bits, coef_bits, mode, border):
    """One 2-D convolution of integers whose real values lie in [lo, hi]. Same rules as `fixed_line`."""
    taps = [float(v) for v in kernel.ravel()]
    limit, frac = 2 ** (coef_bits - 1), 26
    while any(not -limit <= encode(v, frac) < limit for v in taps):
        frac -= 1
    c = [encode(v, frac) for v in taps]
    while frac > 0 and any(c) and all(v % 2 == 0 for v in c):
        c, frac = [v // 2 for v in c], frac - 1
    lo, hi = min(lo, 0), max(hi, 0)
    new_lo, new_hi = sum(v * (lo if v > 0 else hi) for v in taps), sum(v * (hi if v > 0 else lo) for v in taps)
    integer = max(0, math.ceil(math.log2(max(new_hi, -new_lo) + 1e-9)))
    out_frac = min(frac + in_frac, bits - 1 - integer)
    total = ndimage.convolve(codes, np.array(c, np.int64).reshape(kernel.shape), mode=MODES[border], cval=0)
    out = [clip(rnd(Fraction(int(t)) / pow2(frac + in_frac - out_frac), mode), bits) for t in total.ravel()]
    return np.array(out, np.int64).reshape(codes.shape), out_frac, new_lo, new_hi


def canny_classes(gx, gy, size, low, high, tan, one):
    """0 below the low threshold, 1 not a peak, 2 weak and alone, 3 weak and joined to a strong pixel, 4 strong."""
    h, w = size.shape
    at = lambda y, x: int(size[y, x]) if 0 <= y < h and 0 <= x < w else 0  # noqa: E731
    out = np.zeros((h, w), int)
    for y in range(h):
        for x in range(w):
            here, dx, dy = at(y, x), int(gx[y, x]), int(gy[y, x])
            if here <= low:
                continue
            # The direction is nearest to an axis when the smaller part is under tan(22.5 degrees) of the larger.
            if abs(dy) * one < abs(dx) * tan:
                peak = here > at(y, x - 1) and here >= at(y, x + 1)
            elif abs(dy) * one > abs(dx) * (tan + 2 * one):
                peak = here > at(y - 1, x) and here >= at(y + 1, x)
            else:
                side = -1 if (dx < 0) != (dy < 0) else 1
                peak = here > at(y - 1, x - side) and here > at(y + 1, x + side)
            out[y, x] = 1 if not peak else 4 if here > high else 2
    groups, _ = ndimage.label(out >= 2, structure=np.ones((3, 3)))
    joined = np.isin(groups, np.unique(groups[out == 4]))
    out[(out == 2) & joined] = 3
    return out


def gradient_size(x, y, how, mode):
    x, y = abs(int(x)), abs(int(y))
    if how == "root":
        return math.isqrt(x * x + y * y)
    return x + y if how == "sum" else rnd(max(x, y) + Fraction(3, 8) * min(x, y), mode)


def bell2(sigma):
    r = max(1, math.ceil(3 * sigma))
    line = np.arange(-r, r + 1) ** 2
    g = np.exp(-(line[:, None] + line[None, :]) / (2 * sigma * sigma))
    return g / g.sum()


DERIVATIVES = {"sobel": (1, 2), "prewitt": (1, 1), "scharr": (3, 10)}
blobs = ndimage.gaussian_filter(rng.normal(size=(20, 24)), 1.5, mode="wrap")
scene = np.clip(128 + 90 * blobs / blobs.std() + rng.normal(0, 4, blobs.shape), 0, 255).round().astype(np.int64)
ref["fixedEdges"] = {"w": 24, "h": 20, "data": flat(scene), "cases": []}
for gradient, sigma, border in (("sobel", 1.4, "mirror"), ("prewitt", 0, "replicate"), ("scharr", 0.8, "zero")):
    a, b = DERIVATIVES[gradient]
    dx = np.array([[a, 0, -a], [b, 0, -b], [a, 0, -a]], float)
    norm = 4 * a + 2 * b
    for how in ("root", "sum", "mix"):
        for bits, coef_bits, mode in ((6, 6, "nearest"), (8, 8, "truncate"), (10, 10, "nearest"), (12, 7, "even"), (16, 16, "even"), (24, 24, "nearest")):
            stage = (scene, 0, 0, 255)
            if sigma:
                stage = fixed_plane(*stage, bell2(sigma), bits, coef_bits, mode, border)
            x, frac, *_ = fixed_plane(*stage, dx, bits, coef_bits, mode, border)
            y, *_ = fixed_plane(*stage, dx.T, bits, coef_bits, mode, border)
            size = np.array([min(2**bits - 1, gradient_size(p, q, how, mode)) for p, q in zip(x.ravel(), y.ravel())]).reshape(x.shape)
            low, high = 9, 20
            tf = coef_bits - 1
            found = canny_classes(x, y, size, encode(low * norm, frac), encode(high * norm, frac), encode(math.sqrt(2) - 1, tf), 2**tf)
            ref["fixedEdges"]["cases"].append({
                "gradient": gradient, "sigma": sigma, "border": border, "size": how, "bits": bits, "coef": coef_bits, "mode": mode, "low": low, "high": high,
                "frac": frac, "x": flat(x), "y": flat(y), "code": flat(size), "verdict": "".join(str(v) for v in found.ravel()),
            })

ref["cannySum"] = []
for name in ("camera", "coins", "brick"):
    photo = np.frombuffer((ROOT / "public/images" / f"{name}.gray").read_bytes(), np.uint8).reshape(256, 256)
    gx = cv2.Sobel(photo, cv2.CV_16S, 1, 0, ksize=3, borderType=cv2.BORDER_REFLECT_101)
    gy = cv2.Sobel(photo, cv2.CV_16S, 0, 1, ksize=3, borderType=cv2.BORDER_REFLECT_101)
    edges = cv2.Canny(gx, gy, 60, 150, L2gradient=False).ravel() > 0
    runs = np.flatnonzero(np.diff(np.concatenate([[False], edges, [False]]).astype(int)))
    ref["cannySum"].append({"image": name, "low": 60, "high": 150, "count": int(edges.sum()), "runs": runs.tolist()})

# What the report says about a picture. Fine detail is the share of the variance above one wave in 8 pixels.
ref["facts"] = []
for name in ("camera", "coins", "brick"):
    photo = np.frombuffer((ROOT / "public/images" / f"{name}.gray").read_bytes(), np.uint8).reshape(256, 256).astype(float)
    f = np.fft.fftfreq(256)
    power = np.abs(np.fft.fft2(photo - photo.mean())) ** 2
    fine = power[np.hypot(f[:, None], f[None, :]) > 0.125].sum() / power.sum()
    ref["facts"].append({"image": name, "mean": photo.mean(), "deviation": photo.std(), "min": photo.min(), "max": photo.max(), "fine": fine})

path = ROOT / "tests/unit/reference.json"
path.write_text(json.dumps(ref, separators=(",", ":")))
print(path, path.stat().st_size)
