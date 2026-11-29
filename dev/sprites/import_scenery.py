#!/usr/bin/env python3
"""
Cut the generated pictures of the landscape into sprites and textures.

The pictures were generated from the prompts of
dev/sprites/export_scenery_prompts.ts. This script writes

* the sprites of the scenery (bushes in two layers, palm crowns, ferns,
  meadows, tufts, rocks on the land and in the sea, the mouse, fish,
  butterflies, the gull's shadow, the coloured floor) as square WebP to
  ``assets/scenery/``, and ``assets/scenery/manifest.json`` (with how much of
  its square each kind of sprite fills);
* the textures of the ground (sand, wet sand, grass, shallows), which
  the shader of src/ui/terrain-gpu.ts lays over its colours, as WebP to
  ``assets/textures/``.

Usage:
    venv/bin/python -I dev/sprites/import_scenery.py ~/Downloads
"""

from __future__ import annotations

import argparse
import json
import pathlib
import sys
from typing import Dict, List, Sequence

from PIL import Image

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from components import Box, components  # noqa: E402
from import_sprites import square_crops, union  # noqa: E402

REPO = pathlib.Path(__file__).resolve().parents[2]
SCENERY = REPO / "assets" / "scenery"
TEXTURES = REPO / "assets" / "textures"
SPRITE_SIZE = 160
TEXTURE_SIZE = 512


def light_squares(image: Image.Image, threshold: int = 235) -> List[Box]:
    """The squares of a texture sheet: the boxes of the columns that are not white, in the upper part."""
    rgb = image.convert("RGB")
    w, h = rgb.size
    grey = rgb.convert("L")
    # The textures are side by side in the upper three quarters; the foam strip is below.
    band = grey.crop((0, 0, w, int(h * 0.7)))
    columns = [any(band.getpixel((x, y)) < threshold for y in range(0, band.height, 4)) for x in range(w)]
    runs: List[tuple[int, int]] = []
    start = None
    for x, dark in enumerate(columns + [False]):
        if dark and start is None:
            start = x
        elif not dark and start is not None:
            if x - start > 100:
                runs.append((start, x))
            start = None
    boxes = []
    for x0, x1 in runs:
        rows = [any(grey.getpixel((x, y)) < threshold for x in range(x0, x1, 4)) for y in range(int(h * 0.75))]
        y0 = rows.index(True)
        y1 = len(rows) - rows[::-1].index(True)
        boxes.append((x0, y0, x1, y1))
    return boxes


