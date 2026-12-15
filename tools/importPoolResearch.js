const fs = require("node:fs");
const {periodId, mergePools, serverKey} = require("../src/pool-resolver");

const expectedCounts = {S:76, D:22, M:8, T:2, I:2};
const trackerSource = {
  sourceId: "exilium-tracker-banner-rules",
  url: "https://raw.githubusercontent.com/Alb11747/GFL2PullTracker/HEAD/backend/banner_rules.json",
  server: "dw-us",
  timezone: null,
  upstreamSha256: "66dbaabc637bd03daf5d1cf5c78e40935bfeadfc2abc5f54ec5ae59c5a6821d8",
  sourceReviewedAt: "2026-09-24"
};
const earlyFourStar = {
  "1031001":["1008","1024","1009","1017"], "1032001":["10392","11015","11023"],
  "1033001":["1008","1024","1009"], "1034001":["10372","11014","11040"],
  "1023001":["1001","1022"], "1024001":["10342","11007","11031"],
  "103001":["1038","1036"], "102001":["11037","10382","10362"]
};

function parseReport(text) {
  const rows = [];
  let start, end;
  for (const line of text.split(/\r?\n/)) {
    const dates = line.match(/^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) → (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)$/);
    if (dates) {
      [, start, end] = dates;
      continue;
    }
    const rule = line.match(/^(\d+):(\d+):(\d+):([SDMTI])$/);
    if (!rule) continue;
    if (!start || !end) throw new Error("比對資料缺少來源時間");
    rows.push({poolType:Number(rule[1]), poolId:rule[2], featuredItemId:rule[3],
      comparisonStatus:rule[4], source_start:start, source_end:end, source:trackerSource});
  }
  return rows;
}

function compareRows(rows, baseline) {
  // The historical comparison concerns the overseas service. Mainland
  // entries can reuse its identifiers and are not evidence for this study.
  const overseasPools = baseline.pools.filter(pool => serverKey(pool.server) !== "dw-cn");
  const counts = {S:0,D:0,M:0,T:0,I:0};
  const dates = {start:0,end:0};
  const seen = new Set();
  const results = rows.map(row => {
    const identity = [row.poolType,row.poolId,row.featuredItemId,row.source_start].join("|");
    if (seen.has(identity)) throw new Error("重複研究資料：" + identity);
    seen.add(identity);
    const byId = overseasPools.filter(pool => String(pool.poolId) === row.poolId);
    const byType = byId.filter(pool => Number(pool.poolType) === row.poolType);
    const byFeatured = byType.filter(pool => (pool.featuredFiveStar || []).some(item => String(item.id) === row.featuredItemId));
    const sameDates = byFeatured.filter(pool => pool.startDate === row.source_start.slice(0,10) && pool.endDate === row.source_end.slice(0,10));
    const status = !byId.length ? "M" : !byType.length ? "T" : !byFeatured.length ? "I" : sameDates.length ? "S" : "D";
    if (status !== row.comparisonStatus) throw new Error(`研究結論與本機 Table 不一致：${identity}（${status}／${row.comparisonStatus}）`);
    counts[status]++;
    const matches = status === "S" ? sameDates : status === "D" ? byFeatured : byId;
    if ((status === "S" || status === "D") && matches.length !== 1) throw new Error("Table 期別比對有歧義：" + identity);
    const tableMatches = matches.map(pool => ({periodId:periodId(pool),poolId:pool.poolId,poolType:pool.poolType,
      featuredItemIds:(pool.featuredFiveStar || []).map(item=>String(item.id)),
      displayName:pool.displayName,startDate:pool.startDate,endDate:pool.endDate,
      startTimestamp:pool.startTimestamp ?? null,endTimestamp:pool.endTimestamp ?? null}));
    const table = status === "S" || status === "D" ? tableMatches[0] : null;
    let dateDifference = null;
    if (status === "D") {
      const dayDifference = (a,b) => (Date.parse(a+"T00:00:00Z")-Date.parse(b+"T00:00:00Z"))/86400000;
      dateDifference = {startDays:dayDifference(row.source_start.slice(0,10),table.startDate),
        endDays:dayDifference(row.source_end.slice(0,10),table.endDate)};
      if (dateDifference.startDays === -1 && dateDifference.endDays === 0) dates.start++;
      else if (dateDifference.startDays === 0 && dateDifference.endDays === 1) dates.end++;
      else throw new Error("日期差異與交接不一致：" + identity);
    }
    return {...row, table, tableMatches, dateDifference};
  });
  if (rows.length !== 110 || Object.keys(expectedCounts).some(key => counts[key] !== expectedCounts[key]) ||
      dates.start !== 6 || dates.end !== 16) throw new Error("歷史研究統計與交接報告不一致");
  return {results, counts, dates};
}

