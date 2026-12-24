const {cnSources, downloadText, printReview} = require("./check-cn-updates");
const calendar = require("../poolCatalog.json");
const {overlayPoolTable} = require("../src/pool-catalog");
const resolver = require("../src/pool-resolver");
const {previewSources} = require("./tw-pool-previews");

const intSources = [
  {server: "hao-asia", appId: "3308670", lang: "tchinese"},
  {server: "dw-us", appId: "3347400", lang: "english"}
];

function rssText(item, field) {
  const match = new RegExp(`<${field}>([\\s\\S]*?)</${field}>`).exec(item)?.[1] || "";
  const text = match.trim().replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, "$1");
  const entities = {amp:"&", quot:'"', apos:"'", lt:"<", gt:">", nbsp:" "};
  return text.replace(/&(amp|quot|apos|lt|gt|nbsp);/g, (_, entity) => entities[entity]);
}

function steamNotices(xml, source) {
  const prefixes = new RegExp(`^https://steamcommunity\\.com/(?:games|ogg)/${source.appId}/announcements/detail/(\\d+)(?:[?#].*)?$`);
  const notices = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].flatMap(([, item]) => {
    const match = prefixes.exec(rssText(item, "link"));
    const title = rssText(item, "title");
    const publishedAt = Date.parse(rssText(item, "pubDate"));
    if (!match || !title || !Number.isFinite(publishedAt)) return [];
    const sourceUrl = `https://steamcommunity.com/games/${source.appId}/announcements/detail/${match[1]}`;
    const description = rssText(item, "description").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, " ");
    return [{title, sourceUrl, publishedAt: new Date(publishedAt).toISOString(), description}];
  });
  if (!notices.length) throw new Error("無法識別 Steam 官方公告格式");
  return notices;
}

function taiwanWindows(description) {
  const windows = [], choices = [], incomplete = [];
  for (const part of description.split(/■|◆|(?:^|\n)\s*●/)) {
    const section = part.trim();
    const heading = section.split(/[\n▸►]/, 1)[0].trim();
    if (!/定向採購|軍備提升|自選採購|重逢採購/.test(heading)) continue;
    const pair = /^「?([^「」\n]+?)」?\s*定向採購\s*(?:&(?:amp;)?|與|及|、|＋|\+)\s*「([^」]+)」\s*軍備提升/.exec(heading);
    const choice = /^(自選採購|重逢採購)/.exec(heading);
    const dates = /(?:[▸►]\s*(?:活動時間[：:]\s*)?|活動時間[：:]\s*)(\d{4}\/\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2})\s*[~～至–—-]\s*(\d{4}\/\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2})/.exec(section);
    if (dates && (pair || choice)) {
      const period = {displayedStart:dates[1], displayedEnd:dates[2]};
      if (pair) {
        windows.push({...period, doll:pair[1].trim(), weapon:pair[2].trim()});
        continue;
      }
      const lists = /限定精英人形((?:「[^」]+」、?)+)(?:以及|及|和)限定精英武器((?:「[^」]+」、?)+)/.exec(section.replace(/\s/g, ""));
      if (lists) {
        const names = list => Array.from(list.matchAll(/「([^」]+)」/g), match => match[1]);
        choices.push({...period, title:choice[1], dolls:names(lists[1]), weapons:names(lists[2])});
        continue;
      }
    }
    incomplete.push(heading.slice(0, 80));
  }
  return {windows, choices, incomplete};
}

function minutes(value) {
  const match = /^(\d{4})\/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) return NaN;
  const [year, month, date, hour, minute] = match.slice(1).map(part => part.padStart(2, "0"));
  const iso = `${year}-${month}-${date}T${hour}:${minute}:00+08:00`;
  return Date.parse(iso);
}

function matchesTaiwanCalendar(window, entries) {
  const startsAt = minutes(window.displayedStart);
  const endMinute = minutes(window.displayedEnd);
  return entries.some(entry => entry.server === "intl" && (!entry.publisher || entry.publisher === "hao-asia")
    && entry.doll === window.doll && entry.weapon === window.weapon
    && Date.parse(entry.startsAt) === startsAt && Date.parse(entry.endsAt) === endMinute + 60_000);
}

function reviewSteamFeed(xml, source, entries, now = Date.now()) {
  const since = now - 45 * 86_400_000;
  return steamNotices(xml, source)
    .filter(notice => Date.parse(notice.publishedAt) >= since
      && /定向採購|軍備提升|自選採購|重逢採購|人形介紹|人形情報|角色復刻|Targeted Procurement|Military Upgrade|Custom Procurement|Reunion Procurement/i.test(notice.title + "\n" + notice.description))
    .map(({description, ...notice}) => {
      if (source.server !== "hao-asia") return {...notice, status:"核對 Darkwinter 公告"};
      const {windows, choices, incomplete} = taiwanWindows(description);
      const pending = windows.filter(window => !matchesTaiwanCalendar(window, entries));
      if (!windows.length && !choices.length && !incomplete.length) incomplete.push(notice.title);
      return {...notice, status: incomplete.length || choices.length ? "核對公告中的卡池"
        : pending.length ? "卡池時程待確認" : "定向及軍備時段與資料表一致",
        ...(choices.length ? {choices} : {}), ...(incomplete.length ? {incomplete} : {}),
        ...(windows.length ? {featured: windows.length, pending} : {})};
    });
}

if (require.main === module) {
  const published = overlayPoolTable(calendar, require("../poolMap.generated.json"), require("../itemMap.json"),
    require("../signatureMap.json"), resolver);
  const steamSources = intSources.map(source => {
    const url = `https://steamcommunity.com/games/${source.appId}/rss/?l=${source.lang}`;
    return {...source, url, check: async () => reviewSteamFeed(await downloadText(url), source, published.entries)};
  });
  printReview([...cnSources, ...steamSources, ...previewSources(downloadText)]);
}

module.exports = {reviewSteamFeed};
