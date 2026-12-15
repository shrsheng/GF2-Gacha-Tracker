const assert = require("node:assert/strict");

global.window = {};
require("../src/overview-stats.js");

const stats = window.gf2OverviewStats;
const records = [
  { source: "定向採購", rarity: "藍色", pulls: 10 },
  { source: "定向採購", rarity: "橙色", name: "UP人形", pulls: 1 },
  { source: "常規採購", rarity: "橙色", name: "常駐人形", pulls: 20 },
  { source: "新手採購", rarity: "橙色", name: "新手人形", pulls: 10 },
  { source: "自選武器", rarity: "橙色", name: "歪武器", pulls: 5, offRate: true },
  { source: "神秘箱", rarity: "橙色", name: "限定獎品", pulls: 99 },
  { source: "新裝採購", rarity: "橙色", name: "限定衣裝", pulls: 88 }
];

const summary = stats.computeOverviewSummary(
  records,
  record => record.pulls,
  record => record.offRate === true
);

assert.equal(summary.totalPulls, 46, "一般招募總抽數應排除神秘箱與新裝採購");
assert.equal(summary.eliteCount, 4, "菁英總數應採用一般招募範圍");
assert.equal(summary.eliteAverage, 11.5, "菁英平均應為一般招募總抽數除以菁英總數");
assert.equal(summary.upCount, 1, "UP 分子應排除常規與新手採購");
assert.equal(summary.offRateCount, 1, "UP 分母只包含適用卡池的 UP 與歪");
assert.equal(summary.upRate, 0.5);

const upCost = stats.combineCompletedUpCosts([
  { spent: 120, upCount: 2 },
  { spent: 75, upCount: 1 },
  { spent: 0, upCount: 0 }
]);
assert.equal(upCost.spent, 195);
assert.equal(upCost.upCount, 3);
assert.equal(upCost.average, 65, "UP 平均只彙總已完成區間");

assert.equal(stats.getSelectedFirstEliteStatus(records).status, "unknown", "缺乏完整性標記時不得推測首橙事件");

const datedRecords = [
  {source:"定向採購", time:"2025-01-01", rarity:"橙色", pulls:3},
  {source:"常規採購", time:"2025-12-31 23:59:59", rarity:"藍色", pulls:4},
  {source:"自選人形", time:"2026-01-01 00:00:00", rarity:"橙色", pulls:1},
  {source:"新手採購", time:"2026-03-02", rarity:"橙色", pulls:1},
  {source:"軍備提升", time:"2026-10-01", rarity:"藍色", pulls:2},
  {source:"定向採購", time:"2026-11-02", rarity:"橙色", summaryOnly:true, pulls:40},
  {source:"軍備提升", time:"2026-02-30", rarity:"橙色", pulls:5},
  {source:"神秘箱", time:"2026-10-01", rarity:"橙色", pulls:10},
  {source:"新裝採購", time:"2026-10-01", rarity:"橙色", pulls:10}
];
const before = JSON.stringify(datedRecords);
const activity = stats.computeMonthlyActivity(datedRecords, record => record.pulls);
assert.equal(activity.months.length, 12);
assert.equal(activity.months[0].month, "2025-11");
assert.deepEqual(activity.months[1], {month:"2025-12",pulls:4,elites:0,pools:{"常規採購":{pulls:4,elites:0}}});
assert.deepEqual(activity.months[2], {month:"2026-01",pulls:1,elites:1,pools:{"自選人形":{pulls:1,elites:1}}});
assert.deepEqual(activity.months[3], {month:"2026-02",pulls:0,elites:0,pools:{}});
assert.deepEqual(activity.months[4], {month:"2026-03",pulls:1,elites:1,pools:{"新手採購":{pulls:1,elites:1}}});
assert.deepEqual(activity.months.at(-1), {month:"2026-10",pulls:2,elites:0,pools:{"軍備提升":{pulls:2,elites:0}}});
assert.equal(activity.excludedPulls, 45);
assert.equal(JSON.stringify(datedRecords), before);
assert.deepEqual(stats.computeMonthlyActivity([], () => 1), {months:[],excludedPulls:0});

const mixed = stats.computeMonthlyActivity(
  [...stats.GENERAL_RECRUITMENT_POOLS].map((source,index) =>
    ({source,time:"2026-12-01",rarity:index%2 ? "橙色" : "藍色",pulls:index+1})), record=>record.pulls
).months[0];
const groups = stats.MONTHLY_ACTIVITY_GROUPS.map(({sources}) => sources.reduce((totals,source) => {
  const pool = mixed.pools[source];
  return [totals[0]+pool.pulls,totals[1]+pool.elites];
},[0,0]));
assert.deepEqual(groups,[[1,0],[2,1],[7,1],[11,1]]);
assert.equal(groups.reduce((total,[pulls])=>total+pulls,0),mixed.pulls);
assert.equal(groups.reduce((total,[,elites])=>total+elites,0),mixed.elites);

console.log("overview-stats tests passed");
