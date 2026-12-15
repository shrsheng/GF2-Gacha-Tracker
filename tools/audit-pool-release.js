const fs = require("node:fs");
const path = require("node:path");
const catalog = require("../src/pool-catalog");
const resolver = require("../src/pool-resolver");

// Load the same merged periods and detail records as the desktop application.
function auditPoolRelease(directory, now = Date.now()) {
  const load = file => JSON.parse(fs.readFileSync(path.join(directory,file), "utf8"));
  const calendar = load("poolCatalog.json");
  const signatures = load("signatureMap.json");
  const characters = load("characterArtMap.json");
  const weapons = load("weaponArtMap.json");
  const items = load("itemMap.json");
  const table = resolver.withMainlandFallback(load("poolMap.generated.json"), calendar, items);
  const data = catalog.overlayPoolTable(calendar, table, items, signatures, resolver, now);
  const model = catalog.buildCatalog(data);
  const manifest = load("data-update-manifest.json");
  const published = new Set(manifest.files.map(entry => "../" + entry.path));
  const missing = new Set();
  const unmapped = new Set();
  const names = new Set(Object.values(items).map(item => item.type + "|" + item.name));
  const checked = new Set();

  function checkAsset(name, kind, file) {
    if (!file) {
      missing.add(name + "（" + kind + "）");
      return;
    }
    if (!published.has(file) || !fs.existsSync(path.resolve(directory,"src",file))) {
      throw new Error("更新清單或本機缺少圖片 " + name + " " + file);
    }
    checked.add(file);
  }

  function checkDoll(name, current) {
    const role = characters.roles[name];
    checkAsset(name, "獨立頭像", role?.head);
    checkAsset(name, "展示圖", role?.display);
    checkAsset(name, "立繪", role?.illustration);
    if (current && !names.has("人形|" + name)) unmapped.add(name);
  }

  function checkWeapon(name, current) {
    const file = weapons.weapons[name];
    checkAsset(name, "專武圖", file);
    if (file?.includes("/catalog/previews/")) missing.add(name + "（僅有預覽圖）");
    if (current && !names.has("武器|" + name)) unmapped.add(name);
  }

  let details = 0;
  for (const region of ["cn", "intl"]) {
    const list = catalog.filterDetailItems(model, {region});
    details += list.length;
    const keys = new Set(list.map(item => [item.type, item.name, item.start, item.end].join("|")));
    for (const row of data.entries.filter(entry => entry.server === region)) {
      const current = catalog.scheduleStatus(row, now) !== "ended";
      for (const [type, name] of [[3,row.doll],[4,row.weapon]]) {
        if (!name) continue;
        if (!keys.has([type, name, row.start, row.end].join("|"))) {
          throw new Error("圖鑑詳情缺少 " + row.start + " " + name);
        }
        if (type === 3) checkDoll(name, current);
        else checkWeapon(name, current);
      }
      if (row.doll && row.weapon && signatures[row.doll] !== row.weapon) {
        throw new Error("卡池與專武表配對不一致 " + row.doll + "／" + row.weapon);
      }
    }
    for (const row of data.selections.filter(entry => entry.server === region)) {
      const current = catalog.scheduleStatus(row, now) !== "ended";
      for (const doll of row.dolls) checkDoll(doll, current);
      for (const weapon of row.weapons) checkWeapon(weapon, current);
    }
  }
  return {details, images:checked.size, missing:[...missing], unmapped:[...unmapped]};
}

module.exports = {auditPoolRelease};
