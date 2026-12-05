"""Build the foreground overlay: the parts of the office art that are drawn ABOVE characters.

For every object in the map's Foreground layer, the pixels inside its rectangle
that look like foliage (green hue) are copied from the background into a
transparent image of the same size; everything else stays transparent. The game
then draws each rectangle of this overlay at the object's sortY depth, so a
character standing behind a plant is hidden by the leaves only - not by the
floor, glass or desks around them.

    python tools/make_foreground.py

Reads  public/maps/office.tmj (Foreground layer + its "image" property)
       public/assets/backgrounds/office.png
Writes the image named by the Foreground layer (office_foreground.png)
Needs  pillow, numpy (opencv-python for a small clean-up step)
"""
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
MAP = ROOT / "public" / "maps" / "office.tmj"


def foliage_mask(rgb):
    """True where the pixel is a plant leaf: clearly green, not too dark."""
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)  # H in 0..179
    h, s, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
    mask = (h >= 25) & (h <= 90) & (s >= 70) & (v >= 45)
    mask = mask.astype(np.uint8)
    # fill the dark gaps between leaves, drop isolated specks
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    return mask.astype(bool)


def main():
    tmj = json.loads(MAP.read_text(encoding="utf-8"))
    layer = next(l for l in tmj["layers"] if l["name"] == "Foreground")
    props = {p["name"]: p["value"] for p in layer.get("properties", [])}
    out = (MAP.parent / props["image"]).resolve()
    bg_layer = next(l for l in tmj["layers"] if l["name"] == "Background")
    background = np.array(Image.open((MAP.parent / bg_layer["image"]).resolve()).convert("RGB"))

    overlay = np.zeros((*background.shape[:2], 4), np.uint8)
    for o in layer["objects"]:
        x, y = int(o["x"]), int(o["y"])
        w, h = int(o["width"]), int(o["height"])
        crop = background[y:y + h, x:x + w]
        mask = foliage_mask(crop)
        overlay[y:y + h, x:x + w, :3][mask] = crop[mask]
        overlay[y:y + h, x:x + w, 3][mask] = 255

    Image.fromarray(overlay, "RGBA").save(out, optimize=True)
    print(f"{len(layer['objects'])} foreground objects -> {out.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
