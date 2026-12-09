const fs = require("node:fs");
const path = require("node:path");
const {spawnSync} = require("node:child_process");
const {validateCatalogData} = require("../src/catalog-data-format");
const {downloadAndOptimize, officialArtworkUrl} = require("./update-cn-role-assets");

const root = path.resolve(__dirname, "..");
const rolePage = "https://gf2.sunborngame.com/main/roleInfo";
const taiwanFeed = "https://steamcommunity.com/games/3308670/rss/?l=tchinese";
const taiwanNotice = /^https:\/\/steamcommunity\.com\/games\/3308670\/announcements\/detail\/\d+$/;
const utcOffset = 8 * 3600_000;
const taipeiIso = time => new Date(time + utcOffset).toISOString().slice(0, 19) + "+08:00";
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");

function announcementTime(value) {
  const match = /^(\d{4})\/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) return NaN;
  const [year, month, date, hour, minute] = match.slice(1).map(part => part.padStart(2, "0"));
  const iso = `${year}-${month}-${date}T${hour}:${minute}:00+08:00`;
  const time = Date.parse(iso);
  return Number.isFinite(time) && taipeiIso(time) === iso ? time : NaN;
}

function catalogName(value) {
  return typeof value === "string" && /^[\p{L}\p{N}·・.'’\- ]{1,40}$/u.test(value) && value.trim() === value;
}

function proposedRows(report, calendar, signatures, now, manual) {
  const rows = [];
  const canonical = name => Object.hasOwn(calendar.aliases || {}, name) ? calendar.aliases[name] : name;
  for (const source of report.sources) {
    if (source.server !== "hao-asia" || source.url !== taiwanFeed) continue;
    for (const notice of source.candidates || []) {
      if (!taiwanNotice.test(notice.sourceUrl)) continue;
      for (const window of notice.pending || []) {
        const doll = canonical(window.doll);
        const weapon = canonical(window.weapon);
        const startTime = announcementTime(window.displayedStart);
        const endTime = announcementTime(window.displayedEnd);
        if (!catalogName(doll) || !catalogName(weapon) || !(startTime <= endTime)
          || endTime - startTime > 90 * 86_400_000
          || (Object.hasOwn(signatures, doll) && signatures[doll] !== weapon)) {
          manual.push({item: window.doll, source: notice.sourceUrl, reason: "卡池名稱、專武或公告時段需要核對"});
          continue;
        }
        const startsAt = taipeiIso(startTime);
        const endsAt = taipeiIso(endTime + 60_000);
        rows.push({server: "intl", publisher: "hao-asia", start: startsAt.slice(0, 10),
          end: taipeiIso(endTime).slice(0, 10), doll, weapon, source: notice.sourceUrl, startsAt, endsAt});
      }
    }
  }
  const approved = [];
  const rowMatches = (a, b) => a.doll === b.doll && a.weapon === b.weapon
    && Date.parse(a.startsAt) === Date.parse(b.startsAt) && Date.parse(a.endsAt) === Date.parse(b.endsAt);
  const overlaps = (a, b) => a.start <= b.end && b.start <= a.end;
  for (const row of rows) {
    if (approved.some(existing => rowMatches(existing, row))) continue;
    const sameDoll = entry => entry.server === "intl" && (!entry.publisher || entry.publisher === "hao-asia")
      && entry.doll === row.doll;
    if (rows.some(other => other.doll === row.doll && overlaps(other, row) && !rowMatches(other, row))) {
      manual.push({item: row.doll, source: row.source, reason: "同一人形有互相衝突的官方時段"});
      continue;
    }
    const matching = calendar.entries.filter(entry => sameDoll(entry) && (entry.start === row.start
      || (entry.source === row.source && overlaps(entry, row))));
    const old = matching[0];
    if (Date.parse(row.endsAt) <= now && old?.source !== row.source) continue;
    if (matching.length > 1 || (old?.weapon && old.weapon !== row.weapon)
      || calendar.entries.some(entry => entry !== old && sameDoll(entry) && overlaps(entry, row))) {
      manual.push({item: row.doll, source: row.source, reason: "時段或專武與既有期別衝突"});
      continue;
    }
    if (old && rowMatches(old, row)) continue;
    if (old) Object.assign(old, row);
    else calendar.entries.push(row);
    approved.push({...row, action: old ? "更新" : "新增"});
  }
  return approved;
}

function proposedArtwork(report, calendar, artwork, manual) {
  const planned = [];
  const knownNames = new Set([...Object.keys(artwork.roles), ...Object.keys(artwork.catalogPreviews || {}),
    ...(calendar.forecastData.cnDebuts || []).map(entry => entry.doll)]);
  for (const source of report.sources) {
    if (source.server !== "cn" || source.url !== rolePage) continue;
    const canonicalName = name => Object.hasOwn(calendar.aliases || {}, name) ? calendar.aliases[name] : name;
    const candidates = source.candidates || [];
    for (const candidate of candidates) {
      const {id, name, displayUrl, illustrationUrl} = candidate;
      const canonical = canonicalName(name);
      const conflicting = candidates.some(other => other !== candidate
        && (other.id === id || canonicalName(other.name) === canonical));
      const existing = Object.hasOwn(artwork.roles, canonical) ? artwork.roles[canonical] : null;
      const otherName = Object.entries(artwork.roles).some(([other, role]) =>
        other !== canonical && String(role.officialId) === id);
      if (candidate.sourceUrl !== rolePage || !/^\d{1,9}$/.test(id) || !knownNames.has(canonical)
        || (existing?.officialId != null && String(existing.officialId) !== id) || otherName
        || !officialArtworkUrl(displayUrl) || !officialArtworkUrl(illustrationUrl) || conflicting) {
        manual.push({item: name, source: rolePage, reason: "需確認官方角色對應或素材來源"});
        continue;
      }
      const files = [];
      if (!existing?.display) files.push({field: "display", dir: "displays", url: displayUrl, size: 900});
      if (!existing?.illustration) files.push({field: "illustration", dir: "illustrations", url: illustrationUrl, size: 820});
      if (files.length) planned.push({id, name: canonical, files});
    }
  }
  return planned;
}

function planUpdate(report, current, now = Date.now()) {
  if (!Array.isArray(report.sources) || !report.sources.length || report.sources.some(source => source.error)) {
    throw new Error("巡檢來源讀取失敗，已停止產生更新");
  }
  const {artwork, signatures} = current;
  const calendar = structuredClone(current.calendar);
  const manual = [];
  const rows = proposedRows(report, calendar, signatures, now, manual);
  const roles = proposedArtwork(report, calendar, artwork, manual);
  validateCatalogData("poolCatalog.json", calendar);
  return {calendar, rows, roles, manual};
}

function nextVersion(previous, now) {
  const [, date, revision] = /^(\d{4}\.\d{2}\.\d{2})\.(\d+)$/.exec(previous);
  const today = taipeiIso(now).slice(0, 10).replaceAll("-", ".");
  return date >= today ? `${date}.${Number(revision) + 1}` : today + ".1";
}

function run(directory, command, ...args) {
  const result = spawnSync(command, args, {cwd: directory, encoding: "utf8"});
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || `${command} 執行失敗`);
  return result.stdout.trim();
}

