const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const catalog = require("../src/pool-catalog");
// Keep historical and forecast assertions tied to a fixed release.
const latest = require("./fixtures/pool-catalog-regression.json");
assert.ok(catalog.validateData(require("../poolCatalog.json")));
const data = {...latest, entries: latest.entries.filter(entry => entry.server !== "intl" || entry.start <= latest.forecastData.asOf)};
const resolver = require("../src/pool-resolver");
const table = require("../poolMap.generated.json");
// The forecast and correction scenarios start before the 12/10 Table was available.
const previousTable = {...table, pools: table.pools.filter(pool =>
  pool.startDate == null || pool.startDate < "2026-12-10")};
const history = require("../poolHistory.json");

const model = catalog.buildCatalog(data);
const launch = catalog.filterPeriods(model, {region:"intl", year:"2024", sort:"asc"})[0];
assert.equal(launch.start, "2024-12-05");
assert.equal(launch.end, "2024-12-25");
assert.deepEqual(launch.entries.map(entry => entry.doll).sort(), ["烏爾麗德", "索米"]);
assert.equal(catalog.filterPeriods(model, {region:"cn", sort:"asc"})[0].start, "2023-12-21");
const latestSelection = catalog.filterPeriods(model, {region:"intl", kind:"selection"})[0].selection;
assert.equal(latestSelection.title, "自選採購");
assert.equal(latestSelection.dolls.length, 7);
assert.equal(latestSelection.weapons.length, 7);
assert.ok(catalog.filterPeriods(model, {region:"intl", kind:"selection", query:"緋紅契約"})
  .some(period => period.selection.start === "2026-11-19"));
assert.ok(catalog.filterPeriods(model, {region:"intl", kind:"featured", query:"ots14"})
  .every(period => period.entries.every(entry => entry.doll === "OTs-14")));
assert.equal(catalog.filterPeriods(model, {region:"cn", kind:"selection"})[0].selection.dolls.length, 24);
const chinaSelections = catalog.filterPeriods(model, {region:"cn", kind:"selection"}).map(period => period.selection);
assert.equal(chinaSelections.filter(entry => entry.title === "重逢採購").length, 1);
assert.equal(chinaSelections.filter(entry => entry.title === "自選採購").length, 9);
assert.ok(chinaSelections.every(entry => entry.dolls.length === entry.weapons.length && entry.sourceUrl));
assert.deepEqual(catalog.filterPeriods(model, {region:"intl", kind:"featured"}).find(p => p.start === "2026-10-29")
  .entries.slice(0,2).map(entry => entry.doll), ["芙鈴", "維爾德"]);
assert.equal(catalog.filterPeriods(model, {region:"cn", kind:"featured"}).find(p => p.start === "2026-11-24").entries[0].doll, "卡蘿");
assert.ok(catalog.filterPeriods(model, {region:"future", kind:"selection"}).every(period => period.entries && !period.selection));
assert.ok(model.regions.future.some(entry => entry.doll === "卡蘿"));
assert.ok(model.regions.future.every(entry => !model.regions.intl.some(international => international.doll === entry.doll)));
assert.equal(model.forecast.cycle, 21);
assert.equal(model.forecast.poolDays, 21);
assert.equal(model.forecast.weekday, 4);
assert.equal(model.forecast.weekdayCount, model.forecast.periodCount);
assert.equal(model.forecast.lag, 163);
assert.deepEqual([...model.forecast.forecasts.values()].map(entry => entry.start), [
  "2026-12-10", "2026-12-31", "2027-01-21", "2027-02-11", "2027-03-04", "2027-03-25", "2027-04-15",
  "2027-05-06", "2027-05-27"
]);
assert.deepEqual(model.forecast.forecasts.get("卡蘿"), {
  start: "2027-04-15", earliest: "2027-03-25", latest: "2027-05-06"
});
const kuro = catalog.filterPeriods(model, {region:"future", query:"卡羅", year:"2027"})[0];
assert.equal(kuro.entries[0].weapon, "閾限風暴");
assert.equal(kuro.entries[0].start, "2026-11-24");
assert.equal(kuro.entries[0].end, "2026-12-15");
assert.equal(require("../signatureMap.json")["卡蘿"], kuro.entries[0].weapon);
assert.ok(fs.existsSync(`src/${require("../weaponArtMap.json").weapons[kuro.entries[0].weapon]}`));
assert.equal(catalog.filterPeriods(model, {region:"future", sort:"asc"})[0].entries[0].doll, "阿斯緹亞");
assert.equal(model.forecast.forecasts.get("阿斯緹亞").confirmed, true);
assert.equal(model.forecast.forecasts.get("阿斯緹亞").start, "2026-12-10");
assert.ok(!model.regions.intl.some(entry => entry.doll === "阿斯緹亞"));
const sparse = catalog.buildCatalog({...data, entries:data.entries.filter(entry => entry.server === "cn")});
assert.equal(sparse.forecast.forecasts.size, 1);
assert.equal(catalog.filterPeriods(sparse, {region:"future", query:"卡蘿"})[0].prediction, undefined);
assert.ok(catalog.validateData(data));
assert.ok(!catalog.validateData({...data, entries:[{...data.entries[0], end:"2026-02-30"}]}));

