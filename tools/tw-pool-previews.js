const facebook = "https://www.facebook.com/EXILIUMTW";
const channel = "UCQ77BFve8HwbVSPcQIyOJYg";
const youtube = "https://www.youtube.com/feeds/videos.xml?channel_id=" + channel;
const fbPost = /^https:\/\/www\.facebook\.com\/EXILIUMTW\/posts\/[\w-]+$/i;
const video = /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/;
const day = 86400000;
const localDate = time => new Date(time + 8 * 3600000).toISOString().slice(0,10);

function preview(text, sourceUrl, published, now) {
  if (!Number.isFinite(published) || published > now || now - published > 21 * day) return [];
  const broadcast = /(?:全新|新)人形\s*[「【〖]([^」】〗]+)[」】〗]/.exec(text);
  const title = /人形\s*(?:PV|介紹|情報|檔案|預告|登場)\s*[|｜·：:]\s*[「【〖]?([\p{L}\p{N}·・'-]+)/iu.exec(text);
  const intro = /(?:精英|限定)人形\s*[「【〖]([^」】〗]+)[」】〗]\s*(?:載入|即將登場|即將加入|登場)/.exec(text);
  const match = broadcast || title || intro;
  if (!match || (!broadcast && /復刻|外觀|衣裝|造型|時裝|重逢採購|自選採購/.test(text))) return [];
  const doll = match[1].trim();
  const result = {doll, sourceUrl, publishedAt:new Date(published).toISOString()};
  // A PV upload date is not a release date. Require an explicit debut or pickup.
  const sentence = text.split(/[。！？\n]/).find(line => line.includes(match[0])) || "";
  const dates = [...sentence.matchAll(/(?:(20\d\d)[年/])?(\d{1,2})[月/](\d{1,2})日?\s*(?:維護後|更新後)?\s*(?:正式|限時)?(?:登場|開啟定向採購)/g)];
  if (dates.length === 1) {
    const [, year, month, date] = dates[0];
    const today = localDate(published);
    const y = year || Number(today.slice(0,4)) + Number(today.slice(5,7) === "12" && Number(month) === 1);
    const start = [y, month.padStart(2,"0"), date.padStart(2,"0")].join("-");
    if (start >= today && start <= localDate(published + 45 * day)
        && Number.isFinite(Date.parse(start)) && localDate(Date.parse(start)) === start) result.start = start;
  }
  return [result];
}

function youtubePreviews(xml, now = Date.now()) {
  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)];
  if (!entries.length || !xml.includes("<yt:channelId>" + channel + "</yt:channelId>")) {
    throw new Error("無法確認官方 YouTube 頻道");
  }
  return entries.flatMap(([, entry]) => {
    const field = key => new RegExp("<" + key + ">([\\s\\S]*?)</" + key + ">").exec(entry)?.[1] || "";
    const url = "https://www.youtube.com/watch?v=" + field("yt:videoId");
    if (!video.test(url) || field("yt:channelId") !== channel || !/人形\s*PV|艾莫號廣播/i.test(field("title"))) return [];
    return preview(field("title") + "\n" + field("media:description"), url, Date.parse(field("published")), now);
  });
}

function facebookPreviews(html, now = Date.now()) {
  const posts = new Map();
  function visit(node) {
    if (!node || typeof node !== "object") return;
    if (node.__typename === "Story") {
      const sections = node.comet_sections;
      const story = sections?.content?.story;
      const metadata = sections?.context_layout?.story?.comet_sections?.metadata;
      const timestamp = metadata?.find?.(item => item?.story?.creation_time)?.story;
      const url = String(node.url || node.permalink_url || timestamp?.url || "").split("?")[0];
      const message = node.message?.text || story?.message?.text || story?.comet_sections?.message?.story?.message?.text;
      const created = node.creation_time || timestamp?.creation_time;
      if (fbPost.test(url) && typeof message === "string" && created) {
        posts.set(url, preview(message, url, Number(created) * 1000, now));
      }
    }
    for (const child of Object.values(node)) visit(child);
  }
  // Only use public posts with an EXILIUMTW permalink, never comments or shared text.
  for (const [, body] of html.matchAll(/<script\b[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    if (!body.includes("Story")) continue;
    let json;
    try { json = JSON.parse(body); } catch { continue; }
    visit(json);
  }
  if (!posts.size) throw new Error("Facebook 未提供可核對的公開貼文");
  const candidates = [...posts.values()].flat();
  if (posts.size === 1) candidates.push({warning:"Facebook 只讀到一篇公開貼文，可能缺少預告"});
  return candidates;
}

function previewSources(read, pasted = process.env.TW_PREVIEW, now = Date.now()) {
  const sources = [
    {server:"hao-asia", url:facebook, check:async () => facebookPreviews(await read(facebook), now)},
    {server:"hao-asia", url:youtube, check:async () => youtubePreviews(await read(youtube), now)}
  ];
  if (pasted?.trim()) {
    const items = preview(pasted, facebook, now, now);
    if (!items.length) throw new Error("tw_preview 未找到新人形名稱，請貼上含新人形「名稱」的公告原文");
    sources.push({server:"hao-asia", url:facebook, manual:true, check:async () => items});
  }
  return sources;
}

function stagePreviews(report, calendar, now, manual) {
  const {announcements, cnDebuts = [], standardOnly = []} = calendar.forecastData;
  const known = new Set([...calendar.entries.filter(row => row.server === "cn"), ...cnDebuts].map(row => row.doll));
  const released = new Set(calendar.entries.filter(row => row.server === "intl").map(row => row.doll));
  const pending = new Map();
  for (const source of report.sources) {
    if (source.server !== "hao-asia" || ![facebook,youtube].includes(source.url)) continue;
    const label = source.url === facebook ? "Facebook" : "YouTube";
    for (const item of source.candidates || []) {
      if (item.warning) {
        manual.push({item:label, source:source.url, reason:item.warning});
        continue;
      }
      if (!(source.url === facebook ? fbPost : video).test(item.sourceUrl)
          && !(source.manual && source.url === facebook && item.sourceUrl === facebook)) continue;
      const doll = Object.hasOwn(calendar.aliases || {}, item.doll) ? calendar.aliases[item.doll] : item.doll;
      if (released.has(doll) || standardOnly.includes(doll)) continue;
      if (!known.has(doll)) {
        manual.push({item:doll, source:item.sourceUrl, reason:"人形名稱待核對"});
        continue;
      }
      const entry = {doll, source:"台港澳官方 " + label, sourceUrl:item.sourceUrl};
      if (item.start && item.start >= localDate(now) && item.start <= localDate(now + 45 * day)) entry.start = item.start;
      const previous = pending.get(doll);
      if (!previous || (entry.start && !previous.start)) pending.set(doll, entry);
      else if (entry.start && previous.start !== entry.start) previous.conflict = true;
    }
  }
  const changes = [];
  for (const entry of pending.values()) {
    const {doll, ...info} = entry;
    const current = announcements[doll];
    if (info.conflict || (current && info.start && current.start !== info.start)) {
      manual.push({item:doll, source:info.sourceUrl, reason:"官方登場日期有衝突"});
      continue;
    }
    if (current) continue;
    if (info.start) {
      announcements[doll] = info;
      if (calendar.forecastData.previews) delete calendar.forecastData.previews[doll];
    } else {
      const previews = calendar.forecastData.previews ??= {};
      if (Object.hasOwn(previews, doll)) continue;
      previews[doll] = info;
    }
    changes.push(entry);
  }
  return changes;
}

module.exports = {previewSources, stagePreviews};