async function stageUpdate(directory, report, now = Date.now(), download = downloadAndOptimize) {
  const calendarFile = path.join(directory, "poolCatalog.json");
  const artworkFile = path.join(directory, "characterArtMap.json");
  const artwork = readJson(artworkFile);
  const plan = planUpdate(report, {calendar: readJson(calendarFile), artwork,
    signatures: readJson(path.join(directory, "signatureMap.json"))}, now);
  const {rows, roles, manual} = plan;
  const files = [];
  if (roles.length) {
    for (const {id, name, files: assets} of roles) {
      const role = {...artwork.roles[name], officialId: Number(id)};
      for (const {field, dir, url, size} of assets) {
        const file = `assets/roles/${dir}/cn-${id}.webp`;
        const target = path.join(directory, file);
        if (fs.existsSync(target)) throw new Error(`美術輸出路徑已存在 ${file}`);
        await download(url, target, size);
        role[field] = "../" + file;
        files.push(file);
      }
      artwork.roles[name] = role;
    }
    artwork.sources = [...new Set([...(artwork.sources || [artwork.source].filter(Boolean)), rolePage])];
    artwork.generatedAt = new Date(now).toISOString();
    writeJson(artworkFile, artwork);
    const weaponFile = path.join(directory, "weaponArtMap.json");
    const oldWeaponMap = fs.readFileSync(weaponFile);
    run(directory, "python3", "tools/generateArtInsets.py");
    files.push("characterArtMap.json");
    if (!oldWeaponMap.equals(fs.readFileSync(weaponFile))) files.push("weaponArtMap.json");
  }
  if (rows.length) {
    // Keep existing calendar entries one per line to make reviewing dates easier.
    const format = (key, value) => {
      const lines = value.map(entry => "    " + JSON.stringify(entry));
      return `  "${key}": [\n${lines.join(",\n")}\n  ]`;
    };
    const currentText = fs.readFileSync(calendarFile, "utf8");
    const oldEntries = /  "entries": \[\r?\n[\s\S]*?\r?\n  \](?=,)/;
    if (oldEntries.test(currentText)) fs.writeFileSync(calendarFile, currentText.replace(oldEntries, () => format("entries", plan.calendar.entries)));
    else writeJson(calendarFile, plan.calendar);
    files.push("poolCatalog.json");
  }
  let version;
  if (files.length) {
    const priorVersion = readJson(path.join(directory, "data-update-manifest.json")).version;
    version = nextVersion(priorVersion, now);
    run(directory, process.execPath, "tools/prepare-data-update.js", "--version", version);
    run(directory, process.execPath, "tools/prepare-data-update.js", "--check");
    files.push("data-update-manifest.json");
  }
  return {version, files, rows, roles, manual};
}

