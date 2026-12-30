
const {traditionalNames} = require("./download-weapon-assets");
const {spawnSync} = require("node:child_process");

const noticesPage = "https://www.taptap.cn/app/190930/topic?type=official";
const official = /^https:\/\/www\.taptap\.cn\/moment\/\d+$/;
const isVersion = title => /(?:版本|维护|停机)(?:维护)?更新公告/.test(title);
const isPoster = title => /限时活动预告|(?:定向|自选|重逢)采购预告|军备提升预告/.test(title);
const pad = n => String(n).padStart(2, "0");
const isoDay = (y, m, d) => [y, pad(m), pad(d)].join("-");
const localIso = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 19) + "+08:00";
const nameList = part => Array.from(part.matchAll(/「([^」]+)」/g), match => match[1]);

function traditional(text) {
  if (!text) return text;
  if (Object.hasOwn(traditionalNames, text)) return traditionalNames[text];
  const result = spawnSync("opencc", ["-c", "s2t.json"], {input: text, encoding: "utf8"});
  if (result.status !== 0) throw new Error("陸服名稱轉換需要 OpenCC");
  return result.stdout.trim();
}

function articleText(html) {
  const rows = [...html.matchAll(/<div\b[^>]*class="tap-rich-content__row\b[^"]*"[^>]*>([\s\S]*?)<\/div>/gi)];
  if (rows.length) html = rows.map(row => row[1]).join("");
  return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replaceAll("【","〖").replaceAll("】","〗")
    .replace(/<[^>]*>|&nbsp;|&#160;|\s/g, "").replaceAll("：", ":").replaceAll("～", "~");
}

// Keep the original preview in the report. Only suppress reminders with positive
// evidence for this particular opening, not just a previously seen doll name.
async function previewEvidence(notice, read, convert) {
  const title = notice.title;
  const rerun = /角色复刻\s*·\s*([^✦]+)✦?$/.exec(title);
  const named = /(?:精英武器|(?:精英|火力|支援|尖兵|防卫)人形)[【「]([^】」]+)[】」]/.exec(title);
  const event = /主题活动开启预告|前瞻特别节目/.test(title);
  if (!rerun && !named && !event) return;
  const html = await read(notice.sourceUrl);
  const published = /property="bytedance:published_time" content="([^"]+)"/.exec(html)?.[1];
  if (!Number.isFinite(Date.parse(published))) return;
  notice.publishedAt = published;
  const body = articleText(html);
  const opening = /(\d{1,2})月(\d{1,2})日(?:版本)?(?:维护|更新)后/.exec(body);
  const date = opening && pad(opening[1]) + "-" + pad(opening[2]);
  if (rerun) {
    const doll = rerun[1].trim();
    if (date && body.includes(opening[0] + "精英人形〖" + doll + "〗限时开启〖定向采购〗")) {
      notice.evidence = {kind:"rerun", name:convert(doll), date};
    }
  } else if (named && body.includes(named[1])) {
    notice.evidence = {kind:title.includes("精英武器") ? "weapon" : "doll", name:convert(named[1]), date};
  } else if (event) {
    const theme = /版本[〖「]([^〗」]+)[〗」]/.exec(body)?.[1];
    if (theme && (date || title.includes("前瞻特别节目"))) {
      notice.evidence = {kind:"event", name:convert(theme), date};
    }
  }
}