const itemMap = require("../itemMap.json");
const signatures = require("../signatureMap.json");
const artMap = require("../weaponArtMap.json");
for (const [doll, weapon] of Object.entries(signatures)) {
  assert.ok(fs.existsSync(`src/${artMap.weapons[weapon] || artMap.catalogPreviews?.[weapon]?.path}`), `${doll} 缺少 ${weapon} 美術`);
}
const now = value => Date.parse(value);
const comparisonDate = now("2026-12-04T12:00:00+08:00");
const compare = (options = {}, source = model) => catalog.filterComparison(source.comparison, options, comparisonDate);
const debut = name => model.comparison.find(row => row.doll === name);
assert.equal(compare()[0].doll, "阿斯緹亞");
assert.equal(compare({sort:"asc"})[0].doll, "阿斯緹亞");
assert.equal(debut("芙鈴").gap, 142);
assert.equal(debut("維爾德").gap, 163);
assert.deepEqual(debut("芙鈴").sameDay, ["維爾德"]);
assert.deepEqual(debut("劉蒔").sameDay, ["夏安"]);
assert.ok(debut("貝絲蒂").advanced.includes("夏安"));
assert.ok(debut("夏安").delayed.includes("貝絲蒂"));
assert.ok(!debut("芙鈴").advanced.includes("維爾德"));
assert.equal(debut("塞布麗娜").standard, true);
assert.equal(debut("克萊妲").cn.start, "2026-06-30");
assert.equal(debut("卡蘿").prediction.confirmed, undefined);
assert.equal(debut("莉絲貝特").cn.end, null);
assert.equal(debut("莉絲貝特").cn.profession, "火力");
assert.equal(debut("江小愛").cn.start, "2027-01-05");
assert.equal(compare({query:"告死鸟"})[0].doll, "莉絲貝特");
const revisedAliases = catalog.buildCatalog({...latest, aliases:{...latest.aliases,"莉(別名)":"莉絲貝特"},
  forecastData:{...latest.forecastData,standardOnly:[...latest.forecastData.standardOnly,"江小愛"]}});
assert.equal(catalog.filterPeriods(revisedAliases, {region:"cn", query:"莉(別名)"})[0].entries[0].doll, "莉絲貝特");
assert.equal(catalog.filterComparison(revisedAliases.comparison, {query:"莉(別名)"}, comparisonDate, revisedAliases.searchKey)[0].doll, "莉絲貝特");
assert.ok(!revisedAliases.regions.future.some(entry => entry.doll === "江小愛"));
assert.ok(!catalog.validateData({...latest, aliases:{x:[]}}));
const beforeCnDebut = now("2026-12-14T15:59:59Z");
const onCnDebut = now("2026-12-15T04:00:00Z");
const cnSchedule = catalog.timelinePeriods(model, {region:"cn", sort:"desc"}, beforeCnDebut);
assert.deepEqual(cnSchedule.slice(0, 2).map(period => period.entries[0].doll), ["莉絲貝特", "江小愛"]);
assert.equal(cnSchedule[0].status, "upcoming");
assert.equal(catalog.scheduleStatus(debut("莉絲貝特").cn, onCnDebut), "awaiting");
assert.equal(catalog.filterDetailItems(model, {region:"cn", kind:"4", query:"告死鳥"})[0].end, null);
assert.ok(!catalog.validateData({...data, forecastData:{...data.forecastData,
  cnDebuts:[...data.forecastData.cnDebuts,{...data.forecastData.cnDebuts[0], doll:"莉丝贝特"}]}}));