function candidateFor(row, itemMap) {
  const categoryName = row.poolType === 3 ? "定向採購" : "軍備提升";
  const name = itemMap[row.featuredItemId]?.name;
  if (!name) throw new Error("找不到歷史 UP 物件：" + row.featuredItemId);
  const sourceSchedule = {sourceId:trackerSource.sourceId,server:"dw-us",source_start:row.source_start,
    source_end:row.source_end,timezone:null,startTimestamp:null,endTimestamp:null};
  const schedules = [sourceSchedule];
  const fourStars = earlyFourStar[row.poolId];
  if (fourStars) {
    const december = row.source_start.startsWith("2024-12-03");
    schedules.push({sourceId:"exilium-moe-banners-ts",server:null,
      source_start:december ? "12/03 20:00" : "12/26 13:00",
      source_end:december ? "12/26 11:00" : "01/15 22:59",
      yearContext:december ? "2024" : "2024–2025",timezone:null,startTimestamp:null,endTimestamp:null});
  }
  return {
    poolId:row.poolId,poolType:row.poolType,categoryName,displayName:`${categoryName}｜${name}`,
    server:"overseas-candidate",historical:true,verificationStatus:"cross-tool-candidate",haoplayVerified:false,
    verification:{identity:"corroborated",schedule:"provisional",haoplayCompatibility:"unverified"},
    startDate:null,endDate:null,startTimestamp:null,endTimestamp:null,
    matchWindow:{start:row.source_start.slice(0,10),end:row.source_end.slice(0,10),precision:"day",timezone:null,provenance:trackerSource.sourceId},
    featuredFiveStar:[{id:row.featuredItemId,name}],
    featuredFourStar:fourStars ? fourStars.map(id=>({id,name:itemMap[id]?.name || null})) : null,
    sources:["Exilium.moe","EXILIUM Tracker-derived data","Vertebrae"].filter(source=>fourStars || source!=="Exilium.moe"),
    externalSchedules:schedules
  };
}

function generateResearchArchive(report, baseline, itemMap) {
  if (baseline.pools.length !== 228) throw new Error("需要交接研究的原始 228 筆 Table 基準");
  const {results,counts,dates} = compareRows(parseReport(report),baseline);
  const pools = results.filter(row=>["M","T","I"].includes(row.comparisonStatus)).map(row=>candidateFor(row,itemMap));
  return {schemaVersion:3,poolCount:pools.length,pools,externalComparisons:results,
    research:{baselineTableCount:228,reportedExternalComparisonCount:110,comparisonRowsAvailable:results.length,
      comparisonVerificationStatus:"reproduced-against-baseline",counts,dateDifferences:dates,
      expectedFirstStagePeriodCount:240,externalTimezoneStatus:"unconfirmed",source:trackerSource}};
}

if (require.main === module) {
  const [report, baseline="poolMap.generated.json", items="itemMap.json", output="poolHistory.json"] = process.argv.slice(2);
  if (!report) throw new Error("用法：node tools/importPoolResearch.js <研究交接 Markdown> [Table JSON] [itemMap JSON] [歷史輸出]");
  const result = generateResearchArchive(fs.readFileSync(report,"utf8"),JSON.parse(fs.readFileSync(baseline,"utf8")),JSON.parse(fs.readFileSync(items,"utf8")));
  const existing = fs.existsSync(output) ? JSON.parse(fs.readFileSync(output,"utf8")) : null;
  const merged = mergePools(existing,result);
  fs.writeFileSync(output,JSON.stringify(merged,null,2)+"\n");
  console.log("110 筆比對重新驗證，12 筆歷史候選，22 筆日期差異來源已保存。");
}

module.exports = {parseReport,compareRows,generateResearchArchive};