function reviewPreviews(report, plan, artwork, weapons) {
  const {calendar, signatures, manual} = plan;
  const debuts = calendar.forecastData.cnDebuts || [];
  const rows = calendar.entries.filter(row => row.server === "cn");
  const covered = row => {
    const art = artwork.roles[row.doll];
    const profile = artwork.profiles?.roles?.[art?.officialId];
    return row.startsAt && Date.parse(row.endsAt) > Date.parse(row.startsAt)
      && row.weapon && signatures[row.doll] === row.weapon
      && weapons.weapons[row.weapon]?.startsWith("../assets/weapons/")
      && art?.head && art.display && art.illustration && profile?.name === row.doll
      && artwork.profiles.teams[profile.team]?.logo && artwork.profiles.professions[profile.profession]?.icon;
  };
  const resolved = [], tracking = new Set();
  for (const source of report.sources) {
    if (source.server !== "cn" || source.url !== noticesPage || source.error) continue;
    for (const n of source.candidates || []) {
      if (!n.preview || !official.test(n.sourceUrl) || n.warning || !n.evidence ||
          !Number.isFinite(Date.parse(n.publishedAt))) continue;
      const {kind, name, date} = n.evidence;
      const canonical = Object.hasOwn(calendar.aliases || {}, name) ? calendar.aliases[name] : name;
      const publishedDay = localIso(Date.parse(n.publishedAt)).slice(0, 10);
      const near = start => {
        const delta = Date.parse(start) - Date.parse(publishedDay);
        return delta >= -7 * 86400000 && delta <= 21 * 86400000 && (!date || start.slice(5) === date);
      };
      let done = false;
      if (kind === "event") {
        // A recorded version preview is separate from each pending debut.
        done = debuts.some(d => d.source?.includes("「" + canonical + "」") && near(d.start)
          && rows.some(row => row.start === d.start && row.doll === d.doll && covered(row)));
      } else {
        const matches = rows.filter(row => near(row.start)
          && (kind === "weapon" ? row.weapon : row.doll) === canonical);
        done = matches.length === 1 && covered(matches[0]) && (kind === "rerun" ? !!date :
          debuts.some(d => d.start === matches[0].start && d.doll === matches[0].doll));
        if (!done && kind === "doll") {
          for (const d of debuts) if (d.doll === canonical && near(d.start)) tracking.add(d);
        }
      }
      if (done) resolved.push({title:n.title, source:n.sourceUrl});
    }
  }
  const links = new Set(resolved.map(n => n.source));
  const unique = new Map();
  for (const item of manual) {
    if (item.item === "陸服預告" && links.has(item.source)) continue;
    unique.set(JSON.stringify([item.item, item.source, item.reason]), item);
  }
  for (const d of debuts) {
    if (!d.sourceUrl || tracking.has(d) || rows.some(row => row.start === d.start && row.doll === d.doll && covered(row))) continue;
    unique.set(d.doll + d.start, {item:d.doll, source:d.sourceUrl, reason:d.start + " 前瞻的正式時程、專武或角色資料尚未齊全"});
  }
  manual.splice(0, manual.length, ...unique.values());
  return resolved;
}

function parseVersion(html, convert = traditional) {
  const text = articleText(html);
  const maint = /维护时间:(20\d\d)年(\d{1,2})月(\d{1,2})日\d{1,2}:\d\d[~至—-](\d{1,2}):(\d\d)/.exec(text);
  const featured = /〖定向采购〗(?:与|及|、|&(?:amp;)?)〖军备提升〗([^。■]+)/.exec(text)?.[1];
  if (!featured) return null;
  if (!maint) return {warning: "查不到維護時間，請核對公告"};
  const start = isoDay(...maint.slice(1,4));
  const startsAt = start + "T" + pad(maint[4]) + ":" + maint[5] + ":00+08:00";
  const names = Array.from(featured.matchAll(/精英人形「([^」]+)」(?:与|及|和)(?:限定)?精英武器「([^」]+)」/g));
  if (!names.length || nameList(featured).length !== names.length * 2) {
    return {warning: "定向採購與軍備提升配對不完整"};
  }
  const pairs = names.map(([, doll, weapon]) => ({doll: convert(doll), weapon: convert(weapon)}));
  const result = {start, startsAt, pairs, first: names[0][1]};
  const selection = /〖(自选|重逢)采购·人形〗与〖\1采购·军备〗[^。■]*?精英人形([^。■]*?)及限定精英武器([^。■]*?)中自选/.exec(text);
  if (selection) {
    result.selection = {title: selection[1] === "自选" ? "自選採購" : "重逢採購",
      dolls: nameList(selection[2]).map(convert), weapons: nameList(selection[3]).map(convert)};
  } else if (/〖(自选|重逢)采购/.test(text)) {
    result.selectionWarning = "請核對自選或重逢採購名單";
  }
  return result;
}