assert.ok(!catalog.validateData({...data, forecastData:{...data.forecastData,
  cnDebuts:[{...data.forecastData.cnDebuts[0], start:"2026-12-32"}]}}));
const withCnTable = catalog.buildCatalog({...data, entries:[...data.entries,
  {server:"cn", doll:"莉絲貝特", weapon:"告死鳥", start:"2026-12-15", end:"2027-01-05"}]});
assert.equal(withCnTable.regions.cn.filter(entry => entry.doll === "莉絲貝特").length, 1);
assert.equal(withCnTable.comparison.find(row => row.doll === "莉絲貝特").cn.affiliation, "國安局");
assert.equal(catalog.timelinePeriods(withCnTable, {region:"cn", query:"莉絲貝特"}, onCnDebut)[0].status, "active");
assert.equal(compare({year:"2027", query:"閾限風暴"})[0].doll, "卡蘿");
assert.deepEqual(compare({comparisonKind:"changes", query:"卡羅"}), []);
assert.deepEqual(compare({comparisonKind:"upcoming", query:"塞布麗娜"}), []);
const scale = catalog.comparisonScale(model.comparison);
assert.equal(scale.position(0), 0);
assert.ok(scale.position(142) < scale.position(163));
assert.ok(scale.position(643) <= 100);
const signedScale = catalog.comparisonScale([{gap:-21},{gap:0},{gap:142},{gap:null}]);
assert.ok(signedScale.position(-21) < signedScale.position(0));
assert.ok(signedScale.position(0) < signedScale.position(142));
assert.ok(signedScale.ticks.includes(0));
assert.deepEqual(catalog.comparisonScale([{gap:null}]).ticks, [0, 30]);
const projectedTogether = catalog.buildCatalog({...data, forecastData:{...data.forecastData, announcements:{
  ...data.forecastData.announcements,
  "伊格蕾塔":{start:"2027-02-11", source:"測試公告"}
}}});
assert.deepEqual(compare({query:"伊格蕾塔"}, projectedTogether)[0].sameDay, []);
assert.equal(projectedTogether.forecast.forecasts.get("希麗雅").start, "2026-12-31");
assert.equal(projectedTogether.forecast.forecasts.get("針").start, "2027-03-04");
const exact = catalog.buildCatalog(catalog.overlayPoolTable(data, previousTable, itemMap, signatures, resolver));
const koleda = exact.regions.intl.find(entry => entry.doll === "克萊妲" && entry.start === "2026-11-19");
assert.equal(catalog.scheduleStatus(koleda, now("2026-12-09T18:59:59+08:00")), "active");
assert.equal(catalog.scheduleStatus(koleda, now("2026-12-09T19:00:00+08:00")), "ended");
const cnCaro = exact.regions.cn.find(entry => entry.doll === "卡蘿");
assert.equal(catalog.scheduleStatus(cnCaro, now("2026-12-15T08:59:59+08:00")), "active");
assert.equal(catalog.scheduleStatus(cnCaro, now("2026-12-15T09:00:00+08:00")), "ended");

const latestModel = catalog.buildCatalog(catalog.overlayPoolTable(latest, table, itemMap, signatures, resolver));
const confirmedOptions = {region:"intl", query:"阿斯緹亞"};
const confirmedAt = time => catalog.timelinePeriods(latestModel, confirmedOptions, now(time))[0];
assert.equal(confirmedAt("2026-12-10T08:59:59+08:00").status, "upcoming");
assert.equal(confirmedAt("2026-12-10T09:00:00+08:00").status, "active");
assert.equal(confirmedAt("2026-12-30T18:59:59+08:00").status, "active");
assert.equal(confirmedAt("2026-12-30T19:00:00+08:00").status, "ended");
assert.equal(confirmedAt("2026-12-10T09:00:00+08:00").provisional, undefined);
assert.equal(confirmedAt("2026-12-10T09:00:00+08:00").entries[0].doll, "阿斯緹亞");
assert.equal(catalog.plannedPeriods(latestModel, confirmedOptions, now("2026-12-10T09:00:00+08:00")).length, 0);
const currentSelection = catalog.timelinePeriods(latestModel, {region:"intl", kind:"selection"}, now("2026-12-10T09:00:00+08:00"))[0];
assert.equal(currentSelection.status, "active");
assert.equal(currentSelection.start, "2026-11-19");
const newAsteria = latest.entries.find(entry => entry.server === "intl" && entry.doll === "阿斯緹亞");
const otherStart = {...newAsteria, doll:"測試晚開池", startsAt:"2026-12-10T11:00:00+08:00"};
const sameInstant = {...newAsteria, doll:"測試同時開池", startsAt:"2026-12-10T01:00:00Z", endsAt:"2026-12-30T11:00:00Z"};
const mixed = catalog.buildCatalog({...latest, entries:[...latest.entries, otherStart, sameInstant]});
const mixedDay = catalog.timelinePeriods(mixed, {region:"intl"}, now("2026-12-10T10:00:00+08:00"))
  .filter(period => period.start === "2026-12-10");
