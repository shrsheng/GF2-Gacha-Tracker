(function (root) {
  "use strict";

  const caps = {doll: 80, weapon: 70};
  const presets = {"0+0": [1, 0], "0+1": [1, 1], "6+1": [7, 1], "6+6": [7, 6]};
  const count = (value, max) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(max, Math.max(0, Math.trunc(number))) : 0;
  };

  function planLane(input) {
    const cap = caps[input.kind];
    const remaining = Math.max(0, input.target - input.owned);
    const pity = input.pity === null ? null : count(input.pity, cap - 1);
    const credit = pity ?? 0;
    const upper = remaining ? cap * (2 * remaining - (input.state === "guaranteed" ? 1 : 0)) - credit : 0;
    const lower = remaining ? cap * (2 * remaining - (input.state === "normal" ? 0 : 1)) -
      (pity ?? cap - 1) : 0;
    return {remaining, eliteIn: pity === null ? null : cap - pity, lower, upper};
  }

  function estimate({doll, weapon, tickets, pieces}) {
    const character = planLane({...doll, kind:"doll"});
    const arms = planLane({...weapon, kind:"weapon"});
    const available = count(tickets, 1000000) + Math.floor(count(pieces, 1000000) / 150);
    const upper = character.upper + arms.upper;
    const lower = character.lower + arms.lower;
    return {character, arms, lower, upper, available,
      shortage: Math.max(0, upper - available), minimumShortage: Math.max(0, lower - available)};
  }

  function latestPity(rows, cap, classify, weight) {
    let pity = 0;
    for (let index = rows.length - 1; index >= 0; index--) {
      const record = rows[index];
      if (record.manual || record.summaryOnly) return {pity:null, state:"unknown"};
      if (record.rarity === "橙色") {
        const {status, confidence} = classify(record);
        const trusted = ["table", "regional-table", "record"].includes(confidence);
        return {pity:pity < cap ? pity : null,
          state:trusted && status === "up" ? "normal" : trusted && status === "off" ? "guaranteed" : "unknown"};
      }
      pity += weight(record);
    }
    return {pity:null, state:"unknown"};
  }

  function reportTotals(character, signature) {
    const up = character.completedUp + signature.completedUp;
    const off = character.off + signature.off;
    const cost = character.acquisitionPulls + signature.acquisitionPulls;
    return {up, off, cost, hitRate: up + off ? up / (up + off) : null,
      upProbability: cost && up ? up / cost : null, upAverage: up ? cost / up : null,
      unknown: character.unknownCost + signature.unknownCost};
  }

  function formatRange(lower, upper) {
    return lower === upper ? upper.toLocaleString("zh-TW") :
      `${lower.toLocaleString("zh-TW")}–${upper.toLocaleString("zh-TW")}`;
  }

  const api = {caps, presets, count, estimate, latestPity, reportTotals, formatRange};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.gf2RecruitmentTools = api;
})(typeof window === "undefined" ? globalThis : window);