// A poster can show both periods. Only accept an end time next to an identified
// procurement heading and the same start date as the maintenance bulletin.
function readSchedule(text, start) {
  const compact = articleText(text).replace(/[./](?=\d)/g, "-");
  const ranges = /(?:(20\d\d)[年-])?(\d{1,2})[月-](\d{1,2})日?(?:版本)?(?:更新|维护)后[~至—-](?:(20\d\d)[年-])?(\d{1,2})[月-](\d{1,2})日?(\d{1,2}):(\d\d)/g;
  const periods = [];
  let from = 0;
  const matches = [...compact.matchAll(ranges)];
  for (const [index, match] of matches.entries()) {
    const section = compact.slice(from, match.index);
    from = match.index + match[0].length;
    const year = Number(start.slice(0, 4));
    if (isoDay(match[1] || year, match[2], match[3]) !== start) continue;
    // The preceding card's fine print can mention a different pool.
    // Prefer the current heading; if OCR lost it, check this card's own rules.
    const title = section.split(/常规采购[〗\]]?/).at(-1);
    const rules = compact.slice(from, matches[index + 1]?.index);
    const label = [...title.matchAll(/定向采购|军备提升|自选采购|重逢采购/g)].at(-1)?.[0]
      || rules.match(/(?:在|本|与)〖?(定向采购|军备提升|自选采购|重逢采购)/)?.[1];
    if (!label) continue;
    const endYear = match[4] || (Number(match[5]) < Number(match[2]) ? year + 1 : year);
    const end = isoDay(endYear, match[5], match[6]);
    periods.push({kind: /自选|重逢/.test(label) ? "selection" : "featured",
      until: end + "T" + pad(match[7]) + ":" + match[8] + ":00+08:00"});
  }
  return periods;
}

async function posterText(html) {
  const urls = new Set();
  const images = html.matchAll(/tap-rich-content__tap-image[^>]*>\s*(<img\b[^>]+>)/gi);
  for (const [, tag] of images) {
    const url = tag.match(/https:\/\/img\d+-tc\.tapimg\.com\/moment\/etag\/[a-zA-Z0-9_.\/-]+/)?.[0];
    if (url) urls.add(url);
  }
  const texts = [];
  for (const url of [...urls].slice(0, 4)) {
    const response = await fetch(url, {redirect: "error", signal: AbortSignal.timeout(15000)});
    if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) continue;
    const input = Buffer.from(await response.arrayBuffer());
    if (input.length > 15 * 1024 * 1024) continue;
    const ocr = spawnSync("tesseract", ["stdin", "stdout", "-l", "chi_sim+eng", "--psm", "11"],
      {input, encoding:"utf8", timeout: 35000});
    if (ocr.status === 0) texts.push(ocr.stdout);
  }
  return texts;
}

