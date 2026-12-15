
const fs = require("node:fs");
const path = require("node:path");
const {saveRoleArtwork} = require("./role-artwork");
const {PAGE_URL} = require("./download-weapon-assets");

async function stageWeapons(directory, report, plan, weapons) {
  const feed = report.sources.find(item => item.server === "cn" && item.url === PAGE_URL);
  const files = [];
  if (!feed) return files;
  const entries = feed.candidates || [];
  const warn = (item, reason) => plan.manual.push({item, source: PAGE_URL, reason});
  if (entries.some(entry => entry.warning)) warn("武器圖庫", "圖庫暫時無法讀取，請稍後重試");
  const referenced = new Set(Object.values(plan.signatures));
  for (const pool of plan.calendar?.entries || []) if (pool.weapon) referenced.add(pool.weapon);
  for (const pool of plan.calendar?.selections || []) {
    for (const weapon of pool.weapons) referenced.add(weapon);
  }
  for (const name of referenced) {
    if (weapons.weapons[name]?.startsWith("../assets/weapons/")) continue;
    const matches = entries.filter(entry => entry.name === name);
    if (!matches.length) {
      const preview = weapons.catalogPreviews?.[name]?.path;
      if (preview) weapons.weapons[name] = preview;
      warn(name, preview ? "沿用預覽圖，待圖庫補齊" : "缺少武器圖，待圖庫補齊");
      continue;
    }
    const {id, url} = matches[0];
    if (matches.length !== 1 || !/^Weapon_[a-zA-Z0-9_]{1,64}_5$/.test(id)
      || !/^https:\/\/gf2\.mcc\.wiki\/[\w./-]+$/.test(url) || !url.endsWith("/" + id + "_1024.png")) {
      warn(name, "請核對專武圖片的來源與代碼");
      continue;
    }
    const file = "assets/weapons/" + id + ".webp";
    const target = path.join(directory, file);
    if (fs.existsSync(target)) {
      warn(name, "已有同名檔案，請確認武器對應");
      continue;
    }
    try {
      const response = await fetch(url, {redirect: "error", signal: AbortSignal.timeout(20000)});
      if (!response.ok) throw new Error("圖片下載失敗");
      const input = Buffer.from(await response.arrayBuffer());
      if (input.length > 8 * 1024 * 1024 || input.subarray(0,8).toString("hex") !== "89504e470d0a1a0a") {
        throw new Error("圖片格式有誤");
      }
      saveRoleArtwork(input, target);
      weapons.weapons[name] = "../" + file;
      files.push(file);
    } catch {
      warn(name, "專武圖下載或轉檔失敗，請重試");
    }
  }
  return files;
}

module.exports = {stageWeapons};
