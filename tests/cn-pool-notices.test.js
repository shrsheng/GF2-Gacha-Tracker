
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {noticesPage, enrichNotices, parseVersion, readSchedule, previewEvidence, reviewPreviews} = require("../tools/cn-pool-notices");
const {planUpdate} = require("../tools/stage-pool-data-update");
const {noticeCandidates} = require("../tools/check-cn-updates");
const {stageWeapons} = require("../tools/stage-weapon-art");
const {parseWeaponPage, PAGE_URL} = require("../tools/download-weapon-assets");
const catalog = require("../src/pool-catalog");
const base = {calendar: require("./fixtures/pool-catalog-regression.json"),
  signatures: require("../signatureMap.json"), artwork: require("../characterArtMap.json")};
const now = Date.parse("2026-12-15T13:17:00+08:00");
const version = "https://www.taptap.cn/moment/881634974992697998";
const poster = "https://www.taptap.cn/moment/881544319788386321";
const announcement = [
  "<p>维护时间：2026年12月15日09:00~12:00</p>",
  "〖定向采购〗与〖军备提升〗，精英人形「莉丝贝特」与精英武器「告死鸟」、",
  "精英人形「針」与精英武器「天鵝之死」、精英人形「威瑪西娜」与精英武器「6P71」、精英人形「埃芙」与精英武器「6P33」。",
  "〖自选采购·人形〗与〖自选采购·军备〗，限定精英人形「貝絲蒂」、「夏安」及限定精英武器「告死禮讚」、「夜行豆蔻」中自选。"
].join("");
const text = "12月15日维护后将限时开启活动，限定精英人形「莉丝贝特」";
const dates = "定向采购 2026年12月15日版本更新后～2027年1月5日 08:59\n自选采购 2026年12月15日维护后~2027年1月26日08:59";

async function review(ocr, override, calendar) {
  const candidates = await enrichNotices([
    {title:"12月15日版本更新公告", sourceUrl:version}, {title:"限时活动预告", sourceUrl:poster}
  ], async url => url === version ? announcement : text, override, name => name, async () => [ocr], calendar);
  return {sources:[{server:"cn", url:noticesPage, candidates}]};
}

async function testPreviewReview() {
  const calendar = structuredClone(base.calendar);
  calendar.entries = [{server:"cn", start:"2026-12-15", doll:"莉絲貝特", weapon:"告死鳥",
    startsAt:"2026-12-15T12:00:00+08:00", endsAt:"2027-01-05T09:00:00+08:00"}];
  calendar.forecastData.cnDebuts = [{doll:"莉絲貝特",start:"2026-12-15",source:"「天命終軌」前瞻",sourceUrl:version},
    {doll:"江小愛",start:"2027-01-05",sourceUrl:poster}];
  const weapons = require("../weaponArtMap.json");
  const collect = async (title,body,id) => {
    const n = {title,sourceUrl:"https://www.taptap.cn/moment/" + id,preview:true};
    await previewEvidence(n, async () => '<meta property="bytedance:published_time" content="2026-12-12T18:00:00+08:00">' + body,
      name => name);
    return n;
  };
  const rerun = await collect("✦角色复刻 · 莉絲貝特✦","12月15日维护后精英人形【莉絲貝特】限时开启【定向采购】",1);
  const weapon = await collect("精英武器【告死鳥】情报","告死鳥",2);
  const theme = await collect("主题活动开启预告","版本【天命終軌】12月15日维护后",3);
  const pending = await collect("火力人形【江小愛】介绍","江小愛",4);
  pending.publishedAt = "2026-12-30T12:00:00+08:00";
  function check(candidates, artwork = base.artwork) {
    const report = {sources:[{server:"cn",url:noticesPage,candidates}]};
    const manual = candidates.map(n=>({item:"陸服預告",reason:n.title,source:n.sourceUrl}));
    const resolved = reviewPreviews(report,{calendar,signatures:base.signatures,manual},artwork,weapons);
    return {manual,resolved};
  }
  const initial = check([rerun,weapon,theme,pending,pending]);
  assert.equal(initial.resolved.length,3);
  assert.deepEqual(initial.manual.map(x=>x.source),[pending.sourceUrl]);
  assert.deepEqual(check([]).manual.map(x=>x.item),["江小愛"]);
  const incomplete = structuredClone(base.artwork);
  delete incomplete.profiles.roles[1090];
  assert.equal(check([rerun],incomplete).resolved.length,0);
  for (const notice of [{...rerun,warning:"來源異常"},{...rerun,publishedAt:undefined},
    {...rerun,publishedAt:"2027-12-12T12:00:00+08:00"},
    {...rerun,evidence:{...rerun.evidence,date:"01-05"}}]) {
    assert.ok(check([notice]).manual.some(x=>x.source===notice.sourceUrl));
  }
}