async function enrichNotices(notices, downloadText, override = "", convert = traditional, ocr = posterText, calendar) {
  const dates = override.trim().split(",").map(date => date.trim());
  if (override && !/^\d{4}-\d\d-\d\d(,\d{4}-\d\d-\d\d){1,2}$/.test(dates.join(","))) {
    throw new Error("請輸入開池日、定向結束日及選填的自選結束日，格式 YYYY-MM-DD，以半形逗號分隔");
  }
  const posters = notices.filter(item => isPoster(item.title));
  const pages = new Map();
  for (const notice of notices.filter(item => isVersion(item.title))) {
    let html;
    try {
      html = await downloadText(notice.sourceUrl);
    } catch {
      notice.warning = "版本公告讀取失敗，請重試";
      continue;
    }
    const pool = parseVersion(html, convert);
    if (!pool) {
      notice.warning = "版本公告中未辨識到定向採購，請核對是否開池";
      continue;
    }
    if (pool.warning) {
      notice.warning = pool.warning;
      continue;
    }
    const known = calendar?.entries.filter(row => row.server === "cn" && row.source === notice.sourceUrl);
    const existingChoice = calendar?.selections.find(row => row.server === "cn" && row.sourceUrl === notice.sourceUrl);
    if (dates[0] !== pool.start && known?.length === pool.pairs.length
        && known.every(row => row.startsAt === pool.startsAt && row.endsAt)
        && pool.pairs.every(pair => known.some(row => row.doll === pair.doll && row.weapon === pair.weapon))
        && (!pool.selection || (existingChoice?.startsAt === pool.startsAt && existingChoice.endsAt
          && existingChoice.dolls.join() === pool.selection.dolls.join()
          && existingChoice.weapons.join() === pool.selection.weapons.join())) && !pool.selectionWarning) continue;
    notice.pool = pool;
    const periods = readSchedule(html, pool.start);
    // Retry just the missing part when a previous PR included only one pool.
    if (known?.[0]?.endsAt) periods.push({kind:"featured", until:localIso(Date.parse(known[0].endsAt) - 60000)});
    if (existingChoice?.endsAt) periods.push({kind:"selection", until:localIso(Date.parse(existingChoice.endsAt) - 60000)});
    const [, month, day] = pool.start.split("-").map(Number);
    if (dates[0] === pool.start) {
      pool.featured = dates[1] + "T08:59:00+08:00";
      if (dates[2]) pool.selectionEnd = dates[2] + "T08:59:00+08:00";
      pool.timing = "人工核對";
      continue;
    }
    const opening = new RegExp("(?:^|[^0-9])0?" + month + "月0?" + day + "日(?:版本)?(?:维护|更新)后");
    for (const poster of posters) {
      let page;
      try {
        if (!pages.has(poster.sourceUrl)) pages.set(poster.sourceUrl, downloadText(poster.sourceUrl));
        page = await pages.get(poster.sourceUrl);
      } catch {
        notice.warning = "活動預告讀取失敗，請核對截止時間";
        continue;
      }
      const text = articleText(page);
      if (!opening.test(text) || !text.includes("「" + pool.first + "」")) continue;
      delete poster.preview;
      pool.poster = poster.sourceUrl;
      periods.push(...readSchedule(page, pool.start));
      if (!periods.some(entry => entry.kind === "featured") ||
          (pool.selection && !periods.some(entry => entry.kind === "selection"))) {
        try {
          for (const line of await ocr(page)) periods.push(...readSchedule(line, pool.start));
        } catch {
          notice.warning = "讀取活動海報失敗，請核對截止時間";
        }
      }
      break;
    }
    for (const kind of ["featured", "selection"]) {
      const times = new Set(periods.filter(entry => entry.kind === kind).map(entry => entry.until));
      if (times.size === 1) pool[kind === "featured" ? "featured" : "selectionEnd"] = [...times][0];
    }
  }
  if (override && !notices.some(n => n.pool?.start === dates[0])) {
    throw new Error("找不到與指定開池日相符的版本公告");
  }
  return notices;
}

function windowFor(startsAt, until, now) {
  const valid = s => /^20\d\d-\d\d-\d\dT\d\d:\d\d:00\+08:00$/.test(s)
    && Number.isFinite(Date.parse(s)) && localIso(Date.parse(s)) === s;
  if (!valid(startsAt) || !valid(until)) return null;
  const length = Date.parse(until) - Date.parse(startsAt);
  if (length < 86400000 || length > 90 * 86400000 || Date.parse(until) + 60000 <= now) return null;
  return {server:"cn", start:startsAt.slice(0,10), end:until.slice(0,10), startsAt,
    endsAt:localIso(Date.parse(until) + 60000)};
}

