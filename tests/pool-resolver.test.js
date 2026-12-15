const assert = require("node:assert/strict");
const resolver = require("../src/pool-resolver");
const historical = require("../poolHistory.json");
const bundled = require("../poolMap.generated.json");
const map = resolver.mergePools(bundled, historical);
const server = "台港澳服";
function record(poolId, poolType, time, itemId) {
  return {poolId, poolType, time, itemId};
}
assert.equal(historical.pools.length, 12);
assert.equal(map.poolCount, bundled.poolCount + historical.pools.length);
assert.equal(resolver.mergePools(map, historical).poolCount, map.poolCount);
assert.ok(historical.pools.every(pool => !pool.haoplayVerified && pool.sources.length >= 2));
const mak = record("1023001", 3, "2025-01-01", "1034");
assert.equal(resolver.resolve(map, mak, server).featuredFiveStar[0].name, "瑪綺朵");
const daiyan = record("106001", 3, "2025-01-20", "1032");
assert.equal(resolver.resolve(map, daiyan, server).featuredFiveStar[0].name, "黛煙");
assert.equal(resolver.resolve(map, record("106001", 3, "2026-02-25"), server).featuredFiveStar[0].name, "萊婭");
assert.notEqual(resolver.key(map, daiyan, server), resolver.key(map, record("106001", 3, "2026-02-25"), server));
assert.equal(resolver.resolve(map, record("103001", 3, "2025-01-01"), server).featuredFiveStar[0].name, "托洛洛");
assert.equal(resolver.resolve(map, record("103001", 4, "2025-03-10"), server).featuredFiveStar[0].name, "厄梅尼塔");
assert.equal(resolver.isFeatured(resolver.resolve(map, record("103001", 3, "2025-01-01"), server), {itemId:"1025"}), true);
assert.equal(resolver.isFeatured(resolver.resolve(map, record("102001", 4, "2025-01-01"), server), {itemId:"11038"}), true);
assert.equal(resolver.isFeatured(resolver.resolve(map, daiyan, server), {itemId:"1025"}), false);
assert.equal(resolver.resolve(map, daiyan, "未設定"), null);
assert.equal(resolver.resolve(map, record("106001", 3, "2025-08-01"), server), null);
const before = JSON.stringify(daiyan);
resolver.resolve(map, daiyan, server);
assert.equal(JSON.stringify(daiyan), before);
console.log("historical pool resolver tests passed (16 assertions)");

// Execute the actual renderer's statistics functions with synthetic records.
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(require("node:path").join(__dirname, "../src/renderer.js"), "utf8");
const context = vm.createContext({window: {gf2PoolResolver: resolver}, console});
vm.runInContext(source.slice(0, source.indexOf('document.getElementById("accountSwitcherBtn").addEventListener')), context);
context.fixtureMap = {...map, server};
context.fixtureRecords = [
  {id:"one", poolId:"1023001", poolType:3, source:"定向採購", time:"2025-01-15 10:00:00", rarity:"紫色"},
  {...daiyan, id:"two", source:"定向採購", rarity:"橙色", name:"黛煙"},
  {id:"three",poolId:"selected-a",poolType:6,source:"自選人形",time:"2025-02-01",rarity:"紫色"},
  {id:"four",poolId:"selected-b",poolType:6,source:"自選人形",time:"2025-02-02",rarity:"橙色",name:"索米",itemId:"1039",selectedItemId:"1039"}
];
vm.runInContext("poolMap = fixtureMap; records = fixtureRecords", context);
assert.equal(vm.runInContext('getLimitedPoolStats("定向採購")[0].acquisitionPulls', context), 2);
assert.equal(vm.runInContext('getSelectedPoolStats("自選人形")[0].acquisitionPulls', context), 1);
assert.equal(vm.runInContext('getUpClassification({...records[3],selectedItemId:undefined}).status', context), "unknown");
assert.equal(vm.runInContext('getOrangeHistory("自選人形").history[0].count', context), 1);
assert.equal(vm.runInContext('getRecordPoolName(records[1])', context), "定向採購｜黛煙（卡池期別待確認）");
console.log("renderer historical pool and pity integration tests passed");

