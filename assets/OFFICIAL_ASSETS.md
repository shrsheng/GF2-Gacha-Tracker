# Official visual assets

The following assets were downloaded from the official SUNBORN Girls' Frontline 2 website on 2026-08-30 and are used only as interface decoration in this fan-made statistics tool.

- `gf2-official-logo.png`
  - https://gf2-us-cdn.sunborngame.com/prod/website/official_zf/pc/image/logo_8b397cc031.png
- `gf2-official-title-bg.png`
  - https://gf2-us-cdn.sunborngame.com/prod/website/official_zf/pc/image/title-bg_504ee0156f.png
- `gf2-official-texture.png`
  - https://gf2-us-cdn.sunborngame.com/prod/website/official_zf/pc/image/text-bg_25dba29906.png

Source website: https://gf2exilium.sunborngame.com/

Character artwork is sourced from the official CN character pages and stored as two distinct sets:

- `assets/roles/displays/`: character display renders used by the combined character + signature-weapon cards.
- `assets/roles/illustrations/`: character illustrations used by individual character statistics.
- Latest official character source: https://gf2.sunborngame.com/main/roleInfo?id=1089
- Refresh command: `node tools/update-cn-role-assets.js`

The profession icons in `assets/roles/professions/` and team insignia in `assets/roles/squads/` were supplied by the project owner. The character-to-team mapping and public profile references are in `characterArtMap.json`.

Elite weapon thumbnails are indexed from https://gf2.mcc.wiki/weapon and stored as optimized WebP files. Only rarity 5 (orange/elite) entries are downloaded by `node tools/download-weapon-assets.js`.

Lisbeth's original PNG head, display and illustration come from https://gf2.sunborngame.com/main/roleInfo?id=1090. The standalone weapon image comes from https://gf2.mcc.wiki/static/thumbnail/weapon/Weapon_Lisbeth_5_1024.png. The closeup artwork is from https://elmolibrary.com/img/art/Lisbeth.webp.

Kuro's head, display, and illustration use the official role page above. Her signature weapon artwork comes from https://gf2.mcc.wiki/weapon/Weapon_Kuro_5. The CN banner pairing is documented in https://www.taptap.cn/moment/874001734479907023.

The CN catalog previews under `assets/catalog/previews/` are crops of SUNBORN's public announcements. The Lisbeth preview is from https://www.taptap.cn/moment/878693230151991992. The Jiang Xiaoai and 告死鳥 previews are from https://www.taptap.cn/moment/878358068767754191.

The Peritya Q-version sticker in `assets/special-recruit/peritya-official-sticker.png` was published by the official game account in its second sticker pack, Vol. 2. Source: https://www.taptap.cn/moment/202848043639246381

Girls' Frontline 2: Exilium and its visual assets are property of their respective rights holders. This project is unofficial and is not endorsed by SUNBORN.
