"""Reference values for the unit tests, from code that shares nothing with src/engine.

  convolution   scipy.ndimage.convolve
  FFT           numpy.fft
  Canny         cv2.Canny on given integer gradients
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

path = ROOT / "tests/unit/reference.json"
path.write_text(json.dumps(ref, separators=(",", ":")))
print(path, path.stat().st_size)
