"""Cut a character sprite sheet into transparent frames and animations.

Usage:  python extract_sprites.py [goku|bulma|elliot|laboon]   (default goku; reads reference/<name>_sprite.png)
Output: public/assets/characters/<name>/ (atlas) and sprites/<name>/ (frames, gifs, preview)
          frames/<animation>/<n>.png   transparent frames, all the same size
          gif/<animation>.gif          previews
          goku_atlas.png / .json / .js one row per animation, for the office app
          preview.html                 open in a browser to watch every loop

Needs: pillow, numpy, opencv-python
"""
import base64
import json
import shutil
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent
NAME = sys.argv[1] if len(sys.argv) > 1 else "goku"
SHEET = ROOT / "reference" / f"{NAME}_sprite.png"
OUT = ROOT / "public" / "assets" / "characters" / NAME   # what the game loads
WORK = ROOT / "sprites" / NAME                               # frames, gifs, preview (dev only)

SHEET_SIZE = (1536, 1024)
FRAME_W, FRAME_H = 128, 128
BASELINE = 122          # canvas row where the feet stand

# x centre of each of the 8 columns (the frame numbers printed on the sheet)
COLUMNS = [590, 707, 825, 943, 1060, 1177, 1297, 1414]
HALF_CELL = 58

# name: (top, bottom) of the sprite area, excluding panel borders and numbers; fps
ROWS = {
    "walk_down":  ((15, 113), 10),
    "walk_right": ((138, 233), 10),
    "walk_up":    ((257, 352), 10),
    "idle_up":    ((376, 467), 5),
    "idle_down":  ((489, 578), 5),
    "idle_right": ((598, 687), 5),
    "thinking":   ((713, 810), 5),
    "charging":   ((838, 953), 10),
}
MIRRORED = {"walk_left": "walk_right", "idle_left": "idle_right"}
# The sheet draws some poses smaller; enlarge them so the character keeps one
# height when switching animation (walk rows are the reference).
SCALE = {"idle_up": 1.03, "idle_down": 1.07, "idle_right": 1.03, "thinking": 1.04}
GLOW_ROWS = {"charging"}   # keep a soft, semi-transparent edge around the aura
TEAL_IS_BACKGROUND = True   # drop panel-coloured pixels; off for teal-haired characters
FEET_FROM_FRAME_1 = set()   # rows whose effects reach below or beside the feet
BOXED = False               # sheet with grid lines and black-outlined figures (see cut_out_boxed)
WHALE = False                # Laboon: spout and thoughts are not joined to the body (see whale_row)
EFFECTS = {}                # boxed sheets: see-through pieces beside the body, as row: (left edge per frame, bottom)

if NAME == "bulma":
    COLUMNS = [585, 706, 826, 945, 1061, 1181, 1302, 1425]
    ROWS = {
        "walk_down":  ((14, 109), 10),
        "walk_right": ((139, 233), 10),
        "walk_up":    ((259, 350), 10),
        "idle_up":    ((377, 463), 5),
        "idle_down":  ((490, 576), 5),
        "idle_right": ((600, 684), 5),
        "thinking":   ((710, 809), 4),
        "working":    ((845, 953), 6),
    }
    SCALE = {"idle_up": 1.06, "idle_down": 1.08, "idle_right": 1.09}
    GLOW_ROWS = {"working"}
    TEAL_IS_BACKGROUND = False
    FEET_FROM_FRAME_1 = {"working"}
elif NAME == "elliot":
    # Column centres lie midway between the grid lines; half a cell stops short of them.
    COLUMNS = [414, 560, 705, 851, 997, 1144, 1292, 1441]
    HALF_CELL = 69
    FRAME_W = 192           # the ghost and the terminal icons reach far to his right
    ROWS = {
        "walk_down":  ((35, 147), 10),
        "walk_right": ((154, 264), 10),
        "walk_up":    ((270, 381), 10),
        "idle_up":    ((388, 495), 5),
        "idle_down":  ((501, 604), 5),
        "idle_right": ((614, 718), 5),
        "thinking":   ((725, 850), 4),
        "working":    ((856, 990), 5),
    }
    SCALE = {"idle_down": 1.03, "thinking": 0.89, "working": 0.80}
    GLOW_ROWS = set()
    BOXED = True
    # ghost and terminal icons, measured on the sheet: they start 2-4 px right of the hood
    EFFECTS = {
        "thinking": ([484, 580, 707, 851, 998, 1143, 1292, 1442], 850),
        "working":  ([484, 630, 775, 872, 1018, 1166, 1314, 1467], 932),
    }