def clean(image: Image.Image, low: int) -> Image.Image:
    """
    Keep the solid parts of a sprite: some sheets came with a haze or a light
    background that is half transparent (the game draws its own shadows).
    Alpha below ``low`` becomes 0, the rest is stretched to 0..255.
    """
    alpha = image.getchannel("A").point(lambda a: 0 if a < low else min(255, int((a - low) * 255 / max(1, 245 - low))))
    result = image.copy()
    result.putalpha(alpha)
    return result


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("source", type=pathlib.Path, help="The directory with the generated pictures")
    args = parser.parse_args(argv)
    src: pathlib.Path = args.source.expanduser()

    def picture(name: str) -> Image.Image:
        path = src / name
        if not path.exists():
            raise SystemExit(f"Missing picture: {path}")
        return Image.open(path).convert("RGBA")

    sprites: Dict[str, Image.Image] = {}

    # The butterflies: four colours, three frames each (open, half, closed); the gull's shadow last.
    sheet = picture("Colorful Butterfly Sprite Atlas with Bird Shadow.png")
    boxes = components(sheet)
    if len(boxes) != 13:
        raise SystemExit(f"Butterflies: found {len(boxes)} sprites, expected 13")
    names = [f"butterfly-{colour}-{frame}" for colour in ("orange", "sky", "pink", "white") for frame in ("open", "half", "closed")]
    # All frames of the butterflies in one square size, so that they line up.
    for name, crop in zip(names, square_crops(sheet, boxes[:12], margin=0.04)):
        sprites[name] = crop
    gull = sheet.crop(boxes[12])
    side = max(gull.size)
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.paste(gull, ((side - gull.width) // 2, (side - gull.height) // 2))
    sprites["gull-shadow"] = canvas.resize((SPRITE_SIZE * 2, SPRITE_SIZE * 2), Image.Resampling.LANCZOS)

    # The fish: a grid of 4 x 3 cells (the drops of a splash are separate blobs: take all in a cell).
    sheet = picture("Tropical Fish Splash Animation Set.png")
    w, h = sheet.size
    cells = [(c * w // 4, r * h // 3, (c + 1) * w // 4, (r + 1) * h // 3) for r in range(3) for c in range(4)]
    blobs = components(sheet, min_area=64)
    fish_names = [
        "fish-rings", "fish-rising", "fish-out", "fish-look-a",
        "fish-look-b", "fish-leaving", "fish-jump", "fish-diving",
        "fish-splash", "fish-ripples",
    ]
    fish_boxes = []
    for cell in cells[: len(fish_names)]:
        inside = [b for b in blobs if cell[0] <= (b[0] + b[2]) / 2 < cell[2] and cell[1] <= (b[1] + b[3]) / 2 < cell[3]]
        if not inside:
            raise SystemExit(f"Fish: an empty cell {cell}")
        fish_boxes.append(union(inside))
    # One square for all frames, each centred on its cell's middle column (the water line stays put).
    for name, crop in zip(fish_names, square_crops(sheet, fish_boxes, margin=0.04, clips=cells[: len(fish_names)])):
        # (The jump of this sheet is seen from the side: the jump comes from a sheet of its own, below.)
        if name not in ("fish-leaving", "fish-jump", "fish-diving", "fish-splash"):
            sprites[name] = crop

    # The fish jumping, seen from above, in five colours: 12 frames each (3 x 4 cells), whole cells,
    # so that the frames line up. The shadow and the ripples stay half transparent.
    jump_sheets = {
        "orange": "Orange Fish Jump Animation Sprite Sheet-1.png",
        "blue": "Blue Fish Splash Animation Sprite Sheet-2.png",
        "yellow": "Yellow Fish Jump Sprite Sheet-3.png",
        "green": "Cheery Green Fish Splash Sprite Sheet-4.png",
        "purple": "Purple Fish Jumping Animation Sprite Sheet-5.png",
    }
    for colour, name in jump_sheets.items():
        sheet = picture(name)
        w, h = sheet.size
        sheet.putalpha(sheet.getchannel("A").point(lambda a: 0 if a < 8 else a))
        for k in range(12):
            c, r = k % 3, k // 3
            cell = sheet.crop((c * w // 3, r * h // 4, (c + 1) * w // 3, (r + 1) * h // 4))
            side = max(cell.size)
            square = Image.new("RGBA", (side, side), (0, 0, 0, 0))
            square.paste(cell, ((side - cell.width) // 2, (side - cell.height) // 2))
            sprites[f"fish-jump-{colour}-{k + 1:02d}"] = square.resize((SPRITE_SIZE * 2, SPRITE_SIZE * 2), Image.Resampling.LANCZOS)

    # The fish peeking out of the water and looking about: 20 frames (5 x 4 cells, wider than high),
    # each cell centred in a square. The light haze of the sheet (half transparent, up to about
    # alpha 110) is cut away; the ripples and the fish are more opaque.
    sheet = picture("Glossy Orange Fish Ripple Animation Sprite Sheet.png")
    w, h = sheet.size
    sheet.putalpha(sheet.getchannel("A").point(lambda a: 0 if a < 110 else min(255, (a - 110) * 255 // 120)))
    for k in range(20):
        c, r = k % 5, k // 5
        cell = sheet.crop((round(c * w / 5), round(r * h / 4), round((c + 1) * w / 5), round((r + 1) * h / 4)))
        side = max(cell.size)
        square = Image.new("RGBA", (side, side), (0, 0, 0, 0))
        square.paste(cell, ((side - cell.width) // 2, (side - cell.height) // 2))
        sprites[f"fish-peek-{k + 1:02d}"] = square.resize((SPRITE_SIZE * 2, SPRITE_SIZE * 2), Image.Resampling.LANCZOS)

    # The coloured floor: four stone tiles.
    sheet = picture("Glossy Carved Stone Tile Sprite Sheet.png")
    boxes = components(sheet)
    if len(boxes) != 4:
        raise SystemExit(f"Floor: found {len(boxes)} tiles, expected 4")
    for name, crop in zip(["floor-red", "floor-green", "floor-blue", "floor-yellow"], square_crops(sheet, boxes, margin=0.01)):
        sprites[name] = crop

    # The plants and rocks: blobs on cleaned sheets (each in reading order).
    def blobs(name: str, low: int, expected: int, min_side: int = 100) -> tuple[Image.Image, List[Box]]:
        image = clean(picture(name), low)
        boxes = [b for b in components(image, min_area=100) if max(b[2] - b[0], b[3] - b[1]) >= min_side]
        if len(boxes) != expected:
            raise SystemExit(f"{name}: found {len(boxes)} sprites, expected {expected}")
        return image, boxes

    # Bushes: rows of three pairs, the dark base and the lighter canopy (which sways over it).
    bush = 0
    for name in [
        "Six Layered Bush Sprite Variants-5.png",
        "Tropical Bush Sprite Sheet-6.png",
        "Tropical Bush Sprite Collection-3.png",
        "Tropical Bush Sprite Sheet Collection-4.png",
    ]:
        image, boxes = blobs(name, 120, 12)
        side = max(max(b[2] - b[0], b[3] - b[1]) for b in boxes) * 1.04
        for k in range(0, 12, 2):
            base, canopy = square_crops(image, [boxes[k], boxes[k + 1]], side=side)
            sprites[f"bush-{bush}-base"] = base
            sprites[f"bush-{bush}-top"] = canopy
            bush += 1

    # Palm crowns (the shadows of the sheets are left out: half transparent).
    palm = 0
    for name in ["Tropical Palm Crown Sprite Sheet-6.png", "Coconut Palm Crown Asset Sheet-5.png", "Coconut Palm Crown Sprite Sheet-1.png"]:
        image, boxes = blobs(name, 245, 4)
        for crop in square_crops(image, boxes, margin=0.02):
            sprites[f"palm-{palm}"] = crop
            palm += 1

    # Rocks: the upper row on the land, the lower one in the sea.
    land = reef = 0
    for name, low in [("Mossy Boulders and Reef Rocks-1.png", 120), ("Painted Land and Sea Rock Sprite Set-2.png", 200), ("Mossy Boulders and Coastal Reefs-4.png", 200)]:
        image, boxes = blobs(name, low, 8)
        for k, crop in enumerate(square_crops(image, boxes, margin=0.02)):
            if k < 4:
                sprites[f"rock-{land}"] = crop
                land += 1
            else:
                sprites[f"reef-{reef}"] = crop
                reef += 1

    # Ferns (3), meadows (2), tufts of grass (4).
    image, boxes = blobs("Tropical Plant Sprite Sheet Atlas.png", 200, 9)
    plant_names = ["fern-0", "fern-1", "fern-2", "meadow-0", "meadow-1", "tuft-0", "tuft-1", "tuft-2", "tuft-3"]
    for name, crop in zip(plant_names, square_crops(image, boxes, margin=0.02)):
        sprites[name] = crop

    # The mouse: its head out, and looking to either side (the frames with the bush and the nose are left out).
    image = clean(picture("Adorable Mouse and Flower Sprite Sheet.png"), 120)
    heads = [b for b in components(image, min_area=100) if 150 <= b[2] - b[0] <= 300]
    if len(heads) != 3:
        raise SystemExit(f"Mouse: found {len(heads)} heads, expected 3")
    heads.sort(key=lambda b: (b[1] > 500, b[0]))  # the one above first, then left to right
    for name, crop in zip(["mouse-out", "mouse-look-a", "mouse-look-b"], square_crops(image, heads, margin=0.04)):
        sprites[name] = crop

    SCENERY.mkdir(parents=True, exist_ok=True)
    for old in [*SCENERY.glob("*.png"), *SCENERY.glob("*.webp"), *SCENERY.glob("small/*")]:
        old.unlink()
    if (SCENERY / "small").exists():
        (SCENERY / "small").rmdir()
    for name, image in sorted(sprites.items()):
        image.save(SCENERY / f"{name}.webp", quality=86)
    counts = {kind: sum(1 for n in sprites if n.startswith(kind + "-") and n.split("-")[1].isdigit() and not n.endswith("-top")) for kind in ["bush", "palm", "rock", "reef", "fern", "meadow", "tuft"]}
    (SCENERY / "manifest.json").write_text(
        json.dumps({"note": "Cut by dev/sprites/import_scenery.py from the generated pictures.", "counts": counts, "sprites": sorted(sprites)}, indent=2) + "\n"
    )

    # The textures: sand, wet sand, grass and shallows side by side, and the foam strip below.
    sheet = picture("Beach, Wet Sand, Grass, Water, And Foam Textures-1.png")
    squares = light_squares(sheet)
    if len(squares) != 4:
        raise SystemExit(f"Textures: found {len(squares)} squares, expected 4")
    TEXTURES.mkdir(parents=True, exist_ok=True)
    for name, box in zip(["sand-wet", "grass", "shallows"], squares[1:]):
        inset = 6
        tile = sheet.crop((box[0] + inset, box[1] + inset, box[2] - inset, box[3] - inset)).convert("RGB")
        tile.resize((TEXTURE_SIZE, TEXTURE_SIZE), Image.Resampling.LANCZOS).save(TEXTURES / f"{name}.webp", quality=88)
    # The sand from the large picture of its own (finer).
    sand = picture("Golden Ripples in Soft Sand-2.png").convert("RGB")
    sand.resize((TEXTURE_SIZE, TEXTURE_SIZE), Image.Resampling.LANCZOS).save(TEXTURES / "sand.webp", quality=88)
    print(f"Wrote {len(sprites)} sprites to {SCENERY} and the textures to {TEXTURES}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
