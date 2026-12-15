"""Verify the actual files distributed with both artwork indexes."""
import json
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]


def load(name):
    return json.loads((ROOT / name).read_text(encoding="utf-8"))


characters = load("characterArtMap.json")
weapons = load("weaponArtMap.json")
published = {"../" + item["path"] for item in load("data-update-manifest.json")["files"]}
sizes = {key: layout["size"] for mapping in (characters, weapons)
         for key, layout in mapping["presentation"].items()}
heads = {role["head"] for role in characters["roles"].values() if role.get("head")}
images = set(sizes) | heads
images.update(role["closeup"] for role in characters["roles"].values() if role.get("closeup"))

for asset in sorted(images):
    assert asset in published, f"更新清單缺少 {asset}"
    with Image.open(ROOT / "src" / asset) as image:
        image.load()
        assert image.format == {".png": "PNG", ".webp": "WEBP", ".jpg": "JPEG",
                                ".jpeg": "JPEG"}[Path(asset).suffix], asset
        if asset in sizes:
            assert list(image.size) == sizes[asset], f"圖片尺寸與顯示設定不同 {asset}"
        if asset in heads:
            assert image.width == image.height and image.width >= 64, f"頭像尺寸異常 {asset}"
        alpha = image.convert("RGBA").getchannel("A")
        assert alpha.getbbox(), f"圖片全透明 {asset}"
        if asset in heads or asset.startswith("../assets/weapons/"):
            assert alpha.getextrema()[0] == 0, f"缺少透明背景 {asset}"

print(f"Validated {len(images)} images, including {len(heads)} independent heads.")
