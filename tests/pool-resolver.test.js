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
