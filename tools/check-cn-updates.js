const {parseLatestRoles, inspectSize} = require("./update-cn-role-assets");
const calendar = require("../poolCatalog.json");
const characterArt = require("../characterArtMap.json");
const weaponArt = require("../weaponArtMap.json");

const {noticesPage, enrichNotices, traditional} = require("./cn-pool-notices");
const {parseWeaponPage, traditionalNames, PAGE_URL} = require("./download-weapon-assets");
const rolePage = "https://gf2.sunborngame.com/main/roleInfo";
const artHost = "gf2-cn.cdn.sunborngame.com";

async function downloadText(url) {
  const response = await fetch(url, {signal: AbortSignal.timeout(25_000)});
  if (!response.ok) throw new Error(`HTTP ${response.status} ${url}`);
  return response.text();
}

function sourceKey(url) {
  const match = /^https:\/\/www\.taptap\.cn\/moment\/(\d+)/.exec(url || "");
  return match ? match[1] : null;
}

async function noticeCandidates() {
  const linked = new Set([
    ...calendar.entries.map(entry => entry.source),
    ...calendar.selections.map(entry => entry.sourceUrl),
    ...(calendar.forecastData.cnDebuts || []).map(entry => entry.sourceUrl),
    ...Object.values(characterArt.catalogPreviews || {}).map(entry => entry.source),
    ...Object.values(weaponArt.catalogPreviews || {}).map(entry => entry.source)
  ].map(sourceKey));
  const [firstPage, secondPage] = await Promise.all([downloadText(noticesPage), downloadText(noticesPage + "&page=2")]);
  const notices = new Map();
  for (const html of [firstPage, secondPage]) {
    const posts = /<a\b[^>]*\bhref="\/moment\/(\d+)[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
    const seen = new Set();
    for (const [, id, body] of html.matchAll(posts)) {
      const title = /<span\b[^>]*class="[^"]*moment-article__summary--title[^"]*"[^>]*>([^<]+)<\/span>/.exec(body)?.[1].trim();
      if (!title) continue;
      seen.add(id);
      if (/版本更新公告|限时活动预告/.test(title) || (!linked.has(id)
        && /版本.*公告|精英人形|精英武器|(?:火力|支援|尖兵|防卫)人形|定向采购|军备提升|自选采购|重逢采购|前瞻特别节目/.test(title))) {
        notices.set(id, {title, sourceUrl: `https://www.taptap.cn/moment/${id}`});
      }
    }
    if (!seen.size) throw new Error("無法識別陸服公告格式");
  }
  return enrichNotices([...notices.values()], downloadText, process.env.CN_DATES, traditional, undefined, calendar);
}

async function weaponCandidates() {
  try {
    return parseWeaponPage(await downloadText(PAGE_URL)).map(entry => ({
      id: entry.id, url: new URL(entry.source, PAGE_URL).href,
      name: traditionalNames[entry.sourceName] || traditional(entry.sourceName)
    })).filter(entry => !weaponArt.weapons[entry.name]?.startsWith("../assets/weapons/"));
  } catch {
    return [{warning: "武器圖庫暫時無法讀取，請稍後重試"}];
  }
}

async function roleCandidates() {
  const page = await downloadText(rolePage);
  const bundle = /<script\b[^>]*\bsrc="([^"]+\/bundle[^"]+\.js)"[^>]*>/.exec(page)?.[1];
  const bundleUrl = new URL(bundle || "", rolePage);
  if (bundleUrl.protocol !== "https:" || bundleUrl.hostname !== artHost) throw new Error("無法識別陸服官網美術來源");
  const roles = parseLatestRoles(await downloadText(bundleUrl));
  if (!roles.length) throw new Error("陸服官網未回傳可辨識的角色");
  const published = new Map(Object.values(characterArt.roles).map(role => [String(role.officialId), role]));
  return Promise.all(roles.map(async role => {
    const candidate = {...role, name: traditional(role.name), sourceUrl: rolePage};
    const current = published.get(role.id);
    for (const field of ["display", "illustration"]) {
      const url = role[field + "Url"];
      if (!current?.[field] || !url) continue;
      try {
        candidate[field + "Size"] = await inspectSize(url);
      } catch {
        candidate.sizeWarning = true;
      }
    }
    return candidate;
  }));
}

const cnSources = [
  {server: "cn", url: noticesPage, check: noticeCandidates},
  {server: "cn", url: rolePage, check: roleCandidates},
  {server: "cn", url: PAGE_URL, check: weaponCandidates}
];

async function printReview(sources) {
  const checked = await Promise.allSettled(sources.map(source => source.check()));
  const report = {
    checkedAt: new Date().toISOString(),
    status: "待人工確認",
    sources: checked.map((result, index) => ({
      server: sources[index].server,
      url: sources[index].url,
      ...(result.status === "fulfilled" ? {candidates: result.value} : {error: result.reason.message})
    }))
  };
  console.log(JSON.stringify(report, null, 2));
  if (checked.some(result => result.status === "rejected")) process.exitCode = 1;
}

module.exports = {cnSources, downloadText, printReview};

if (require.main === module) printReview(cnSources);
