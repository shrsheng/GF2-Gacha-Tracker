"""Measure the visible bounds of the existing transparent artwork.

Run from the project directory with Pillow installed when artwork changes.
This updates presentation metadata in the published art maps.
"""
import json
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
role_map_path = ROOT / "characterArtMap.json"
weapon_map_path = ROOT / "weaponArtMap.json"
role_map = json.loads(role_map_path.read_text(encoding="utf-8"))
weapon_map = json.loads(weapon_map_path.read_text(encoding="utf-8"))
role_paths = {
    path
    for role in role_map["roles"].values()
    for field in ("display", "illustration")
    if (path := role.get(field))
}
weapon_paths = set(weapon_map["weapons"].values())
paths = role_paths | weapon_paths

# These display images include equipment extending well above the face.
# Move the top edge just below those background extensions, preserving headwear.
DISPLAY_TOP_TRIM = {
    "016.webp": 0.20,
    "025.webp": 0.12,
    "031.webp": 0.22,
    "034.webp": 0.14,
    "043.webp": 0.24,
    "045.webp": 0.16,
    "manual-soppo.webp": 0.15,
}

insets = {}
sizes = {}
drawer_clear_corners = []


def has_clear_drawer_corners(image, edges):
    """Check the lower corners at the smallest integrated drawer width."""
    width, height = image.size
    top, right, bottom, left = edges
    alpha = image.getchannel("A").crop((round(width * left), round(height * top),
                                         round(width * (1-right)), round(height * (1-bottom))))
    panel_width = 395
    for row_height in (265, 292):
        panel_height = row_height + 22
        art_height = row_height - 24
        resized = alpha.copy()
        resized.thumbnail((round((panel_width - 28) * .85), art_height), Image.Resampling.LANCZOS)
        mask = Image.new("L", (panel_width, panel_height))
        mask.paste(resized, ((panel_width-resized.width)//2, 10+(art_height-resized.height)//2))
        cost = mask.crop((10, panel_height-86, 134, panel_height-10))
        weapon = mask.crop((round(panel_width-14-(panel_width-28)*.32), panel_height-72,
                            panel_width-10, panel_height-10))
        if sum(cost.histogram()[64:]) + sum(weapon.histogram()[64:]) > 20:
            return False
    return True


for path in sorted(paths):
    source = (ROOT / "src" / path).resolve()
    if not source.is_file():
        continue
    with Image.open(source) as source_image:
        image = source_image.convert("RGBA")
        width, height = image.size
        sizes[path] = [width, height]
        # Ignore nearly invisible compression artefacts at the canvas edges.
        mask = image.getchannel("A").point(lambda alpha: 255 if alpha >= 12 else 0)
        bounds = mask.getbbox()
        if not bounds:
            continue
        left, top, right, bottom = bounds
        # The display art supplies the upper-body card composition. Keep its
        # full top edge (including ears and raised equipment) and focus on
        # the upper 80%. Portraits use their own, hand-tuned framing.
        if "/displays/" in path:
            visible_height = bottom - top
            original_top = top
            bottom = original_top + round(visible_height * 0.80)
            top = original_top + round(visible_height * DISPLAY_TOP_TRIM.get(source.name, 0))
            upper_bounds = mask.crop((0, top, width, bottom)).getbbox()
            if upper_bounds:
                left, _, right, _ = upper_bounds
        pad_x = max(2, round(width * 0.025))
        pad_y = max(2, round(height * 0.025))
        edges = [max(0, top - pad_y) / height,
                 max(0, width - right - pad_x) / width,
                 max(0, height - bottom - pad_y) / height,
                 max(0, left - pad_x) / width]
        insets[path] = "inset(" + " ".join(f"{edge * 100:.2f}%" for edge in edges) + ")"
        if "/illustrations/" in path and has_clear_drawer_corners(image, edges):
            drawer_clear_corners.append(path)

for file, mapping, assets in ((role_map_path, role_map, role_paths), (weapon_map_path, weapon_map, weapon_paths)):
    previous = mapping.get("presentation", {})
    mapping["presentation"] = {}
    for asset in sorted(assets.intersection(insets)):
        layout = {"inset": insets[asset], "size": sizes[asset]}
        old = previous.get(asset, {})
        if old.get("portrait"):
            ow, oh = old["size"]
            width, height = sizes[asset]
            # Preserve framing on a higher-resolution copy of the same composition.
            if abs(width / ow - height / oh) < 0.005:
                crop = old["portrait"]
                layout["portrait"] = {
                    "centerX": round(crop["centerX"] * width / ow),
                    "top": round(crop["top"] * height / oh),
                    "height": round(crop["height"] * height / oh),
                }
        if asset in drawer_clear_corners:
            layout["drawerClearCorners"] = True
        mapping["presentation"][asset] = layout
    file.write_text(json.dumps(mapping, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

print(f"Measured {len(insets)} artwork files.")