async function test() {
  await testPreviewReview();
  const link = (id,title) => '<a href="/moment/' + id + '"><span class="moment-article__summary--title">' + title + '</span></a>';
  const pages = [link(10,"壁纸"), link(11,"✦角色复刻 · 针✦"), link(12,"12月15日版本更新公告"),
    link(13,"限时活动预告"), link(11,"✦角色复刻 · 针✦"), ""];
  const candidates = await noticeCandidates(async url => {
    if (url.endsWith("/12")) return announcement;
    if (url.endsWith("/13")) return text + dates;
    return pages[Number(new URL(url).searchParams.get("page") || 1) - 1];
  }, name => name, "");
  assert.equal(candidates.filter(row => row.preview).length, 1);
  const proposal = planUpdate({sources:[{server:"cn", url:noticesPage, candidates}]}, base, now);
  assert.ok(proposal.manual.some(row => row.item === "陸服預告" && row.reason === "✦角色复刻 · 针✦"));
  assert.equal(proposal.rows.length, 4);
  assert.equal(candidates.find(row => row.pool).pool.featured, "2027-01-05T08:59:00+08:00");
  assert.ok(candidates.some(row => row.warning?.includes("第 6 頁")));
  const actualMarkup = '<div class="tap-rich-content__row tap-rich-content__row-paragraph">'
    + announcement.replaceAll("〖", "【").replaceAll("〗", "】") + '</div>';
  assert.deepEqual(parseVersion(actualMarkup, name => name), parseVersion(announcement, name => name));
  const posterText = dates.split("\n")[0] + " 本【定向采购】不加入【常规采购]。"
    + "活动时间 2026年12月15日 版本更新后~2027年1月26日 08:59 在【自选采购.人形】首次获得";
  assert.deepEqual(readSchedule(posterText, "2026-12-15").map(r => r.kind), ["featured","selection"]);
  const shortDates = planUpdate(await review(dates.replace(/20[0-9]{2}年/g, "")), base, now);
  assert.equal(shortDates.rows[0].endsAt, "2027-01-05T09:00:00+08:00");
  const report = await review(dates);
  const update = planUpdate(report, base, now);
  assert.deepEqual(update.manual, []);
  assert.deepEqual(update.rows.map(row => row.doll), ["莉絲貝特","針","威瑪西娜","埃芙"]);
  assert.equal(update.selections.length, 1);
  assert.equal(update.rows[0].endsAt, "2027-01-05T09:00:00+08:00");
  assert.equal(update.selections[0].endsAt, "2027-01-26T09:00:00+08:00");
  const again = planUpdate(report, {...base, calendar:update.calendar}, now);
  assert.deepEqual(again.rows, []);
  assert.deepEqual(again.selections, []);
  const incomplete = planUpdate(await review(dates.split("\n")[0]), base, now);
  assert.equal(incomplete.manual.length, 1);
  assert.equal(incomplete.selections.length, 0);
  assert.equal(planUpdate(await review(dates, "", incomplete.calendar),
    {...base, calendar:incomplete.calendar}, now).selections.length, 1);
  const unresolved = planUpdate(await review(""), base, now);
  assert.equal(unresolved.rows.length, 0);
  assert.equal(unresolved.manual.length, 2);
  const corrected = planUpdate(await review("", "2026-12-15,2027-01-05,2027-01-26"), base, now);
  assert.equal(corrected.rows.length, 4);
  assert.equal(corrected.selections.length, 1);
  await assert.rejects(review("", "2026-12-16,2027-01-05"), /找不到/);
  const mismatch = planUpdate(report, {...base, signatures:{...base.signatures, 針:"其他"}}, now);
  assert.equal(mismatch.rows.length, 0);
  const model = catalog.buildCatalog(require("../poolCatalog.json"));
  const states = time => catalog.timelinePeriods(model, {region:"cn"}, Date.parse(time + "+08:00"))
    .filter(period => period.start === "2026-12-15")
    .map(period => [period.selection ? "selection" : "featured", period.status]).sort().map(pair => pair[1]);
  assert.deepEqual(states("2026-12-15T11:59:59"), ["upcoming", "upcoming"]);
  assert.deepEqual(states("2026-12-15T12:00:00"), ["active", "active"]);
  assert.deepEqual(states("2027-01-05T08:59:59"), ["active", "active"]);
  assert.deepEqual(states("2027-01-05T09:00:00"), ["ended", "active"]);
  assert.deepEqual(states("2027-01-26T09:00:00"), ["ended", "ended"]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"gf2-weapon-"));
  const fetch = global.fetch;
  try {
    fs.mkdirSync(path.join(dir,"assets/weapons"),{recursive:true});
    const [entry] = parseWeaponPage('<a href="/weapon/Weapon_Test_5"><img src="/img/Weapon_Test_5_1024.png"><div>測試</div></a>');
    const candidate = {id:entry.id, name:entry.sourceName, url:new URL(entry.source,PAGE_URL).href};
    const feed = {sources:[{server:"cn",url:PAGE_URL,candidates:[candidate]}]};
    const plan = {signatures:{人形:"測試"},manual:[]};
    const weapons = {weapons:{}};
    global.fetch = async () => new Response(fs.readFileSync(path.join(__dirname,"../assets/roles/displays/official-1082.png")));
    assert.deepEqual(await stageWeapons(dir, feed, plan, weapons), ["assets/weapons/Weapon_Test_5.webp"]);
    assert.deepEqual(await stageWeapons(dir, feed, plan, weapons), []);
    assert.equal(weapons.weapons["測試"], "../assets/weapons/Weapon_Test_5.webp");
  } finally {
    global.fetch = fetch;
    fs.rmSync(dir, {recursive:true,force:true});
  }
  console.log("CN pool notice, weapon artwork, rerun, selection, date boundaries and retry tests passed");
}

test().catch(error => { console.error(error); process.exitCode = 1; });