const mainland = (poolId, poolType, id, name) => ({
  poolId, poolType, server:"dw-cn", verificationStatus:"regional-table",
  startDate:"2026-10-13", endDate:"2026-11-03",
  featuredFiveStar:[{id, name}]
});
const schedule = {
  server:"intl", publisher:"hao-asia", source:"https://example.org/official-notice",
  start:"2026-12-31", end:"2027-01-20", startsAt:"2026-12-31T09:00:00+08:00",
  endsAt:"2027-01-20T19:00:00+08:00", doll:"伊格蕾塔", weapon:"銀翼匹絲緹"
};
const chinaPools = [
  mainland("990001", 3, "1081", "伊格蕾塔"),
  mainland("990002", 4, "10813", "银翼匹丝缇"),
  mainland("990003", 6, "1081", "伊格蕾塔")
];
const items = {"10813":{name:"銀翼匹絲緹",type:"武器"}};
const resolveAt = (time,poolId = "990001",poolType = 3,itemId = "1081") =>
  ({...record(poolId,poolType,time,itemId), serverKey:"hao-asia"});
const draw = resolveAt("2026-12-31T09:00:00+08:00");
const cnMap = pools => ({serverKey:"hao-asia", pools});
const withFallback = (pools, entries = [schedule]) =>
  resolver.withMainlandFallback(cnMap(pools), {entries}, items);
const fallbackMap = withFallback(chinaPools);
const fallback = resolver.resolveResult(fallbackMap, draw);
assert.equal(fallback.confidence, "mainland-id");
assert.match(resolver.poolDisplayName(fallback.period), /伊格蕾塔（陸服 ID 參照）/);
assert.equal(resolver.isFeatured(fallback.period, draw), true);
assert.equal(resolver.isFeatured(fallback.period, {...draw, itemId:"1025"}), false);
assert.equal(resolver.definitionForKey(fallbackMap, resolver.key(fallbackMap,draw)),fallback.period);
assert.equal(resolver.isFeatured(resolver.resolve(fallbackMap,
  resolveAt(draw.time, "990002", 4, "10813")), {itemId:"10813"}), true);
for (const unmatched of [
  resolveAt("2026-12-31T08:59:59+08:00"),
  resolveAt("2027-01-20T19:00:00+08:00"),
  resolveAt(draw.time,"990099"), resolveAt(draw.time,"990001",4), resolveAt(draw.time,"990003",6),
  {...draw,serverKey:"dw-us"},
  {...draw,serverKey:"dw-cn"}
]) assert.equal(resolver.resolve(fallbackMap,unmatched),null);
assert.equal(resolver.resolve(withFallback(chinaPools, []),draw),null);
assert.equal(resolver.resolve(withFallback(chinaPools,[{...schedule,endsAt:undefined}]),draw),null);
assert.equal(resolver.resolve(withFallback(chinaPools,[{...schedule,doll:"阿斯緹亞"}]),draw),null);
assert.equal(resolver.resolve(withFallback(chinaPools,[{...schedule,source:"estimated"}]),draw),null);
assert.equal(resolver.resolve(withFallback([{...chinaPools[0],verificationStatus:"cross-tool-candidate"}]),draw),null);
assert.equal(resolver.resolve(withFallback([]),draw),null);

const conflict = withFallback([...chinaPools,mainland("990001",3,"1080","阿斯緹亞")],
  [schedule,{...schedule,doll:"阿斯緹亞"}]);
assert.equal(resolver.resolveResult(conflict,draw).reason,"ambiguous-period");

