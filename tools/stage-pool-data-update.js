const fs = require("node:fs");
const path = require("node:path");
const {spawnSync} = require("node:child_process");
const {isDeepStrictEqual} = require("node:util");
const {validateCatalogData} = require("../src/catalog-data-format");
const {downloadAndOptimize, officialArtworkUrl} = require("./update-cn-role-assets");

const {stageCn, reviewPreviews} = require("./cn-pool-notices");
const {stagePreviews} = require("./tw-pool-previews");
const {stageWeapons} = require("./stage-weapon-art");
const {auditPoolRelease} = require("./audit-pool-release");
const {updateProfiles} = require("./role-profiles");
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
  return typeof value === "string" && /^[\p{L}\p{N}·・.'’\- ]{1,40}$/u.test(value)
    && value.trim() === value && !Object.hasOwn(Object.prototype, value);
}

function proposedRows(report, calendar, signatures, now, manual) {
  const rows = [];
  const canonical = name => Object.hasOwn(calendar.aliases || {}, name) ? calendar.aliases[name] : name;
  for (const source of report.sources) {
    if (source.server !== "hao-asia" || source.url !== taiwanFeed) continue;
    for (const notice of source.candidates || []) {
      if (!taiwanNotice.test(notice.sourceUrl)) continue;
      for (const section of notice.incomplete || []) {
        manual.push({item:"台港澳公告", source:notice.sourceUrl, reason:"待確認名單或時間 · " + section});
      }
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

function taiwanSelections(report, calendar, signatures, now, manual) {
  const additions = [];
  const canonical = name => Object.hasOwn(calendar.aliases || {}, name) ? calendar.aliases[name] : name;
  const valid = list => list.length && list.every(catalogName) && new Set(list).size === list.length;
  for (const source of report.sources) {
    if (source.server !== "hao-asia" || source.url !== taiwanFeed) continue;
    for (const notice of source.candidates || []) {
      if (!taiwanNotice.test(notice.sourceUrl)) continue;
      for (const choice of notice.choices || []) {
        const {title} = choice;
        const dolls = choice.dolls.map(canonical), weapons = choice.weapons.map(canonical);
        const start = announcementTime(choice.displayedStart);
        const end = announcementTime(choice.displayedEnd);
        if (end + 60000 <= now) continue;
        const flag = reason => manual.push({item:title, source:notice.sourceUrl, reason});
        if (!["自選採購","重逢採購"].includes(title) || !(start <= end) || end - start > 90 * 86400000
            || !valid(dolls) || !valid(weapons) || dolls.length !== weapons.length
            || dolls.some(doll => !weapons.includes(signatures[doll]))) {
          flag("請核對台港澳自選名單、專武和時段");
          continue;
        }
        const startsAt = taipeiIso(start), endsAt = taipeiIso(end + 60000);
        const existing = calendar.selections.find(row => row.server === "intl" && row.title === title
          && row.start <= taipeiIso(end).slice(0,10) && row.end >= startsAt.slice(0,10));
        if (existing) {
          const same = (a,b) => a.length === b.length && a.every(name => b.includes(name));
          if (existing.startsAt !== startsAt || existing.endsAt !== endsAt
              || !same(dolls, existing.dolls) || !same(weapons, existing.weapons)) flag("與既有自選時段或名單衝突");
          continue;
        }
        const row = {server:"intl", publisher:"hao-asia", title, dolls, weapons, startsAt, endsAt,
          start:startsAt.slice(0,10), end:taipeiIso(end).slice(0,10), source:"steam", sourceUrl:notice.sourceUrl};
        calendar.selections.push(row);
        additions.push(row);
      }
    }
  }
  return additions;
}

function proposedArtwork(report, calendar, artwork, manual) {
  const planned = [];
  const knownNames = new Set([...Object.keys(artwork.roles), ...Object.keys(artwork.catalogPreviews || {}),
    ...calendar.entries.map(entry => entry.doll),
    ...(calendar.forecastData.cnDebuts || []).map(entry => entry.doll)]);
  for (const source of report.sources) {
    if (source.server !== "cn" || source.url !== rolePage) continue;
    const canonicalName = name => Object.hasOwn(calendar.aliases || {}, name) ? calendar.aliases[name] : name;
    const candidates = source.candidates || [];
    for (const candidate of candidates) {
      const {id, name} = candidate;
      const canonical = canonicalName(name);
      const conflicting = candidates.some(other => other !== candidate
        && (other.id === id || canonicalName(other.name) === canonical));
      const existing = Object.hasOwn(artwork.roles, canonical) ? artwork.roles[canonical] : null;
      const otherName = Object.entries(artwork.roles).some(([other, role]) =>
        other !== canonical && String(role.officialId) === id);
      if (candidate.sourceUrl !== rolePage || !/^\d{1,9}$/.test(id) || !knownNames.has(canonical)
        || (existing?.officialId != null && String(existing.officialId) !== id) || otherName
        || conflicting || ["headUrl","displayUrl","illustrationUrl"].some(key => candidate[key] && !officialArtworkUrl(candidate[key]))) {
        manual.push({item: name, source: rolePage, reason: "需確認官方角色對應或素材來源"});
        continue;
      }
      const files = [];
      const warn = reason => manual.push({item: name, source: rolePage, reason});
      if (candidate.sizeWarning) warn("部分圖片無法核對尺寸，保留既有圖片");
      for (const field of ["head", "display", "illustration"]) {
        const url = candidate[field + "Url"];
        const current = existing?.[field];
        if (!url || (field === "head" && !/\/head-[\w-]+\.png$/.test(url))) {
          if (!current) warn("缺少官網" + ({head:"獨立頭像", display:"展示圖", illustration:"立繪"})[field]);
          continue;
        }
        const dir = field + "s";
        if (!current) {
          files.push({field, dir, url});
          continue;
        }
        if (field === "head") continue;
        const size = candidate[field + "Size"];
        const previous = artwork.presentation?.[current]?.size;
        if (!previous || !Array.isArray(size) || size.length !== 2 || !size.every(Number.isSafeInteger)) continue;
        const [width, height] = size;
        const [oldWidth, oldHeight] = previous;
        if (width < oldWidth || height < oldHeight || (width === oldWidth && height === oldHeight)) continue;
        const ownPath = "../assets/roles/" + dir + "/";
        if (Math.abs(width / height - oldWidth / oldHeight) >= 0.005
            || ![ownPath + "cn-" + id + ".webp", ownPath + "official-" + id + ".png"].includes(current)) {
          warn("官網有較大圖片，請確認構圖及檔名後更新");
          continue;
        }
        files.push({field, dir, url, replace: current.slice(3), size});
      }
      if (files.length) planned.push({id, name: canonical, files});
    }
  }
  return planned;
}

function planUpdate(report, current, now = Date.now()) {
  if (!Array.isArray(report.sources) || !report.sources.some(source => !source.error && Array.isArray(source.candidates))) {
    throw new Error("巡檢來源讀取失敗，已停止產生更新");
  }
  const artwork = current.artwork;
  const signatures = {...current.signatures};
  const calendar = structuredClone(current.calendar);
  const manual = report.sources.filter(source => source.error).map(source =>
    ({item:source.server, source:source.url, reason:"來源讀取失敗 · " + source.error}));
  report = {sources:report.sources.filter(source => !source.error)};
  const rows = proposedRows(report, calendar, signatures, now, manual);
  for (const {doll, weapon} of rows) {
    if (Object.hasOwn(signatures, doll) && signatures[doll] !== weapon) {
      throw new Error("公告中的人形與專武配對有衝突 " + doll);
    }
    signatures[doll] = weapon;
  }
  const cn = stageCn(report, calendar, signatures, now, manual);
  rows.push(...cn.rows);
  const selections = [...cn.selections, ...taiwanSelections(report, calendar, signatures, now, manual)];
  const previews = stagePreviews(report, calendar, now, manual);
  const roles = proposedArtwork(report, calendar, artwork, manual);
  validateCatalogData("poolCatalog.json", calendar);
  return {calendar, signatures, selections, previews, rows, roles, manual};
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

async function stageUpdate(directory, report, now = Date.now(), download = downloadAndOptimize, readWiki, convert) {
  const calendarFile = path.join(directory, "poolCatalog.json");
  const artworkFile = path.join(directory, "characterArtMap.json");
  const artwork = readJson(artworkFile);
  const signatureFile = path.join(directory, "signatureMap.json");
  const priorSignatures = readJson(signatureFile);
  const plan = planUpdate(report, {calendar: readJson(calendarFile), artwork,
    signatures: priorSignatures}, now);
  const {rows, roles, manual, selections, previews} = plan;
  const weaponFile = path.join(directory, "weaponArtMap.json");
  const weapons = readJson(weaponFile);
  const oldWeaponMap = fs.readFileSync(weaponFile);
  const previousWeapons = JSON.stringify(weapons.weapons);
  const files = await stageWeapons(directory, report, plan, weapons);
  const weaponChanged = JSON.stringify(weapons.weapons) !== previousWeapons;
  if (weaponChanged) writeJson(weaponFile, weapons);
  if (JSON.stringify(plan.signatures) !== JSON.stringify(priorSignatures)) {
    writeJson(signatureFile, plan.signatures);
    files.push("signatureMap.json");
  }
  if (roles.length) {
    for (const {id, name, files: assets} of roles) {
      const role = {...artwork.roles[name], officialId: Number(id)};
      for (const {field, dir, url, replace, size} of assets) {
        const file = replace || (field === "head" ? "assets/roles/heads/" + id + ".png" : `assets/roles/${dir}/cn-${id}.webp`);
        const target = path.join(directory, file);
        if (!replace && fs.existsSync(target)) throw new Error(`美術輸出路徑已存在 ${file}`);
        fs.mkdirSync(path.dirname(target), {recursive:true});
        await download(url, target, size);
        role[field] = "../" + file;
        files.push(file);
      }
      artwork.roles[name] = role;
    }
    const headIndex = "assets/roles/heads/head-map.json";
    const headPath = path.join(directory, headIndex);
    const newHeads = roles.filter(role => role.files.some(asset => asset.field === "head"));
    if (newHeads.length && fs.existsSync(headPath)) {
      const index = readJson(headPath);
      for (const {id, name, files:assets} of newHeads) {
        const source = assets.find(asset => asset.field === "head").url;
        index.roles = index.roles.filter(entry => String(entry.id) !== id);
        index.roles.push({id:Number(id), name, file:id + ".png", source});
      }
      index.roles.sort((a,b) => a.id - b.id);
      index.count = index.roles.length;
      index.generatedAt = taipeiIso(now).slice(0,10);
      writeJson(headPath, index);
      files.push(headIndex);
    }
    artwork.sources = [...new Set([...(artwork.sources || [artwork.source].filter(Boolean)), rolePage])];
  }
  // Recheck incomplete profiles even when all artwork was downloaded on a prior run.
  const profiles = await updateProfiles(directory, artwork, plan.calendar, manual, readWiki, convert);
  if (roles.length || profiles.length) {
    artwork.generatedAt = new Date(now).toISOString();
    writeJson(artworkFile, artwork);
    files.push("characterArtMap.json");
  }
  if (roles.length || weaponChanged) {
    const oldArtwork = fs.readFileSync(artworkFile);
    run(directory, "python3", "tools/generateArtInsets.py");
    if (!files.includes("characterArtMap.json") && !oldArtwork.equals(fs.readFileSync(artworkFile))) files.push("characterArtMap.json");
    if (!oldWeaponMap.equals(fs.readFileSync(weaponFile))) files.push("weaponArtMap.json");
  }
  if (rows.length || selections.length || previews.length) {
    // Keep existing calendar entries one per line to make reviewing dates easier.
    const format = (key, value) => {
      const lines = value.map(entry => "    " + JSON.stringify(entry));
      return `  "${key}": [\n${lines.join(",\n")}\n  ]`;
    };
    const currentText = fs.readFileSync(calendarFile, "utf8");
    let next = currentText.replace(/  "(entries|selections)": \[\r?\n[\s\S]*?\r?\n  \](?=,)/g,
      (_, key) => format(key, plan.calendar[key]));
    if (previews.length) {
      const forecast = plan.calendar.forecastData;
      const block = JSON.stringify({announcements:forecast.announcements, previews:forecast.previews}, null, 2)
        .slice(2,-2).replace(/^/gm,"  ");
      next = next.replace(/    "(?:previews|announcements)": \{\r?\n[\s\S]*?\r?\n    \}(?=\r?\n  \})/, () => block);
    }
    if (isDeepStrictEqual(JSON.parse(next), plan.calendar)) fs.writeFileSync(calendarFile, next);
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
  const audit = auditPoolRelease(directory, now);
  const resolved = reviewPreviews(report, plan, artwork, weapons);
  return {version, files, rows, roles, profiles, selections, previews, manual, audit, resolved};
}

function reviewText({version, files, rows, roles, profiles, selections, previews, manual, audit, resolved}, report) {
  const lines = [version ? `## GF2GT 資料更新 ${version}` : "## 本次沒有可自動更新的資料"];
  if (report.checkedAt) lines.push("", "巡檢時間（台灣）" + taipeiIso(Date.parse(report.checkedAt)).slice(0,16).replace("T", " "));
  if (previews.length) {
    lines.push("", "### 台港澳人形預告", "");
    for (const row of previews) {
      lines.push("- " + row.doll + " · " + (row.start || "日期待公布") + " · [" + row.source + "](" + row.sourceUrl + ")");
    }
  }
  lines.push("", "### 巡檢來源", "");
  for (const {server, url, candidates, error} of report.sources) {
    const latest = candidates?.filter(item => item.publishedAt).map(item => item.publishedAt).sort().at(-1);
    const count = candidates?.filter(item => !item.warning).length || 0;
    const status = error ? "讀取失敗" : "符合篩選 " + count + " 筆";
    lines.push("- [" + server + " · " + new URL(url).hostname + "](" + url + ") " + status
      + (latest ? " · 最近一筆 " + taipeiIso(Date.parse(latest)).slice(0,10) : ""));
  }
  if (rows.length || selections.length) {
    lines.push("", "### 卡池時程（台灣時間，結束時間為關池時刻）", "");
    for (const row of [...rows, ...selections]) {
      const name = row.title ? row.title + " · " + row.dolls.join("、") + " ／ " + row.weapons.join("、")
        : row.doll + " ／ " + row.weapon;
      lines.push("- " + (row.server === "cn" ? "陸服" : "台港澳") + " " + (row.action || "新增") + " " + name
        + " · " + row.startsAt + " 至 " + row.endsAt + " · [官方公告](" + (row.sourceUrl || row.source) + ")"
        + (row.endSourceUrl ? " · [活動海報](" + row.endSourceUrl + ")" : ""));
    }
    if ([...selections, ...rows].some(row => row.server === "cn")) {
      lines.push("", "陸服開池採預定維護結束時間，合併前請核對活動海報及實際開服時間。");
    }
  }
  const weaponFiles = files.filter(file => file.startsWith("assets/weapons/"));
  if (weaponFiles.length) lines.push("", "### 新增專武圖", "", ...weaponFiles.map(file => "- " + file));
  if (roles.length) lines.push("", "### 陸服官網美術", "", ...roles.map(role =>
    `- ${role.name} · ${role.files.map(asset => ({head:"頭像", display:"展示圖", illustration:"立繪"})[asset.field] + (asset.replace ? "升級" : "")).join("、")} · [官方角色頁](${rolePage})`));
  if (profiles.length) lines.push("", "### 人形陣營與職業", "", ...profiles.map(p =>
    `- ${p.name}（${p.id}）· ${p.team} · ${p.profession} · [角色資料](${p.source})`));
  lines.push("", "### 圖鑑檢查", "", "圖鑑詳情 " + audit.details + " 筆，已核對圖片 " + audit.images + " 張。");
  if (audit.missing.length) lines.push("", "待補美術　" + audit.missing.join("、"));
  if (audit.unmapped.length) {
    lines.push("", "開放中或即將開放的卡池有物件尚未對應遊戲道具表　" + audit.unmapped.join("、"),
      "圖鑑可依公告顯示。抽卡紀錄識別需另行更新對應地區的遊戲 Table。");
  }
  if (resolved.length) lines.push("", "已收錄的陸服預告 " + resolved.length + " 則，詳見 proposal.json 的 resolved。");
  if (manual.length) {
    lines.push("", "### 待核對", "");
    for (const item of manual) lines.push("- " + item.item + " · " + item.reason + " · [來源](" + item.source + ")");
  }
  if (version) lines.push("", "合併後，使用者可在 GF2GT 更新資料表與美術。");
  return lines.join("\n") + "\n";
}

if (require.main === module) {
  const [reportPath, outputDir] = process.argv.slice(2);
  Promise.resolve().then(async () => {
    if (!reportPath || !outputDir) throw new Error("用法 node tools/stage-pool-data-update.js <巡檢 JSON> <輸出目錄>");
    const report = readJson(reportPath);
    const result = await stageUpdate(root, report);
    fs.mkdirSync(outputDir, {recursive: true});
    writeJson(path.join(outputDir, "proposal.json"), result);
    fs.writeFileSync(path.join(outputDir, "summary.md"), reviewText(result, report));
    fs.writeFileSync(path.join(outputDir, "files.txt"), result.files.map(file => file + "\n").join(""));
  }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {planUpdate, nextVersion, stageUpdate};
