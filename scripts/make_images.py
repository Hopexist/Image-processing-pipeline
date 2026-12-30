"""Rebuild public/images/*.gray: 256 x 256, one byte per pixel, no header.

Sources are the CC0 / public-domain photographs shipped with scikit-image:
  camera  CC0, by the photographer Lav Varshney
  coins   Brooklyn Museum Collection, no known copyright restrictions
  brick   CC0Textures
"""
from pathlib import Path

import cv2
from skimage import data

OUT = Path(__file__).parent.parent / "public" / "images"
OUT.mkdir(parents=True, exist_ok=True)
for name in ("camera", "coins", "brick"):
    img = getattr(data, name)()
    side = min(img.shape)
    top, left = (img.shape[0] - side) // 2, (img.shape[1] - side) // 2
    img = cv2.resize(img[top:top + side, left:left + side], (256, 256), interpolation=cv2.INTER_AREA)
    (OUT / f"{name}.gray").write_bytes(img.tobytes())
