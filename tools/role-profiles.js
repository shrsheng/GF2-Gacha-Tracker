const fs = require("node:fs");
const path = require("node:path");
const {traditional} = require("./cn-pool-notices");

const wiki = "https://iopwiki.com/wiki/";
const index = wiki + "Category:GFL2_Dolls";
const deck = wiki + "Crew_Deck";
const clean = html => html.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&")
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;|&#160;|\s+/g, " ").trim();

// Only the profile table links the CN release name to the role and affiliation.
function parseProfile(html, source, convert) {
  const table = /<table\b[^>]*\bprofiletable\b[^>]*>([\s\S]*?)<\/table>/i.exec(html)?.[1] || "";
  const fields = new Map();
  for (const [, key, value] of table.matchAll(/<th\b[^>]*>([^<]+)<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>/gi)) {
    if (fields.has(key.trim())) return null;
    fields.set(key.trim(), clean(value));
  }
  const cn = /\bCN\s*\(([^()]+)\)/.exec(fields.get("Released on"))?.[1];
  if (!cn) return null;
  return {name:convert(cn), source, sourceName:fields.get("Full name"),
    sourceAffiliation:fields.get("Affiliation"), profession:fields.get("Role")?.toLowerCase()};
}

async function readWiki(url) {
  const response = await fetch(url, {redirect:"error", signal:AbortSignal.timeout(12000)});
  if (!response.ok) throw new Error("HTTP " + response.status);
  return response.text();
}

async function updateProfiles(directory, artwork, calendar, manual, read = readWiki, convert = traditional) {
  const {roles = {}, teams = {}, professions = {}} = artwork.profiles || {};
  const exists = file => file && fs.existsSync(path.join(directory, "src", file));
  const pending = Object.entries(artwork.roles).filter(([name, role]) => {
    const p = roles[role.officialId];
    return !p || p.name !== name || !exists(teams[p.team]?.logo) || !exists(professions[p.profession]?.icon);
  });
  if (!pending.length) return [];
  const warn = (item, reason, source = index) => manual.push({item, reason, source});
  const updates = [];
  const candidates = [];
  const canonical = name => Object.hasOwn(calendar.aliases || {}, name) ? calendar.aliases[name] : name;
  let emblems = "";
  try {
    const known = new Set(Object.values(roles).filter(p => !pending.some(([n]) => n === p.name))
      .map(p => decodeURI(p.source || "")));
    const category = (await read(index)).split('id="mw-pages"')[1]?.split('<!--')[0] || "";
    const pages = new Set(Array.from(category.matchAll(/<li><a href="\/wiki\/([A-Za-z0-9_.%()'-]+)"/g),
      match => wiki + match[1]).filter(url => !known.has(decodeURI(url))));
    if (!category || pages.size > 20 || /next page/i.test(category)) throw new Error("分類頁異常");
    for (const source of pages) {
      const candidate = parseProfile(await read(source), source, convert);
      if (candidate) candidates.push(candidate);
    }
    if (candidates.length) emblems = await read(deck);
  } catch (error) {
    for (const [name] of pending) warn(name, "陣營與職業來源無法核對，下次重查：" + error.message);
    return [];
  }
  for (const [name, role] of pending) {
    const id = role.officialId;
    const previous = roles[id];
    const matches = candidates.filter(p => canonical(p.name) === name);
    if (!/^\d+$/.test(String(id)) || matches.length !== 1 ||
        Object.values(artwork.roles).filter(r => String(r.officialId) === String(id)).length !== 1 ||
        Object.entries(roles).some(([key, p]) => key !== String(id) && p.name === name)) {
      warn(name, "無法唯一對應官方 ID 與 IOP 中文名稱，陣營及職業待確認");
      continue;
    }
    const {source, sourceName, sourceAffiliation, profession} = matches[0];
    // Reuse curated exact labels only. Never infer a squad from a partial match.
    const keys = new Set(Object.values(roles).filter(p => p.sourceAffiliation === sourceAffiliation && p.team)
      .map(p => p.team));
    const [team] = keys;
    const logo = teams[team]?.logo;
    if (!sourceAffiliation || keys.size !== 1 || !exists(logo) ||
        !emblems.includes("/wiki/File:" + path.basename(logo) + '"')) {
      warn(name, "陣營未收錄、對應不唯一或隊徽待確認：" + (sourceAffiliation || "未知"), source);
      continue;
    }
    const job = professions[profession];
    const announced = calendar.forecastData.cnDebuts?.filter(entry => entry.doll === name && entry.profession) || [];
    if (!sourceName || !exists(job?.icon) || announced.some(entry => entry.profession !== job.name)
        || (previous && (previous.name !== name || previous.team && previous.team !== team ||
          previous.profession && previous.profession !== profession))) {
      warn(name, "職業圖示缺漏、資料不完整或與既有設定衝突", source);
      continue;
    }
    roles[id] = {...previous, name, profession, team, source, sourceName, sourceAffiliation, supplementarySource:deck};
    updates.push({id, name, team:teams[team].name, profession:job.name, source});
  }
  return updates;
}

module.exports = {updateProfiles};