elif NAME == "laboon":
    SHEET_SIZE = (1535, 1024)
    COLUMNS = [414, 560, 705, 852, 997, 1143, 1292, 1440]
    HALF_CELL = 69
    FRAME_W = 192           # thought clouds, laptop and icons reach far to her right
    ROWS = {
        "walk_down":  ((33, 148), 10),
        "walk_right": ((152, 264), 10),
        "walk_up":    ((268, 382), 10),
        "idle_up":    ((386, 495), 5),
        "idle_down":  ((499, 606), 5),
        "idle_right": ((610, 720), 5),
        "thinking":   ((724, 850), 4),
        "working":    ((854, 991), 5),
    }
    SCALE = {"working": 0.86}
    GLOW_ROWS = set()
    WHALE = True
elif NAME != "goku":
    raise SystemExit(f"No sheet layout for {NAME!r}: add its COLUMNS and ROWS")


def background_for(rgb, top, bottom):
    """Background colour of every scanline, sampled in the gaps between columns."""
    gaps = [(a + b) // 2 for a, b in zip(COLUMNS, COLUMNS[1:])]
    gaps += [COLUMNS[0] - HALF_CELL, COLUMNS[-1] + HALF_CELL]
    xs = [x + d for x in gaps for d in range(-3, 4)]
    return np.median(rgb[top:bottom, xs], axis=1)[:, None, :]


def silhouette(barrier, seal=2):
    """Everything the background cannot reach from the cell edge.

    Breaks in the outline narrower than about 2*seal pixels are treated as closed.
    """
    kernel = np.ones((3, 3), np.uint8)
    open_space = np.pad(cv2.bitwise_not(cv2.dilate(barrier, kernel, iterations=seal)),
                        1, constant_values=255)
    cv2.floodFill(open_space, None, (0, 0), 128)
    outside = np.where(open_space[1:-1, 1:-1] == 128, 255, 0).astype(np.uint8)
    # grow the background back up to the real outline
    outside = cv2.dilate(outside, kernel, iterations=seal) & cv2.bitwise_not(barrier)
    return cv2.bitwise_not(outside)


def fill_pinholes(mask, max_area=40):
    """Close small see-through spots inside the figure; real gaps are larger."""
    count, labels, stats, _ = cv2.connectedComponentsWithStats(cv2.bitwise_not(mask), 4)
    small = [i for i in range(1, count) if stats[i, cv2.CC_STAT_AREA] <= max_area]
    return np.where(np.isin(labels, small), 255, mask).astype(np.uint8)


def drop_specks(mask, min_area=12):
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask, 8)
    keep = [i for i in range(1, count) if stats[i, cv2.CC_STAT_AREA] >= min_area]
    return np.where(np.isin(labels, keep), 255, 0).astype(np.uint8)