function stageCn(report, calendar, signatures, now, manual) {
  const rows = [], selections = [];
  const canonical = value => Object.hasOwn(calendar.aliases || {}, value) ? calendar.aliases[value] : value;
  const validName = value => typeof value === "string" && /^[\p{L}\p{N}·・.'’\- ]{1,40}$/u.test(value)
    && value.trim() === value && !Object.hasOwn(Object.prototype, value);
  const unique = list => list.length && list.every(validName) && new Set(list).size === list.length;
  for (const source of report.sources) {
    if (source.server !== "cn" || source.url !== noticesPage) continue;
    for (const {sourceUrl, pool, warning, preview, title: noticeTitle} of source.candidates || []) {
      if (warning && (sourceUrl === noticesPage || sourceUrl?.startsWith(noticesPage + "&page="))) {
        manual.push({item:"TapTap", source:sourceUrl, reason:warning});
        continue;
      }
      if (!official.test(sourceUrl)) continue;
      if (preview) manual.push({item:"陸服預告", source:sourceUrl, reason:warning ? noticeTitle + " · " + warning : noticeTitle});
      const flag = reason => manual.push({item: pool?.start || "陸服公告", source: sourceUrl, reason});
      if (warning && !preview) flag(warning);
      if (!pool || pool.start !== pool.startsAt?.slice(0, 10)) continue;
      if (pool.selectionWarning) flag(pool.selectionWarning);
      const evidence = official.test(pool.poster) ? {endSourceUrl: pool.poster} : {};
      const pairs = pool.pairs.map(({doll,weapon}) => ({doll: canonical(doll), weapon: canonical(weapon)}));
      const dates = windowFor(pool.startsAt, pool.featured, now);
      const valid = unique(pairs.map(pair => pair.doll)) && unique(pairs.map(pair => pair.weapon))
        && pairs.every(({doll, weapon}) => !Object.hasOwn(signatures,doll) || signatures[doll] === weapon);
      if (!dates || !valid) {
        const list = pairs.map(pair => pair.doll + "／" + pair.weapon).join("、");
        flag(list + (!dates ? " 定向截止時間待核對，可在手動巡檢填寫 cn_dates" : " 人形及專武配對有衝突"));
      } else {
        const existing = calendar.entries.filter(row => row.server === "cn" && row.start === pool.start);
        const conflict = existing.some(row => !pairs.some(pair => pair.doll === row.doll && pair.weapon === row.weapon)
          || row.startsAt !== dates.startsAt || row.endsAt !== dates.endsAt)
          || calendar.entries.some(row => row.server === "cn" && row.start !== pool.start
            && row.start < dates.end && row.end > dates.start && pairs.some(pair => pair.doll === row.doll));
        if (conflict) flag("既有陸服卡池時段或名單不同，請核對");
        else for (const pair of pairs) {
          if (existing.some(row => row.doll === pair.doll)) continue;
          const entry = {...dates, ...pair, source: sourceUrl, ...evidence};
          calendar.entries.push(entry);
          signatures[pair.doll] = pair.weapon;
          rows.push({...entry, action: "新增"});
        }
      }
      if (!pool.selection) continue;
      const choice = windowFor(pool.startsAt, pool.selectionEnd, now);
      const {title} = pool.selection;
      const dolls = pool.selection.dolls.map(canonical), weapons = pool.selection.weapons.map(canonical);
      if (!choice || !["自選採購","重逢採購"].includes(title) || !unique(dolls) || !unique(weapons)
          || dolls.length !== weapons.length || dolls.some(doll => !weapons.includes(signatures[doll]))) {
        flag("自選或重逢名單、專武或截止時間待核對，可在手動巡檢填寫 cn_dates");
        continue;
      }
      const previous = calendar.selections.find(row => row.server === "cn" && row.title === title
        && row.start < choice.end && row.end > choice.start);
      if (previous) {
        if (previous.startsAt !== choice.startsAt || previous.endsAt !== choice.endsAt
          || previous.dolls.join() !== dolls.join() || previous.weapons.join() !== weapons.join()) flag("既有自選時段或名單不同");
        continue;
      }
      const entry = {...choice, title, dolls, weapons, source:"cn-official-announcement", sourceUrl, ...evidence};
      calendar.selections.push(entry);
      selections.push(entry);
    }
  }
  return {rows, selections};
}

module.exports = {noticesPage, traditional, parseVersion, readSchedule, enrichNotices, stageCn, isVersion, isPoster,
  previewEvidence, reviewPreviews};