function reviewText({version, rows, roles, manual}) {
  const lines = [version ? `## GF2GT 資料更新 ${version}` : "## 本次沒有可自動更新的資料"];
  if (rows.length) lines.push("", "### 卡池時程（台灣時間）", "", ...rows.map(row =>
    `- ${row.action} ${row.doll}／${row.weapon} · ${row.startsAt} 至 ${row.endsAt} · [官方公告](${row.source})`));
  if (roles.length) lines.push("", "### 陸服官網美術", "", ...roles.map(role =>
    `- ${role.name} · ${role.files.map(asset => asset.field === "display" ? "展示圖" : "立繪").join("、")} · [官方角色頁](${rolePage})`));
  if (manual.length) lines.push("", `有 ${manual.length} 筆候選資料需人工核對，請見巡檢附件。`);
  if (version) lines.push("", "資料格式、圖片與更新清單已驗證。合併後，使用者可在 GF2GT 更新資料表與美術。");
  return lines.join("\n") + "\n";
}

if (require.main === module) {
  const [reportPath, outputDir] = process.argv.slice(2);
  Promise.resolve().then(async () => {
    if (!reportPath || !outputDir) throw new Error("用法 node tools/stage-pool-data-update.js <巡檢 JSON> <輸出目錄>");
    const result = await stageUpdate(root, readJson(reportPath));
    fs.mkdirSync(outputDir, {recursive: true});
    writeJson(path.join(outputDir, "proposal.json"), result);
    fs.writeFileSync(path.join(outputDir, "summary.md"), reviewText(result));
    fs.writeFileSync(path.join(outputDir, "files.txt"), result.files.map(file => file + "\n").join(""));
  }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {planUpdate, nextVersion, stageUpdate};
