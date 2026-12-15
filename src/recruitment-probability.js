(function (root) {
  "use strict";

  // The published rates and caps define the guarantees. The linear increments
  // approximate soft pity, following the 2024 community analysis by 時辰子.
  const rules = {
    doll: {base: 0.006, softAfter: 58, increment: 0.047, hard: 80, featured: 0.5},
    weapon: {base: 0.007, softAfter: 50, increment: 0.053, hard: 70, featured: 0.75}
  };
  function convolve(left, right) {
    const result = new Float64Array(left.length + right.length - 1);
    for (let i = 0; i < left.length; i++) {
      for (let j = 0; j < right.length; j++) result[i + j] += left[i] * right[j];
    }
    return result;
  }

  function elitePmf({base, softAfter, increment, hard}, pity) {
    const elite = new Float64Array(hard - pity + 1);
    let noElite = 1;
    for (let pull = pity + 1; pull <= hard; pull++) {
      const rate = pull === hard ? 1 : Math.min(0.999, base + Math.max(0, pull - softAfter) * increment);
      elite[pull - pity] = noElite * rate;
      noElite *= 1 - rate;
    }
    return elite;
  }

  function firstUpPmf(rule, pity = 0, guaranteed = false) {
    const elite = elitePmf(rule, pity);
    if (guaranteed) return elite;
    // Missing the featured unit resets the elite counter for the second draw cycle.
    return convolve(elite, elitePmf(rule, 0)).map((probability, pull) =>
      probability * (1 - rule.featured) + (elite[pull] || 0) * rule.featured);
  }

  const single = {doll: firstUpPmf(rules.doll), weapon: firstUpPmf(rules.weapon)};

  function budget(mass) {
    let cumulative = 0;
    for (const [pulls, chance] of mass.entries()) {
      cumulative += chance;
      if (cumulative >= 0.6 - 1e-12) return pulls;
    }
    return mass.length - 1;
  }

  function recentPmf(samples, pity, guaranteed) {
    const costs = [];
    for (const event of samples) {
      const missed = event.offRates?.[0]?.count || 0;
      const lastElite = event.count - missed;
      // At the current pity we have already passed every shorter interval.
      const nextElite = guaranteed ? lastElite : missed || lastElite;
      if (nextElite > pity) costs.push((guaranteed ? lastElite : event.count) - pity);
    }
    if (costs.length < 3) return null;
    const mass = new Float64Array(Math.max(...costs) + 1);
    for (const cost of costs) mass[cost] += 1 / costs.length;
    return mass;
  }

  function planDistribution(kind, input, history) {
    const remaining = Math.max(0, input.target - input.owned);
    const pity = input.pity ?? 0;
    const guaranteed = input.state === "guaranteed";
    const rule = rules[kind];
    const valid = history.filter(event => event.probabilityEligible && Number.isInteger(event.count)
      && event.count > 0 && event.count <= 2 * rule.hard);
    const samples = valid.length >= 10 ? valid.slice(-20) : [];
    let theory = Float64Array.of(1);
    let personal = theory;
    let used = false;
    const regular = recentPmf(samples, 0, false);
    for (let i = 0; i < remaining; i++) {
      const adjusted = i === 0 && (pity || guaranteed);
      const standard = adjusted ? firstUpPmf(rule, pity, guaranteed) : single[kind];
      const observed = adjusted ? recentPmf(samples, pity, guaranteed) : regular;
      theory = convolve(theory, standard);
      personal = convolve(personal, observed || standard);
      if (observed) used = true;
    }
    return {theory, personal, used, count:valid.length};
  }

  function planBudget(inputs, histories) {
    const lanes = inputs.map((input, i) => planDistribution(i ? "weapon" : "doll", input, histories[i]));
    const combine = select => budget(convolve(...lanes.map(select)));
    const preferred = lane => lane.used && lane.count > 20;
    return {
      theory:combine(lane => lane.theory),
      personal:lanes.some(lane => lane.used) ? combine(lane => lane.personal) : null,
      recommended:combine(lane => preferred(lane) ? lane.personal : lane.theory),
      usesPersonal:lanes.some(preferred),
      samples:lanes.map(lane => lane.used ? Math.min(20, lane.count) : 0)
    };
  }

  function distribution(dolls, weapons) {
    let mass = Float64Array.of(1);
    for (let i = 0; i < dolls; i++) mass = convolve(mass, single.doll);
    for (let i = 0; i < weapons; i++) mass = convolve(mass, single.weapon);
    let cumulative = 0;
    let expected = 0;
    const cdf = mass.map((probability, pull) => {
      cumulative += probability;
      expected += pull * probability;
      return Math.min(1, cumulative);
    });
    cdf[cdf.length - 1] = 1;
    return {cdf, expected, hardCap: cdf.length - 1};
  }

  const ranks = [
    [0.01, "番茄大王", "#ffde86"],
    [0.10, "傳奇指揮官", "#ffbb81"],
    [0.20, "戰術奇蹟", "#91e6cb"],
    [0.40, "精準招募", "#91d4ff"],
    [0.60, "如期抵達", "#c4dbe8"],
    [0.80, "持久作戰", "#eac891"],
    [0.95, "資源告急", "#ff9c77"],
    [1, "艾默號破產", "#ff8491"]
  ];

  function evaluate(dolls, weapons) {
    const verified = unit => unit.stat.upPullDetails.filter(event =>
      event.probabilityEligible && Number.isInteger(event.count) && event.count > 0);
    const doll = verified(dolls);
    const weapon = verified(weapons);
    const count = doll.length + weapon.length;
    if (!count) return null;
    const model = distribution(doll.length, weapon.length);
    const pulls = [...doll, ...weapon].reduce((sum, event) => sum + event.count, 0);
    if (pulls > model.hardCap) return null;
    const probability = model.cdf[pulls];
    const [, title, color] = ranks.find(([limit]) => probability <= limit);
    return {title, color, probability};
  }

  const api = {distribution, evaluate, planBudget};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.gf2RecruitmentProbability = api;
})(typeof window === "undefined" ? globalThis : window);