def cut_out(cell, bg, glow):
    """Return an RGBA copy of one cell with the sheet background removed."""
    dist = np.abs(cell - bg).max(axis=2)

    # The sprites have a light rim: use it as a wall and keep what it encloses,
    # so the black hair and suit (close to the background colour) survive.
    threshold = 45 if glow else 18
    barrier = dist > threshold
    if not glow:
        # The panel behind the sprites is dark teal (green well above red);
        # hair and suit are neutral, so this removes the halo without eating them.
        green_excess = cell[:, :, 1] - cell[:, :, 0]
        # dark panel fill, or the bright cyan panel border touching the hair
        teal = TEAL_IS_BACKGROUND & ((green_excess >= 7) & (cell.max(axis=2) < 90) | (green_excess >= 40))
        barrier &= ~teal
    if not TEAL_IS_BACKGROUND:
        # Only the soft grey-teal glow behind the figure, and only where it reaches
        # the outside: the outline is near black and the hair far more saturated.
        r, g, b = cell[:, :, 0], cell[:, :, 1], cell[:, :, 2]
        halo = (g - r >= 1) & (g - r <= 32) & (np.abs(b - g) <= 13) & (b >= 28) & (b <= 68)
        # the panel's bright border shines through at the top of each row
        shine = (g - r >= 1) & (g - r <= 75) & (np.abs(b - g) <= 22) & (b >= 24) & (b <= 100)
        shine[24:] = False
        halo |= shine
        barrier &= ~halo
    solid = silhouette(barrier.astype(np.uint8) * 255, seal=2 if TEAL_IS_BACKGROUND else 1)
    if not glow:
        solid[teal] = 0
        solid = cv2.morphologyEx(solid, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    solid = fill_pinholes(drop_specks(solid))

    alpha = solid.astype(np.float32) / 255
    colour = cell.copy()
    if glow:
        soft = np.clip((dist - 24) / 50, 0, 1)
        soft[soft < 0.12] = 0
        edge = (solid == 0) & (soft > 0)
        alpha[edge] = soft[edge]
        # remove the background tint from the semi-transparent pixels
        full = np.broadcast_to(bg, cell.shape)
        colour[edge] = full[edge] + (cell[edge] - full[edge]) / soft[edge][:, None]

    rgba = np.dstack([np.clip(colour, 0, 255), alpha * 255]).astype(np.uint8)
    rgba[rgba[:, :, 3] == 0] = 0
    return rgba


def cut_out_boxed(cell, effects=None):
    """Cut a black-outlined figure from a near-black boxed cell.

    Returns the RGBA cut-out and the mask of the body alone. Pieces beside the body
    (ghost, icons) lie right of and above `effects` = (x, y) in the cell; they are
    drawn soft and see-through. Without `effects` only the body is kept.
    """
    # the left edge of every cell is empty, so it gives the background per scanline
    bg = np.median(cell[:, :8], axis=1)[:, None, :]
    level = cell.max(axis=2)
    kernel = np.ones((3, 3), np.uint8)

    # The panel is about 14 bright, with a glow up to 24 near the figure. The figure is
    # brighter than that or, in the dark folds of the hoodie, more purple, and it has an
    # outline that is darker. Darkness further away is only the shadow on the floor.
    r, g, b = cell[:, :, 0], cell[:, :, 1], cell[:, :, 2]
    figure = (level > 27) | ((level > 17) & (b - g >= 4) & (r >= g))
    figure &= ~((r - b >= 4) & (level < 40))   # warm glow in front of the face
    if effects:
        # the light cast by ghost and screens is dim and blue to green
        figure &= ~(((g - r >= 5) | (b - r >= 20)) & (level < 38))
        figure[:effects[1], effects[0]:] = False
    figure = drop_specks(figure.astype(np.uint8) * 255, 6)
    outline = (level < 10) & (cv2.dilate(figure, kernel, iterations=2) > 0)
    wall = ((figure > 0) | outline).astype(np.uint8) * 255

    # headroom, so the seal does not close the gap between a tall hood and the cell's top
    solid = silhouette(np.pad(wall, ((8, 0), (0, 0))), seal=3)[8:]
    if effects:
        solid[:effects[1], effects[0]:] = 0
    # the body is the largest piece
    _, labels, stats, _ = cv2.connectedComponentsWithStats(solid, 4)
    body = np.where(labels == 1 + stats[1:, cv2.CC_STAT_AREA].argmax(), 255, 0).astype(np.uint8)
    # shave off hairs one pixel wide
    body = cv2.morphologyEx(body, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    body = fill_pinholes(body)

    alpha = body.astype(np.float32) / 255
    colour = cell.copy()
    if effects:
        soft = np.clip((np.abs(cell - bg).max(axis=2) - 14) / 60, 0, 1)
        # a see-through dark backing keeps the ghost and the windows readable anywhere
        strong = cv2.morphologyEx(((soft > 0.5) & (body == 0)).astype(np.uint8), cv2.MORPH_CLOSE,
                                  cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
        outlines, _ = cv2.findContours(strong, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        backing = np.zeros_like(strong)
        cv2.drawContours(backing, [o for o in outlines if cv2.contourArea(o) >= 80], -1, 1, cv2.FILLED)
        backing = backing > 0
        soft[backing] = np.maximum(soft[backing], 0.7)
        soft[(soft < 0.06) | (body > 0)] = 0
        edge = soft > 0
        alpha[edge] = soft[edge]
        full = np.broadcast_to(bg, cell.shape)
        colour[edge] = full[edge] + (cell[edge] - full[edge]) / soft[edge][:, None]

    rgba = np.dstack([np.clip(colour, 0, 255), alpha * 255]).astype(np.uint8)
    rgba[rgba[:, :, 3] == 0] = 0
    return rgba, body


def boxed_row(cells, name):
    """Frames of one boxed row, placed by the body only (never by its effects)."""
    edges, bottom = EFFECTS.get(name, (None, None))
    effects = [(x - (c - HALF_CELL), bottom - ROWS[name][0][0]) for x, c in zip(edges, COLUMNS)] if edges else [None] * len(cells)
    cuts, bodies = zip(*(cut_out_boxed(c, e) for c, e in zip(cells, effects)))
    as_rgba = [np.dstack([np.zeros((*b.shape, 3), np.uint8), b]) for b in bodies]

    def hood_centre(body):
        ys, xs = np.nonzero(body)
        top = ys < ys.min() + 35
        return (xs[top].min() + xs[top].max()) / 2

    hoods = [hood_centre(b) for b in bodies]
    # Stand on the legs; when kneeling behind a laptop only the hood marks the middle.
    legs = 0 if name == "working" else np.median([body_centre(b) - h for b, h in zip(as_rgba, hoods)])
    scale = SCALE.get(name, 1.0)
    return [place(cut, int(round(h + legs)), scale, feet_row(b))
            for cut, b, h in zip(cuts, as_rgba, hoods)]


def cut_out_whale(cell):
    """Cut Laboon with her spout, thought clouds and icons from the flat near-black panel."""
    level, red = cell.max(axis=2), cell[:, :, 0]
    # the glow around water and icons is dim and has almost no red; her navy skin has
    glow = (level < 110) & (red < 0.35 * level)
    figure = drop_specks(((level > 21) & ~glow).astype(np.uint8) * 255, 3)
    # only she has a black outline; black next to water, clouds or icons is sheet noise
    kernel = np.ones((3, 3), np.uint8)
    water = ((level > 110) & (cell[:, :, 2] - red > 50)).astype(np.uint8)
    skin = ((figure > 0) & (cv2.dilate(water, kernel) == 0)).astype(np.uint8)
    _, labels, stats, _ = cv2.connectedComponentsWithStats(skin, 8)
    skin = (labels == 1 + stats[1:, cv2.CC_STAT_AREA].argmax()).astype(np.uint8)
    outline = (level < 5) & (cv2.dilate(skin, kernel, iterations=2) > 0)
    wall = ((figure > 0) | outline).astype(np.uint8) * 255
    solid = silhouette(np.pad(wall, 8), seal=1)[8:-8, 8:-8]
    # shave one-pixel hairs off the outline, never off the figure itself
    solid = cv2.morphologyEx(solid, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)) | figure
    _, labels = cv2.connectedComponents(solid, connectivity=8)
    solid[~np.isin(labels, np.unique(labels[figure > 0]))] = 0      # black crumbs on their own
    # Dim smudges around the water: keep dark pixels only as part of something body-sized,
    # or inside something bright (the screens, the whale in her thoughts).
    core = cv2.morphologyEx(np.where(cv2.dilate(water, kernel) > 0, 0, solid).astype(np.uint8),
                            cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
    core = cv2.dilate(drop_specks(core, 140), kernel, iterations=3) & solid
    lit = np.where((level > 70) & (figure > 0), 255, 0).astype(np.uint8)
    solid &= silhouette(np.pad(lit | core, 8), seal=1)[8:-8, 8:-8]
    solid = fill_pinholes(drop_specks(solid, 4))

    alpha = solid.astype(np.float32) / 255
    colour = cell.copy()
    soft = np.clip((level - 18) / 110, 0, 1)
    soft[(solid > 0) | ~glow | (soft < 0.06)] = 0
    edge = soft > 0
    alpha[edge] = soft[edge]
    colour[edge] = cell[edge] / np.maximum(soft[edge][:, None], 0.25)
    rgba = np.dstack([np.clip(colour, 0, 255), alpha * 255]).astype(np.uint8)
    rgba[rgba[:, :, 3] == 0] = 0
    return rgba


def whale_row(cells, name):
    """Frames of one of Laboon's rows, centred on her head: clouds and laptop never move her."""
    cuts = [cut_out_whale(c) for c in cells]
    scale = SCALE.get(name, 1.0)

    def head(rgba):
        """Left edge and width of the head at its widest, well above the tail."""
        feet = feet_row(rgba)
        rows = rgba[feet - round(76 / scale):feet - round(54 / scale), :, 3] > 200
        xs = np.nonzero(rows.any(axis=0))[0]
        return xs.min(), xs.max() - xs.min()

    def standing(rgba):
        """Lowest lit row: the shadow under shoes and laptop is black."""
        lit = (rgba[:, :, 3] > 200) & (rgba[:, :, :3].max(axis=2) > 40)
        return int(np.nonzero(lit.sum(axis=1) >= 4)[0].max())

    half = head(cuts[0])[1] / 2      # frame 1 has nothing beside the head
    feet = [standing(c) for c in cuts]
    if name == "working":            # she sits still
        feet = [int(np.median(feet))] * len(cuts)
    return [place(c, int(round(head(c)[0] + half)), scale, f) for c, f in zip(cuts, feet)]


def horizontal_offsets(cells):
    """How far each frame's head/torso sits from where it sits in frame 1."""
    gray = [cv2.cvtColor(c.astype(np.uint8), cv2.COLOR_RGB2GRAY) for c in cells]
    h, w = gray[0].shape
    x0, x1, y1 = w // 2 - 25, w // 2 + 25, int(h * 0.7)
    template = gray[0][8:y1, x0:x1]
    offsets = []
    for g in gray:
        scores = cv2.matchTemplate(g, template, cv2.TM_CCOEFF_NORMED)
        _, _, _, (best_x, _) = cv2.minMaxLoc(scores)
        offsets.append(best_x - x0)
    return offsets


def feet_row(rgba):
    return int(np.nonzero(rgba[:, :, 3] > 200)[0].max())


def place(rgba, centre_x, scale=1.0, feet=None):
    """Put a cut-out on the fixed canvas: character centred, feet on BASELINE."""
    image = Image.fromarray(rgba)
    if scale != 1.0:
        image = image.resize((round(image.width * scale), round(image.height * scale)),
                             Image.Resampling.LANCZOS)
        centre_x = round(centre_x * scale)
    feet = feet_row(np.array(image)) if feet is None else round(feet * scale)
    canvas = Image.new("RGBA", (FRAME_W, FRAME_H))
    canvas.paste(image, (FRAME_W // 2 - centre_x, BASELINE - feet - 1))
    return canvas


def body_centre(rgba):
    """Horizontal centre of the figure, measured on the lower body."""
    ys, xs = np.nonzero(rgba[:, :, 3] > 200)
    lower = ys > ys.max() - 35
    return int(round((xs[lower].min() + xs[lower].max()) / 2))


def extract():
    sheet = Image.open(SHEET)
    if sheet.size != SHEET_SIZE:
        raise SystemExit(f"{SHEET.name} is {sheet.size}, layout expects {SHEET_SIZE}")
    # The sheet's own alpha channel is noise, so only the colours are used.
    rgb = np.array(sheet.convert("RGB"), dtype=np.float32)

    animations = {}
    for name, ((top, bottom), fps) in ROWS.items():
        cells = [rgb[top:bottom, x - HALF_CELL:x + HALF_CELL] for x in COLUMNS]
        if BOXED:
            animations[name] = (boxed_row(cells, name), fps)
            continue
        if WHALE:
            animations[name] = (whale_row(cells, name), fps)
            continue
        bg = background_for(rgb, top, bottom)
        cuts = [cut_out(c, bg, name in GLOW_ROWS) for c in cells]
        offsets = horizontal_offsets(cells)
        # one anchor for the whole row, shifted per frame to cancel sheet jitter
        anchor = int(np.median([body_centre(c) - o for c, o in zip(cuts, offsets)]))
        feet = None
        if name in FEET_FROM_FRAME_1:
            anchor, feet = body_centre(cuts[0]), feet_row(cuts[0])
        animations[name] = ([place(c, anchor + o, SCALE.get(name, 1.0), feet)
                              for c, o in zip(cuts, offsets)], fps)

    for name, source in MIRRORED.items():
        frames, fps = animations[source]
        flipped = [f.transpose(Image.Transpose.FLIP_LEFT_RIGHT) for f in frames]
        animations[name] = (flipped, fps)
    return animations


def save_gif(frames, fps, path, scale=3):
    big = []
    for frame in frames:
        backdrop = Image.new("RGBA", frame.size, (40, 44, 60, 255))
        backdrop.alpha_composite(frame)
        big.append(backdrop.convert("RGB").resize(
            (FRAME_W * scale, FRAME_H * scale), Image.Resampling.NEAREST))
    big[0].save(path, save_all=True, append_images=big[1:],
                duration=int(1000 / fps), loop=0)


def save_preview(atlas_path, meta):
    data = base64.b64encode(atlas_path.read_bytes()).decode()
    html = f"""<!doctype html>
<meta charset="utf-8"><title>{NAME} animations</title>
<style>
 body{{background:#14161f;color:#dde;font:14px system-ui;margin:24px}}
 main{{display:flex;flex-wrap:wrap;gap:16px}}
 figure{{margin:0;text-align:center;background:#282c3c;padding:8px;border-radius:8px}}
 canvas{{image-rendering:pixelated;height:256px}}
</style>
<h1>{NAME}</h1><main></main>
<script>
const meta = {json.dumps(meta)};
const atlas = new Image();
atlas.src = "data:image/png;base64,{data}";
atlas.onload = () => {{
  const {{frameWidth: w, frameHeight: h}} = meta;
  const views = Object.entries(meta.animations).map(([name, a]) => {{
    const fig = document.createElement("figure");
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    fig.append(canvas, Object.assign(document.createElement("figcaption"), {{textContent: name}}));
    document.querySelector("main").append(fig);
    return {{ctx: canvas.getContext("2d"), ...a}};
  }});
  const tick = t => {{
    for (const v of views) {{
      const i = Math.floor(t / 1000 * v.fps) % v.frames;
      v.ctx.clearRect(0, 0, w, h);
      v.ctx.drawImage(atlas, i * w, v.row * h, w, h, 0, 0, w, h);
    }}
    requestAnimationFrame(tick);
  }};
  requestAnimationFrame(tick);
}};
</script>
"""
    (WORK / "preview.html").write_text(html, encoding="utf-8")


def main():
    animations = extract()
    for folder in ("frames", "gif"):
        shutil.rmtree(WORK / folder, ignore_errors=True)
    (WORK / "gif").mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)

    atlas = Image.new("RGBA", (FRAME_W * len(COLUMNS), FRAME_H * len(animations)))
    meta = {"image": f"{NAME}_atlas.png", "frameWidth": FRAME_W, "frameHeight": FRAME_H,
            "anchor": {"x": FRAME_W // 2, "y": BASELINE}, "animations": {}}

    for row, (name, (frames, fps)) in enumerate(animations.items()):
        folder = WORK / "frames" / name
        folder.mkdir(parents=True)
        for i, frame in enumerate(frames):
            frame.save(folder / f"{i + 1}.png")
            atlas.paste(frame, (i * FRAME_W, row * FRAME_H))
        save_gif(frames, fps, WORK / "gif" / f"{name}.gif")
        meta["animations"][name] = {"row": row, "frames": len(frames), "fps": fps}

    atlas_path = OUT / meta["image"]
    atlas.save(atlas_path)
    (OUT / f"{NAME}_atlas.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    # same data as a script, for pages opened straight from disk
    (WORK / f"{NAME}_atlas.js").write_text(
        f"(window.ATLASES ||= {{}}).{NAME} = {json.dumps(meta)};\n", encoding="utf-8")
    save_preview(atlas_path, meta)
    print(f"{len(animations)} animations written to {OUT}")


if __name__ == "__main__":
    main()