assert.equal(mixedDay.length, 2);
assert.equal(mixedDay.find(period => period.entries.some(entry => entry.doll === otherStart.doll)).status, "upcoming");
assert.equal(mixedDay.find(period => period.entries.some(entry => entry.doll === sameInstant.doll)).status, "active");

const {reviewSteamFeed} = require("../tools/check-pool-updates");
const rss = (appId, desc) => `<rss><channel><item><link>https://steamcommunity.com/games/${appId}/announcements/detail/99</link>
  <title>版本更新 &amp; 公告</title><pubDate>Wed, 09 Dec 2026 10:00:51 +0000</pubDate>
  <description><![CDATA[${desc}]]></description></item></channel></rss>`;
const desc = "■阿斯緹亞定向採購&amp;「懺悔羅盤」軍備提升<br>▸活動時間：2026/12/10 09:00 ~ 2026/12/30 18:59";
const asia = {appId:"3308670",server:"hao-asia"};
const before = now("2026-12-10T08:59:59+08:00");
assert.deepEqual(reviewSteamFeed(rss(asia.appId, desc), asia, latest.entries, before)[0].pending, []);
const changedAnnouncement = reviewSteamFeed(rss(asia.appId, desc.replace("09:00","11:00")), asia, latest.entries, before)[0];
assert.equal(changedAnnouncement.pending[0].displayedStart, "2026/12/10 11:00");
assert.equal(changedAnnouncement.status, "卡池時程待確認");
const darkwinter = {appId:"3347400",server:"dw-us"};
assert.equal(reviewSteamFeed(rss(darkwinter.appId, "Targeted Procurement\nUTC-4"), darkwinter, latest.entries, before)[0].pending, undefined);
assert.throws(() => reviewSteamFeed(rss(asia.appId, desc), darkwinter, latest.entries, before), /無法識別/);

const scheduled = {region:"intl", query:"阿斯緹亞"};
assert.equal(catalog.plannedPeriods(exact, scheduled, now("2026-12-09T23:59:59+08:00"))[0].status, "upcoming");
assert.equal(catalog.plannedPeriods(exact, scheduled, now("2026-12-10T00:00:00+08:00"))[0].status, "active");
for (const sort of ["asc", "desc"]) {
  const lineup = catalog.timelinePeriods(exact, {region:"intl", sort}, now("2026-12-04T12:00:00+08:00"));
  assert.equal(lineup[0].entries[0].doll, "阿斯緹亞");
  assert.equal(lineup[0].confirmed, true);
  assert.equal(lineup[0].status, "upcoming");
  assert.equal(lineup[1].status, "active");
  const afterOpening = catalog.timelinePeriods(exact, {region:"intl", sort}, now("2026-12-10T00:00:00+08:00"));
  assert.equal(afterOpening[0].selection.title, "自選採購");
  assert.equal(afterOpening[0].status, "active");
}
assert.ok(catalog.timelinePeriods(exact, {region:"intl", kind:"selection"}, now("2026-12-04"))
  .every(period => period.selection));
assert.ok(catalog.timelinePeriods(exact, {region:"intl", query:"克萊妲"}, now("2026-12-04"))
  .every(period => !period.confirmed));
const estimated = {region:"intl", query:"卡蘿"};
assert.equal(catalog.plannedPeriods(exact, estimated, now("2027-04-14T23:59:59+08:00")).length, 0);
assert.equal(catalog.plannedPeriods(exact, estimated, now("2027-04-15T00:00:00+08:00"))[0].confirmed, undefined);
assert.equal(catalog.plannedPeriods(exact, estimated, now("2027-05-06T00:00:00+08:00")).length, 0);