const official = {...fallback.period, verificationStatus:"regional-table", displayName:"定向採購｜阿斯緹亞",
  featuredFiveStar:[{id:"1080",name:"阿斯緹亞"}],featuredItemName:"阿斯緹亞"};
assert.equal(resolver.resolveResult(withFallback([...chinaPools,official]),draw).confidence,"regional-table");
assert.equal(resolver.isFeatured(resolver.resolve(withFallback([...chinaPools,official]),draw),draw),false);
const officialConflict = {...official, featuredFiveStar:[{id:"1081",name:"伊格蕾塔"}],featuredItemName:"伊格蕾塔"};
assert.equal(resolver.resolveResult(withFallback([...chinaPools,official,officialConflict]),draw).reason,"ambiguous-period");
const officialDifferentId = {...officialConflict, poolId:"990010"};
assert.equal(resolver.resolve(withFallback([...chinaPools,officialDifferentId]),draw),null);
assert.equal(resolver.resolveResult(withFallback([...chinaPools,officialDifferentId]),
  {...draw,poolId:officialDifferentId.poolId}).confidence,"regional-table");

const fallbackDraws = [
  {...draw, source:"定向採購", rarity:"橙色", name:"伊格蕾塔", id:"up-1"},
  {...draw, source:"定向採購", rarity:"橙色", name:"托洛洛", itemId:"1025", id:"off-1", time:"2026-12-31T09:00:01+08:00"},
  {...draw, source:"定向採購", rarity:"橙色", name:"伊格蕾塔", id:"up-2", time:"2026-12-31T09:00:02+08:00"}
];
const rawDraws = JSON.stringify(fallbackDraws);
vm.runInContext(fs.readFileSync(require("node:path").join(__dirname,"../src/overview-stats.js"),"utf8"),context);
context.fixtureMap = fallbackMap;
context.fixtureRecords = fallbackDraws;
vm.runInContext("poolMap = fixtureMap; records = fixtureRecords",context);
assert.equal(vm.runInContext('getUpRateStats("定向採購").upCount',context),2);
assert.equal(vm.runInContext('getUpRateStats("定向採購").offRateCount',context),1);
assert.equal(vm.runInContext('getUpRateStats("定向採購").provisionalCount',context),3);
assert.equal(vm.runInContext('getUpJourneys("定向採購").at(-1).count',context),2);
assert.equal(vm.runInContext('getUpJourneys("定向採購").at(-1).provisional',context),true);
assert.match(vm.runInContext('getRecordPoolName(records[0])',context),/陸服 ID 參照/);
assert.equal(JSON.stringify(fallbackDraws),rawDraws);
assert.equal(vm.runInContext('upStatusTitle(getOrangeHistory("定向採購").history[0])',context),
  "UP（陸服 ID 參照）");

async function verifyReload() {
  let incoming = cnMap(chinaPools);
  context.window.gf2API = {
    loadPoolMap: async () => incoming,
    loadPoolCatalog: async () => ({entries:[schedule]}),
    loadItemMap: async () => items,
    loadExternalAcquisitions: async () => [],
    loadRecords: async () => fallbackDraws
  };
  vm.runInContext("rebuildRecordViews = () => { records = rawRecords; }; refreshCatalogModel = () => {}; refreshRecordPages = () => {}",context);
  await vm.runInContext("loadRecords()", context);
  assert.equal(vm.runInContext('getUpRateStats("定向採購").provisionalCount',context),3);
  incoming = cnMap([...chinaPools,official]);
  await vm.runInContext("loadRecords()", context);
  assert.equal(vm.runInContext('getUpRateStats("定向採購").provisionalCount',context),0);
  assert.equal(vm.runInContext('getUpRateStats("定向採購").offRateCount',context),3);
  assert.equal(JSON.stringify(fallbackDraws),rawDraws);
}
verifyReload().then(() => {
  console.log("Mainland fallback: timing, region, conflicts, UP cost and data reload passed");
}, error => {
  console.error(error);
  process.exitCode = 1;
});
