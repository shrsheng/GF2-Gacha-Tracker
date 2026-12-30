const {parseLatestRoles, inspectSize} = require("./update-cn-role-assets");
const calendar = require("../poolCatalog.json");
const characterArt = require("../characterArtMap.json");
const weaponArt = require("../weaponArtMap.json");

const {noticesPage, enrichNotices, traditional, isVersion, isPoster, previewEvidence} = require("./cn-pool-notices");
const {parseWeaponPage, traditionalNames, PAGE_URL} = require("./download-weapon-assets");
const rolePage = "https://gf2.sunborngame.com/main/roleInfo";
const artHost = "gf2-cn.cdn.sunborngame.com";
const noticePages = 6;

async function downloadText(url) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, {signal: AbortSignal.timeout(20_000)});
      if (response.ok) return await response.text();
      throw new Error("HTTP " + response.status);
    } catch (error) {
      if (attempt || /^HTTP 4(?!08|29)/.test(error.message)) throw error;
      await new Promise(resolve => setTimeout(resolve, 1200));
    }
  }
}

function sourceKey(url) {
  const match = /^https:\/\/www\.taptap\.cn\/moment\/(\d+)/.exec(url || "");
  return match ? match[1] : null;
}

function noticeLinks(html, linked) {
  const posts = /<a\b[^>]*\bhref=["'](?:https:\/\/www\.taptap\.cn)?\/moment\/(\d+)(?:[?#/][^"']*)?["'][^>]*>([\s\S]*?)<\/a>/gi;
  const candidates = [];
  let titles = 0;
  for (const [, id, body] of html.matchAll(posts)) {
    const heading = /<span\b[^>]*class=["'][^"']*moment-article__summary--title[^"']*["'][^>]*>([\s\S]*?)<\/span>/i.exec(body);
    if (!heading) continue;
    const title = heading[1].replace(/<[^>]*>/g, "").trim();
    if (!title) continue;
    titles++;
    const snippet = body.replace(/<[^>]*>|\s|&nbsp;/g, "").slice(0, 350);
    const sourceUrl = "https://www.taptap.cn/moment/" + id;
    if (isVersion(title) || isPoster(title)) {
      const preview = isPoster(title) && /定向采购|军备提升|自选采购|重逢采购/.test(snippet);
      candidates.push({title, sourceUrl, ...(preview && !linked.has(id) ? {preview:true} : {})});
    } else if (!linked.has(id) && (/版本.*公告|精英人形|精英武器|(?:火力|支援|尖兵|防卫)人形|复刻|前瞻特别节目/.test(title)
        || /定向采购|军备提升|自选采购|重逢采购|全新(?:角色|人形|精英武器)/.test(snippet))) {
      candidates.push({title, sourceUrl, preview:true});
    }
  }
  if (!titles) throw new Error("無法識別陸服公告格式");
  return candidates;
}

async function noticeCandidates(read = downloadText, convert = traditional, override = process.env.CN_DATES) {
  const linked = new Set([
    ...calendar.entries.map(entry => entry.source),
    ...calendar.selections.map(entry => entry.sourceUrl),
    ...calendar.entries.map(entry => entry.endSourceUrl),
    ...calendar.selections.map(entry => entry.endSourceUrl),
    ...(calendar.forecastData.cnDebuts || []).map(entry => entry.sourceUrl),
    ...Object.values(characterArt.catalogPreviews || {}).map(entry => entry.source),
    ...Object.values(weaponArt.catalogPreviews || {}).map(entry => entry.source)
  ].map(sourceKey));
  const notices = new Map();
  const warnings = [];
  // Anniversary posts can push a bulletin and its poster several pages apart.
  for (let page = 1; page <= noticePages; page++) {
    const url = page === 1 ? noticesPage : noticesPage + "&page=" + page;
    try {
      for (const notice of noticeLinks(await read(url), linked)) {
        notices.set(notice.sourceUrl, notice);
      }
    } catch (error) {
      warnings.push({sourceUrl:url, warning:"陸服公告第 " + page + " 頁讀取失敗：" + error.message});
    }
  }
  if (warnings.length === noticePages) throw new Error(warnings[0].warning);
  const enriched = await enrichNotices([...notices.values()], read, override, convert, undefined, calendar);
  // Bound requests within the workflow timeout. Unchecked previews stay visible.
  const previews = enriched.filter(n => n.preview && !n.warning).slice(0, 20);
  for (let i = 0; i < previews.length; i += 4) {
    await Promise.all(previews.slice(i, i + 4).map(async notice => {
      try {
        await previewEvidence(notice, read, convert);
      } catch {
        notice.warning = "預告原文或名稱無法核對，保留待確認";
      }
    }));
  }
  return [...enriched, ...warnings];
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
      ...(sources[index].manual ? {manual:true} : {}),
      ...(result.status === "fulfilled" ? {candidates: result.value} : {error: result.reason.message})
    }))
  };
  console.log(JSON.stringify(report, null, 2));
  for (const source of report.sources) {
    if (source.error) console.error("::warning::" + source.url + " " + source.error);
  }
  if (checked.every(result => result.status === "rejected")
      || (process.env.CN_DATES && report.sources.some(s => s.url === noticesPage && s.error))) process.exitCode = 1;
}

module.exports = {cnSources, downloadText, printReview, noticeCandidates};

if (require.main === module) printReview(cnSources);
