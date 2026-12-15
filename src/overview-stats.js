(function exposeOverviewStats(global) {
  "use strict";

  const GENERAL_RECRUITMENT_POOLS = new Set([
    "定向採購", "軍備提升", "常規採購", "新手採購", "自選人形", "自選武器"
  ]);

  const UP_POOLS = new Set(["定向採購", "軍備提升", "自選人形", "自選武器"]);
  const MONTHLY_ACTIVITY_GROUPS = [
    {key:"target", label:"定向採購", sources:["定向採購"]},
    {key:"weapon", label:"軍備提升", sources:["軍備提升"]},
    {key:"standard", label:"常規／新手", sources:["常規採購","新手採購"]},
    {key:"selected", label:"自選招募", sources:["自選人形","自選武器"]}
  ];

  function summarizeUpOutcomes(records, classifier) {
    let upCount = 0, offRateCount = 0, unknownCount = 0, provisionalCount = 0;
    for (const record of records) {
      const value = classifier(record);
      const status = typeof value === "object" && value !== null ? value.status
        : value === true ? "off" : value === false ? "up" : "unknown";
      if (status === "up") upCount++;
      else if (status === "off") offRateCount++;
      else if (status === "unknown") unknownCount++;
      if (["candidate", "inferred", "external-schedule", "mainland-id"].includes(value?.confidence)) provisionalCount++;
    }
    const known = upCount + offRateCount;
    return {upCount, offRateCount, unknownCount, provisionalCount, upRate: known ? upCount / known : null};
  }

  function computeOverviewSummary(records, getPullCount, classifier) {
    const generalRecords = records.filter(record => GENERAL_RECRUITMENT_POOLS.has(record.source));
    const upOrangeRecords = records.filter(record =>
      UP_POOLS.has(record.source) && record.rarity === "橙色"
    );
    const totalPulls = generalRecords.reduce((sum, record) => sum + getPullCount(record), 0);
    const eliteCount = generalRecords.filter(record => record.rarity === "橙色").length;
    return {
      totalPulls,
      eliteCount,
      eliteAverage: eliteCount > 0 ? totalPulls / eliteCount : null,
      ...summarizeUpOutcomes(upOrangeRecords, classifier),
      includedPools: [...GENERAL_RECRUITMENT_POOLS],
      upPools: [...UP_POOLS]
    };
  }

  function recruitmentMonth(time) {
    const parts = String(time || "").match(/^(\d{4})[-/](\d{2})[-/](\d{2})(?:$|[ T])/);
    if (!parts) return null;
    const year = Number(parts[1]), month = Number(parts[2]), day = Number(parts[3]);
    if (year < 1900 || month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year,month,0)).getUTCDate()) return null;
    return year * 12 + month - 1;
  }

  function computeMonthlyActivity(records, getPullCount, maxMonths = 12) {
    const months = new Map();
    let excludedPulls = 0;
    for (const record of records) {
      if (!GENERAL_RECRUITMENT_POOLS.has(record.source)) continue;
      const month = recruitmentMonth(record.time);
      if (record.summaryOnly || month === null) {
        excludedPulls += getPullCount(record);
        continue;
      }
      const entry = months.get(month) || {pulls: 0, elites: 0, pools:{}};
      const pool = entry.pools[record.source] ||= {pulls:0,elites:0};
      const pulls = getPullCount(record);
      const elites = record.rarity === "橙色" ? 1 : 0;
      entry.pulls += pulls;
      entry.elites += elites;
      pool.pulls += pulls;
      pool.elites += elites;
      months.set(month, entry);
    }
    if (!months.size) return {months: [], excludedPulls};
    const keys = [...months.keys()];
    const last = Math.max(...keys);
    const start = Math.max(Math.min(...keys), last - maxMonths + 1);
    const result = [];
    for (let index = start; index <= last; index++) {
      const year = Math.floor(index / 12), month = index % 12 + 1;
      result.push({month: `${year}-${String(month).padStart(2,"0")}`, ...(months.get(index) || {pulls:0,elites:0,pools:{}})});
    }
    return {months: result, excludedPulls};
  }

  function combineCompletedUpCosts(costs) {
    const spent = costs.reduce((sum, cost) => sum + (cost.spent || 0), 0);
    const upCount = costs.reduce((sum, cost) => sum + (cost.upCount || 0), 0);
    const knownUpCount = costs.reduce((sum, cost) => sum + (cost.knownUpCount ?? cost.upCount ?? 0), 0);
    const provisionalCount = costs.reduce((sum, cost) => sum + (cost.provisionalCount || 0), 0);
    return {
      spent,
      upCount,
      knownUpCount,
      provisionalCount,
      average: upCount > 0 ? spent / upCount : null
    };
  }

  function getSelectedFirstEliteStatus(records, getPeriodKey = record => record.periodId || JSON.stringify([record.source, record.id || record.time])) {
    const selectedRecords = records.filter(record =>
      record.source === "自選人形" || record.source === "自選武器"
    );
    const poolCount = new Set(selectedRecords.map(getPeriodKey)).size;
    return {
      status: "unknown",
      label: "首次菁英狀態：無法判定",
      detail: poolCount > 0
        ? `現有資料涵蓋 ${poolCount} 組卡池紀錄，但沒有能證明紀錄從第一抽開始的完整性標記。`
        : "尚無自選池紀錄，無法判定首次菁英事件。"
    };
  }

  global.gf2OverviewStats = Object.freeze({
    GENERAL_RECRUITMENT_POOLS,
    UP_POOLS,
    MONTHLY_ACTIVITY_GROUPS,
    computeOverviewSummary,
    recruitmentMonth,
    computeMonthlyActivity,
    summarizeUpOutcomes,
    combineCompletedUpCosts,
    getSelectedFirstEliteStatus
  });
})(window);