const correctedDates = {startDate:"2026-12-11", endDate:"2026-12-31",
  startTimestamp:now("2026-12-11T09:00:00+08:00")/1000,
  endTimestamp:now("2026-12-31T18:59:59+08:00")/1000};
const makeRow = (poolType, id, server = "hao-asia") => ({...correctedDates, server, poolType,
  poolId: "test-" + poolType, featuredFiveStar:[{id, name:"舊名稱"}], featuredItemId:id, featuredItemName:"舊名稱"});
const nextTable = {...previousTable, serverKey:"hao-asia", pools:[...previousTable.pools, makeRow(3,"1080"), makeRow(4,"10803"),
  {...makeRow(3,"1081","hao-jp"),poolId:"different-region"}]};
const corrected = catalog.buildCatalog(catalog.overlayPoolTable(data, nextTable, itemMap, signatures, resolver));
const newEntry = corrected.regions.intl.find(entry => entry.doll === "阿斯緹亞");
assert.equal(newEntry.weapon, "懺悔羅盤");
assert.equal(newEntry.start, "2026-12-11");
assert.equal(catalog.scheduleStatus(newEntry, now("2026-12-11T08:59:59+08:00")), "upcoming");
assert.equal(catalog.scheduleStatus(newEntry, now("2026-12-11T09:00:00+08:00")), "active");
assert.deepEqual(catalog.plannedPeriods(corrected, scheduled, now("2026-12-10T12:00:00+08:00")), []);
assert.ok(!corrected.forecast.forecasts.has("阿斯緹亞"));
assert.equal(compare({query:"阿斯緹亞"}, corrected)[0].intlStart, "2026-12-11");
assert.equal(compare({query:"阿斯緹亞"}, corrected)[0].gap, 143);
assert.equal(corrected.forecast.forecasts.get("伊格蕾塔").start, "2026-12-31");
assert.ok(!corrected.regions.intl.some(entry => entry.doll === "伊格蕾塔"));
assert.ok(!corrected.selections.some(entry => entry.start.startsWith("2099")));

const map = {...resolver.mergePools(table, history), server: "台港澳服", serverKey: "hao-asia"};
const current = [...model.allItems.values()].find(entry => entry.server === "intl" && entry.name === "OTs-14" && entry.start === "2026-11-19");
const old = [...model.allItems.values()].find(entry => entry.server === "intl" && entry.name === "OTs-14" && entry.start === "2026-08-27");
const china = [...model.allItems.values()].find(entry => entry.server === "cn" && entry.name === "OTs-14");
const selectedDoll = catalog.filterDetailItems(model, {region:"intl", kind:"6", query:"櫻花"})[0];
const selectedWeapon = catalog.filterDetailItems(model, {region:"intl", kind:"7", query:"緋紅契約"})[0];
const reunionWeapon = catalog.filterDetailItems(model, {region:"intl", kind:"7", query:"重逢採購"})[0];
assert.equal(selectedDoll.start, "2026-11-19");
assert.equal(selectedWeapon.start, selectedDoll.start);
assert.equal(selectedDoll.name, "自選採購");
assert.deepEqual(selectedDoll.candidates, latestSelection.dolls);
assert.deepEqual(selectedWeapon.candidates, latestSelection.weapons);
assert.equal(reunionWeapon.name, "重逢採購");
assert.equal(reunionWeapon.start, "2026-08-27");
assert.equal(catalog.filterDetailItems(model, {region:"cn", kind:"6", query:"重逢採購"}).length, 1);
assert.deepEqual(catalog.filterDetailItems(model, {region:"intl", kind:"7", query:"緋紅契約", recordsOnly:true}, () => false), []);
const regular = map.pools.find(period => period.poolId === "213001");
const selectDollDefinition = map.pools.find(period => period.poolId === "2210011");
assert.equal(catalog.recordIdentity(regular, "hao-asia"), catalog.itemKey(current));
assert.equal(catalog.recordIdentity(selectDollDefinition, "hao-asia"), catalog.itemKey(selectedDoll));
assert.equal(catalog.recordIdentity(map.pools.find(period => period.poolId === "253001"), "hao-asia"), catalog.itemKey(reunionWeapon));
assert.equal(catalog.recordIdentity({...selectDollDefinition, sourceTitle:""}, "hao-asia"), null);
assert.notEqual(catalog.recordIdentity({...selectDollDefinition, endDate:"2026-12-29"}, "hao-asia"), catalog.itemKey(selectedDoll));
assert.equal(catalog.recordIdentity(regular, "dw-cn"), null);
assert.equal(catalog.recordIdentity({...regular, matchWindow:{start:"2026-11-19"}}, "hao-asia"), null);
assert.notEqual(catalog.recordIdentity({...regular, endDate:"2026-12-10"}, "hao-asia"), catalog.itemKey(current));
const publishedAndAnnounced = data.entries.concat(data.forecastData.cnDebuts);
assert.equal(model.allItems.size, publishedAndAnnounced.length + publishedAndAnnounced.filter(entry => entry.weapon).length + 2 * data.selections.length);
assert.match(fs.readFileSync("src/index.html", "utf8"),
  /data-page-target="progressPage"[^\n]*\n\s*<button[^\n]*data-page-target="catalogPage"/);

const source = fs.readFileSync("src/renderer.js", "utf8");
const window = {gf2PoolResolver:resolver, gf2PoolCatalog:catalog};
const context = vm.createContext({window, console, map, current, old, china, selectedDoll, selectedWeapon, reunionWeapon});
const run = code => vm.runInContext(code, context);
run(fs.readFileSync("src/overview-stats.js", "utf8"));
run(source.slice(0, source.indexOf('document.getElementById("accountSwitcherBtn").addEventListener')));
run("poolMap=map");

function pull(id, poolId, itemId, name, rarity, serverKey="hao-asia") {
  const pool = map.pools.find(entry => entry.poolId === poolId);
  const rawTimestamp = pool.startTimestamp + 4000;
  const time = new Date(rawTimestamp * 1000).toISOString().slice(0, 19).replace("T", " ");
  return {id, time, rawTimestamp, poolId, itemId, name, rarity, serverKey,
    type: [4, 7].includes(pool.poolType) ? "武器" : "人形", poolType: pool.poolType, source: catalog.poolLabels[pool.poolType]};
}
const periodRecords = [
  pull("old-off","236001","1027","瓊玖","橙色"),
  pull("current-low","213001","1001","克羅麗科","藍色"),
  pull("current-up","213001","1074","OTs-14","橙色"),
  pull("other-server","213001","1027","瓊玖","橙色","hao-jp"),
  pull("other-pool","184001","1055","妮基塔","橙色"),
  {...pull("selection-doll","2210011","1047","春田","橙色"), selectedItemId:"1047"},
  {...pull("selection-weapon","2211011","10473","信仰棘光","橙色"), selectedItemId:"10473"},
  pull("selection-foreign","2211011","10693","潮湧夜曲","橙色","hao-jp"),
  pull("selection-reunion","253001","10393","未言使命","橙色"),
];
context.fixture = periodRecords;
run("records=fixture");
const details = run("getCatalogPeriodDetails(current)");
assert.equal(details.pulls, 2);
assert.equal(details.elites, 1);
assert.equal(details.up, 1);
assert.equal(details.off, 0);
assert.match(details.eventsHtml, /OTs-14/);
assert.doesNotMatch(details.eventsHtml, /妮基塔|翡圖薩/);
assert.equal(run("getCatalogPeriodDetails(old).off"), 1);
assert.equal(run("getCatalogPeriodDetails(china)"), null);
const dollStats = run("getCatalogPeriodDetails(selectedDoll)");
const weaponStats = run("getCatalogPeriodDetails(selectedWeapon)");
assert.equal(dollStats.pulls, 1);
assert.equal(weaponStats.pulls, 1);
assert.equal(dollStats.up, 1);
assert.equal(weaponStats.up, 1);
assert.match(dollStats.eventsHtml, /春田/);
assert.match(weaponStats.eventsHtml, /信仰棘光/);
assert.doesNotMatch(weaponStats.eventsHtml, /未言使命|潮湧夜曲|春田/);
assert.match(run("getCatalogPeriodDetails(reunionWeapon).eventsHtml"), /未言使命/);
run("records=[]");
assert.equal(run("getCatalogPeriodDetails(current)"), null);
assert.equal(run("getCatalogPeriodDetails(selectedDoll)"), null);
assert.equal(periodRecords.length, 9);
console.log("Pool catalog: launch dates, selection details and candidates, future scope, exact period matching and account isolation passed");
