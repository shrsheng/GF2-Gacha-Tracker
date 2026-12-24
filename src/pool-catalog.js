(function (root) {
  "use strict";

  const poolLabels = {3: "定向採購", 4: "軍備提升", 6: "自選人形", 7: "自選武器"};
  const selectionTitle = title => title?.match(/^(自選採購|重逢採購)/)?.[1];
  const legacyStandardOnly = ["塞布麗娜", "瓊玖", "佩里緹亞"];
  const legacyAliases = {卡羅:"卡蘿", 卡萝:"卡蘿", 莉丝贝特:"莉絲貝特", 江小爱:"江小愛", 告死鸟:"告死鳥"};
  const normalizedName = value => value.normalize("NFKC").toLowerCase().replace(/[\s‐‑–—-]+/gu, "");
  function createSearchKey(aliases = legacyAliases) {
    const replacements = new Map(Object.entries(aliases).map(([alias, label]) => [normalizedName(alias), normalizedName(label)]));
    const keys = [...replacements.keys()].filter(Boolean).sort((a, b) => b.length - a.length);
    if (!keys.length) return normalizedName;
    const pattern = new RegExp(keys.map(key => key.replace(/[.*+?^{}$()|[\]\\]/g, "\\$&")).join("|"), "gu");
    return value => normalizedName(value).replace(pattern, key => replacements.get(key));
  }
  const legacySearchKey = createSearchKey();
  const itemKey = ({server, type, start, end, name}) => JSON.stringify([server, type, start, end, name]);
  const dayMs = 86_400_000;
  const day = date => Date.parse(date) / dayMs;
  const iso = value => new Date(value * dayMs).toISOString().slice(0, 10);
  const weekday = value => new Date(value * dayMs).getUTCDay();
  const weekdays = ["日", "一", "二", "三", "四", "五", "六"];
  const taipeiDay = time => new Date(time + 8 * 3600_000).toISOString().slice(0, 10);
  const dateOnly = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(day(value)) && iso(day(value)) === value;
  const name = value => typeof value === "string" && value.trim().length > 0;
  const instant = value => typeof value === "string" && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    && Number.isFinite(Date.parse(value));
  const dateRangeValid = entry => dateOnly(entry.start) && dateOnly(entry.end) && entry.start <= entry.end
    && (entry.startsAt == null || instant(entry.startsAt))
    && (entry.endsAt == null || instant(entry.endsAt))
    && (!(entry.startsAt && entry.endsAt) || Date.parse(entry.startsAt) < Date.parse(entry.endsAt));

  function validateData(data) {
    const forecast = data?.forecastData;
    const validScope = entry => entry && ["intl", "cn"].includes(entry.server) && dateRangeValid(entry);
    const nameList = value => Array.isArray(value) && value.every(name);
    const cnDebuts = forecast?.cnDebuts;
    const previews = forecast?.previews;
    if (previews != null && (typeof previews !== "object" || Array.isArray(previews)
        || !Object.entries(previews).every(([doll, item]) => name(doll) && name(item?.source)))) return false;
    const teams = forecast?.teamGroups;
    if (teams != null && (typeof teams !== "object" || Array.isArray(teams)
      || !Object.values(teams).every(group => nameList(group) && group.length >= 2))) return false;
    const aliases = data?.aliases;
    if (aliases != null && (typeof aliases !== "object" || Array.isArray(aliases)
      || Object.entries(aliases).some(([key, value]) => !normalizedName(key) || !name(value) || !normalizedName(value)))) return false;
    const searchKey = createSearchKey(aliases ?? undefined);
    return data?.schemaVersion === 1 && Array.isArray(data.entries) && data.entries.every(entry =>
      validScope(entry) && (name(entry.doll) || name(entry.weapon))
      && (entry.doll == null || name(entry.doll)) && (entry.weapon == null || name(entry.weapon)))
      && Array.isArray(data.selections) && data.selections.every(entry =>
        validScope(entry) && name(entry.title) && nameList(entry.dolls) && nameList(entry.weapons))
      && !!forecast && dateOnly(forecast.asOf) && (forecast.standardOnly == null || nameList(forecast.standardOnly))
      && forecast.announcements && !Array.isArray(forecast.announcements)
      && typeof forecast.announcements === "object" && Object.values(forecast.announcements).every(entry =>
        entry && dateOnly(entry.start) && name(entry.source) && (entry.end == null || dateRangeValid(entry))
        && (entry.startsAt == null || instant(entry.startsAt)) && (entry.endsAt == null || instant(entry.endsAt)))
      && (cnDebuts == null || (Array.isArray(cnDebuts) && cnDebuts.every(entry => entry
        && name(entry.doll) && dateOnly(entry.start) && name(entry.source)
        && [entry.weapon, entry.profession, entry.affiliation, entry.weaponType].every(value => value == null || name(value)))
        && new Set(cnDebuts.map(entry => searchKey(entry.doll))).size === cnDebuts.length));
  }

  function scheduleStatus(entry, now = Date.now()) {
    const today = taipeiDay(now);
    const before = entry.startsAt ? now < Date.parse(entry.startsAt) : today < entry.start;
    if (!entry.end) return before ? "upcoming" : "awaiting";
    const after = entry.endsAt ? now >= Date.parse(entry.endsAt) : today > entry.end;
    return before ? "upcoming" : after ? "ended" : "active";
  }

  function tableDates(pool) {
    const time = (timestamp, inclusiveEnd = 0) => {
      if (timestamp == null) return undefined;
      const value = new Date((Number(timestamp) + inclusiveEnd) * 1000);
      return Number.isFinite(value.getTime()) ? value.toISOString() : undefined;
    };
    return {start: pool.startDate, end: pool.endDate,
      startsAt: time(pool.startTimestamp), endsAt: time(pool.endTimestamp, 1)};
  }

  function overlayPoolTable(data, table, items = {}, signatures = {}, resolver, now = Date.now()) {
    if (!resolver || !table?.pools?.length) return data;
    const entries = data.entries.map(entry => ({...entry}));
    const selections = data.selections.map(entry => ({...entry}));
    const mainServer = resolver.serverKey(table.serverKey) || resolver.serverKey(table.server) || "hao-asia";
    const lanes = new Map();
    for (const pool of table.pools) {
      const type = Number(pool.poolType);
      if (![3, 4, 6, 7].includes(type) || pool.matchWindow || resolver.isCandidate(pool)
          || !dateOnly(pool.startDate) || !dateOnly(pool.endDate)
          || pool.startDate > pool.endDate || pool.endDate >= "2099-01-01") continue;
      const serverKey = resolver.serverKey(pool.server);
      if (pool.server && !serverKey) continue;
      if (serverKey && serverKey !== "dw-cn" && serverKey !== mainServer) continue;
      const server = serverKey === "dw-cn" ? "cn" : "intl";
      const dates = tableDates(pool);
      const laneKey = JSON.stringify([server, dates.start, dates.end]);
      const lane = lanes.get(laneKey) || {server, dates, featured: [], selections: new Map()};
      const itemName = item => items[String(item.id)]?.name || item.name;
      if (type === 3 || type === 4) {
        const names = new Set((pool.featuredFiveStar || []).map(itemName).filter(name));
        const featured = itemName({id: pool.featuredItemId, name: pool.featuredItemName});
        if (name(featured)) names.add(featured);
        if (names.size === 1) lane.featured.push({type, name: [...names][0], dates,
          version: pool.scheduleVersion || table.generatedAt || ""});
      } else {
        const title = selectionTitle(pool.sourceTitle);
        const candidates = (pool.selectionCandidates || []).map(itemName).filter(name);
        if (title && candidates.length) {
          const selection = lane.selections.get(title) || {server, ...dates, title, dolls: [], weapons: []};
          selection[type === 6 ? "dolls" : "weapons"] = [...new Set(candidates)];
          lane.selections.set(title, selection);
        }
      }
      lanes.set(laneKey, lane);
    }
    const latestDate = region => data.entries.reduce((latest, entry) =>
      entry.server === region && entry.start > latest ? entry.start : latest, "");
    const latestStarts = {intl: latestDate("intl"), cn: latestDate("cn")};
    const today = taipeiDay(now);
    let asOf = data.forecastData.asOf;
    for (const {server, dates, featured, selections: choices} of lanes.values()) {
      // Earlier public rows retain their source dates when no Table row matches their opening.
      const canAdd = dates.start >= latestStarts[server];
      const weapons = new Map(featured.filter(pool => pool.type === 4).map(pool => [pool.name, pool]));
      for (const doll of featured.filter(pool => pool.type === 3)) {
        const existing = entries.find(entry => entry.server === server && entry.doll === doll.name && entry.start === dates.start);
        if (!existing && !canAdd) continue;
        const weapon = weapons.get(signatures[doll.name] || existing?.weapon);
        if (weapon) weapons.delete(weapon.name);
        const updated = {...doll.dates, ...(weapon ? {weapon: weapon.name} : {})};
        if (existing) {
          if (existing.end === dates.end || doll.version.slice(0, 10) > data.forecastData.asOf) {
            Object.assign(existing, updated);
          } else if (weapon) {
            existing.weapon = weapon.name;
          }
        } else {
          entries.push({server, doll: doll.name, ...updated, source: "game-table"});
        }
        if (server === "intl" && dates.start <= today && dates.start > asOf) asOf = dates.start;
      }
      for (const weapon of weapons.values()) {
        const existing = entries.find(entry => entry.server === server && entry.weapon === weapon.name && entry.start === dates.start);
        if (!existing && canAdd) entries.push({server, weapon: weapon.name, ...weapon.dates, source: "game-table"});
      }
      for (const choice of choices.values()) {
        const existing = selections.find(entry => entry.server === server && entry.title === choice.title && entry.start === choice.start);
        if (existing) {
          if (existing.end === dates.end) Object.assign(existing, {...choice,
            dolls: choice.dolls.length ? choice.dolls : existing.dolls,
            weapons: choice.weapons.length ? choice.weapons : existing.weapons});
        } else if (canAdd) {
          selections.push(choice);
        }
      }
    }
    return {...data, entries, selections, forecastData: {...data.forecastData, asOf}};
  }

  function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
  }

  function mode(values) {
    const counts = new Map();
    for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
    return [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a))[0];
  }

  function buildForecast(international, cnFirstStarts, future, standardOnly, {asOf, announcements = {}, previews = {}} = {}) {
    const periods = [...new Map(international.filter(entry => entry.doll && entry.start <= asOf)
      .map(entry => [entry.start, entry])).values()].sort((a, b) => a.start.localeCompare(b.start)).slice(-12);
    const starts = periods.map(entry => day(entry.start));
    const weekdaysObserved = starts.map(weekday);
    const typicalWeekday = mode(weekdaysObserved);
    const gaps = starts.slice(1).map((start, i) => start - starts[i]);
    const cycle = mode(gaps.filter(gap => gap >= 7 && gap <= 42 && gap % 7 === 0));
    const poolDays = mode(periods.map(entry => day(entry.end) - day(entry.start) + 1).filter(days => days > 0));
    const intlFirstStarts = new Map();
    for (const entry of international) {
      const first = intlFirstStarts.get(entry.doll);
      if (entry.start <= asOf && (!first || entry.start < first)) intlFirstStarts.set(entry.doll, entry.start);
    }
    const samples = [...intlFirstStarts].map(([name, start]) => ({name, start, cn: cnFirstStarts.get(name)}))
      .filter(sample => sample.cn && sample.cn < sample.start && !standardOnly.has(sample.name))
      .sort((a, b) => a.start.localeCompare(b.start)).slice(-8)
      .map(sample => day(sample.start) - day(sample.cn));
    const lag = median(samples);
    const forecasts = new Map();
    const usable = starts.length >= 4 && Boolean(cycle);
    for (const entry of future) {
      const announced = Object.hasOwn(announcements, entry.doll) ? announcements[entry.doll] : null;
      if (announced) forecasts.set(entry.doll, {...announced, confirmed: true});
    }
    if (usable) {
      // Continue the international release cadence, reserving published dates before filling gaps.
      const knownDates = new Set(international.filter(entry => entry.doll).map(entry => day(entry.start)));
      for (const entry of forecasts.values()) knownDates.add(day(entry.start));
      const asOfDay = day(asOf);
      const anchor = Math.max(...[...knownDates].filter(start => start <= asOfDay));
      const reserved = [...knownDates].filter(start => start > asOfDay).sort((a, b) => a - b);
      const nextUpdate = previous => {
        const target = previous + cycle;
        return target + (typicalWeekday - weekday(target) + 10) % 7 - 3;
      };
      let start = nextUpdate(anchor);
      while (start < asOfDay) start += cycle;
      let firstOpen;
      const previewed = entry => Object.hasOwn(previews, entry.doll);
      const queue = future.filter(entry => !forecasts.has(entry.doll))
        .sort((a, b) => Number(previewed(b)) - Number(previewed(a))
          || cnFirstStarts.get(a.doll).localeCompare(cnFirstStarts.get(b.doll)));
      for (const entry of queue) {
        while (reserved.length && reserved[0] <= start + 3) start = nextUpdate(reserved.shift());
        firstOpen ??= start;
        forecasts.set(entry.doll, {start: iso(start), earliest: iso(Math.max(firstOpen, start - cycle)),
          latest: iso(start + cycle), ...(previewed(entry) ? {preview:true} : {})});
        start += cycle;
      }
    }
    return {forecasts, asOf, cycle, poolDays, lag, usable, samples: samples.length,
      weekday: typicalWeekday, weekdayCount: weekdaysObserved.filter(value => value === typicalWeekday).length,
      periodCount: starts.length};
  }

  function pairItems(entry) {
    const entries = entry.doll ? [{...entry, type: 3, name: entry.doll}] : [];
    if (entry.weapon) entries.push({...entry, type: 4, name: entry.weapon});
    return entries;
  }

  function selectionItems(entry) {
    const {server, start, end, title: name, dolls, weapons} = entry;
    const items = [];
    if (dolls.length) items.push({server, start, end, name, type: 6, candidates: dolls});
    if (weapons.length) items.push({server, start, end, name, type: 7, candidates: weapons});
    return items;
  }

  function firstDollPools(entries, searchKey) {
    const first = new Map();
    for (const entry of entries) {
      if (!entry.doll) continue;
      const key = searchKey(entry.doll);
      const previous = first.get(key);
      if (!previous || entry.start < previous.start) first.set(key, entry);
    }
    return first;
  }

  function compareDebuts({firstPools:{intl:international, cn:china}, forecast}, standardOnly) {
    const rows = [...new Set([...international.keys(), ...china.keys()])].map(key => {
      const intl = international.get(key);
      const cn = china.get(key);
      const prediction = intl ? null : forecast.forecasts.get(cn.doll);
      const intlStart = intl?.start || prediction?.start;
      return {doll: intl?.doll || cn.doll, intl, cn, intlStart, prediction,
        standard: !intlStart && standardOnly.has(cn?.doll),
        gap: intlStart && cn ? day(intlStart) - day(cn.start) : null,
        sameDay: [], advanced: [], delayed: []};
    });
    const dated = rows.filter(row => row.intl || row.prediction?.confirmed);
    for (const [index, row] of dated.entries()) {
      for (const other of dated.slice(index + 1)) {
        if (row.intlStart === other.intlStart) {
          row.sameDay.push(other.doll);
          other.sameDay.push(row.doll);
        } else if (row.cn && other.cn && row.cn.start !== other.cn.start) {
          const [earlier, later] = row.intlStart < other.intlStart ? [row, other] : [other, row];
          if (earlier.cn.start > later.cn.start) {
            earlier.advanced.push(later.doll);
            later.delayed.push(earlier.doll);
          }
        }
      }
    }
    return rows;
  }

  function filterComparison(rows, {query = "", year = "all", sort = "desc", comparisonKind = "all"}, now, searchKey = legacySearchKey) {
    const term = searchKey(query);
    const direction = sort === "asc" ? 1 : -1;
    const today = taipeiDay(now);
    const rank = row => {
      if (row.intl && scheduleStatus(row.intl, now) === "upcoming") return 0;
      if (row.prediction?.confirmed && row.intlStart >= today) return 0;
      return row.intl ? 1 : 2;
    };
    const matches = row => [row.doll, row.cn?.doll, row.intl?.weapon, row.cn?.weapon]
      .some(value => value && searchKey(value).includes(term));
    return rows.filter(row => matches(row)
      && (year === "all" || [row.intlStart, row.cn?.start].some(value => value?.startsWith(year)))
      && (comparisonKind !== "changes" || row.sameDay.length || row.advanced.length || row.delayed.length)
      && (comparisonKind !== "upcoming" || !row.standard && rank(row) !== 1))
      .sort((a, b) => rank(a) - rank(b)
        || (rank(a) === 0 ? 1 : direction) * (a.intlStart || a.cn.start).localeCompare(b.intlStart || b.cn.start)
        || a.doll.localeCompare(b.doll, "zh-Hant"));
  }

  function buildCatalog({entries, selections, forecastData, aliases}) {
    const searchKey = createSearchKey(aliases ?? undefined);
    const standardOnly = new Set(forecastData?.standardOnly || legacyStandardOnly);
    const cnDebuts = new Map((forecastData?.cnDebuts || []).map(entry => [searchKey(entry.doll), entry]));
    const international = entries.filter(entry => entry.server === "intl");
    const china = entries.filter(entry => entry.server === "cn").map(entry => {
      const profile = entry.doll && cnDebuts.get(searchKey(entry.doll));
      if (!profile) return entry;
      const {profession, affiliation, weaponType} = profile;
      return {profession, affiliation, weaponType, ...entry};
    });
    const knownCnDebuts = firstDollPools(china, searchKey);
    const cnPreviews = [...cnDebuts].filter(([key]) => !knownCnDebuts.has(key))
      .map(([, entry]) => ({...entry, server: "cn", end: null}));
    const internationalDolls = new Set(international.map(entry => entry.doll));
    const cnFirstStarts = new Map();
    const cnLatest = new Map();
    for (const entry of [...china, ...cnPreviews]) {
      if (!entry.doll) continue;
      const first = cnFirstStarts.get(entry.doll);
      if (!first || first > entry.start) cnFirstStarts.set(entry.doll, entry.start);
      const latest = cnLatest.get(entry.doll);
      if (!latest || latest.start < entry.start) cnLatest.set(entry.doll, entry);
    }
    const future = [...cnLatest.values()].filter(entry => !internationalDolls.has(entry.doll) && !standardOnly.has(entry.doll));
    const regions = {intl: international, cn: [...china, ...cnPreviews], future};
    const firstPools = {intl: firstDollPools(international, searchKey), cn: firstDollPools(regions.cn, searchKey)};
    const items = [...international, ...regions.cn].flatMap(pairItems).concat(selections.flatMap(selectionItems));
    const allItems = new Map(items.map(entry => [itemKey(entry), entry]));
    const profiles = typeof module !== "undefined" && module.exports ? require("./doll-elements") : root.gf2DollElements || {};
    const teamGroups = Object.values(forecastData?.teamGroups || {}).map(names => new Set(names.map(searchKey)));
    const history = {cn: poolHistory(china, searchKey), intl: poolHistory(international, searchKey)};
    const catalog = {regions, allItems, firstPools, cnFirstStarts, selections, searchKey, profiles, teamGroups, history,
      standardOnly: new Set([...standardOnly].map(searchKey)),
      forecast: buildForecast(international, cnFirstStarts, future, standardOnly, forecastData)};
    return {...catalog, comparison: compareDebuts(catalog, standardOnly)};
  }

  function poolHistory(rows, key) {
    const history = new Map();
    for (const row of [...rows].sort((a,b) => a.start.localeCompare(b.start))) {
      if (!row.doll || !row.end) continue;
      const id = key(row.doll);
      if (!history.has(id)) history.set(id, []);
      const dates = history.get(id);
      if (dates.at(-1)?.start !== row.start) dates.push(row);
    }
    return history;
  }

  function partnerScore(catalog, debut, candidate) {
    const {profiles, teamGroups, searchKey} = catalog;
    const first = profiles[debut.doll];
    const other = profiles[candidate.doll];
    // Team mechanics such as melee support can span multiple elements.
    const sharedTeam = teamGroups.some(group => group.has(searchKey(debut.doll)) && group.has(searchKey(candidate.doll)));
    const sharedElement = first?.element && first.element === other?.element;
    if (!sharedTeam && !sharedElement) return 0;
    const support = role => role === "支援" || role === "防衛";
    const complementary = first && other && support(first.role) !== support(other.role);
    return (sharedTeam ? 4 : 0) + (sharedElement ? 2 : 0) + (complementary ? 1 : 0);
  }

  function orderedLineup(catalog, rows, leadsById) {
    const debut = [], first = [], later = [];
    for (const row of rows) {
      if (!row.doll) {
        later.push(row);
        continue;
      }
      const dates = catalog.history[row.server].get(catalog.searchKey(row.doll));
      if (!dates || dates[0].start >= row.start) debut.push(row);
      else if (dates[1]?.start === row.start) first.push(row);
      else later.push(row);
    }
    const partners = [];
    for (const lead of debut) {
      if (leadsById && !leadsById.has(catalog.searchKey(lead.doll))) continue;
      let best = 0;
      let index = -1;
      later.forEach((candidate, i) => {
        if (!candidate.doll) return;
        const score = partnerScore(catalog, lead, candidate);
        if (score > best) {
          best = score;
          index = i;
        }
      });
      if (index >= 0) partners.push(...later.splice(index, 1));
    }
    return {debut, first, partners, later};
  }

  function mainlandReruns(catalog, leads, today) {
    const dates = new Set(leads.map(lead => catalog.firstPools.cn.get(catalog.searchKey(lead.doll))?.start));
    const leadsById = new Set(leads.map(lead => catalog.searchKey(lead.doll)));
    const partners = [], later = [];
    let capacity = 0;
    for (const start of dates) {
      if (!start || start > today) continue;
      const rows = catalog.regions.cn.filter(row => row.doll && row.end && row.start === start);
      const byId = new Map(rows.map(row => [catalog.searchKey(row.doll), row]));
      capacity = Math.max(capacity, byId.size);
      const lineup = orderedLineup(catalog, [...byId.values()], leadsById);
      partners.push(...lineup.partners);
      later.push(...lineup.later);
    }
    return {partners, later, capacity};
  }

  function forecastLineups(catalog, region, now = Date.now(), limit = Infinity, after = taipeiDay(now)) {
    if (!["intl", "cn"].includes(region)) return [];
    const {profiles, searchKey} = catalog;
    const today = taipeiDay(now);
    const rows = catalog.regions[region].filter(entry => entry.doll && !catalog.standardOnly.has(catalog.searchKey(entry.doll)));
    const confirmed = rows.filter(entry => entry.end);
    const past = confirmed.filter(entry => entry.start <= today);
    const openings = [...new Set(past.map(entry => day(entry.start)))].sort((a,b) => a-b).slice(-12);
    const gaps = openings.slice(1).map((start,index)=>start-openings[index]);
    const cycle = mode(gaps);
    if (openings.length < 4 || cycle !== 21) return [];
    const interval = cycle * (region === "intl" ? 4 : 3);
    const history = catalog.history[region];
    const observed = [...history.values()].filter(appearances =>
      !catalog.standardOnly.has(searchKey(appearances[0].doll)) &&
      appearances.length >= 2 && appearances[0].start >= "2025-01-01" && appearances[1].start <= today);
    const hits = observed.filter(([first,next])=>day(next.start)-day(first.start)===interval).length;
    const high = observed.length >= 8 && hits / observed.length >= .8;
    const debutRows = region === "intl" ? catalog.regions.future.flatMap(entry => {
      const prediction = catalog.forecast.forecasts.get(entry.doll);
      return prediction ? [{...entry,start:prediction.start,announced:prediction.confirmed,preview:prediction.preview}] : [];
    }) : [];
    // Each projected debut can itself supply the first rerun four periods later.
    const firstReruns = [];
    for (const [id, appearances] of history) {
      if (appearances.length === 1 && !catalog.standardOnly.has(id)) firstReruns.push(appearances[0]);
    }
    for (const entry of debutRows) {
      if (!history.has(searchKey(entry.doll))) firstReruns.push(entry);
    }
    const dates = new Set(debutRows.map(entry => entry.start));
    const lastDebut = [...dates].sort().at(-1);
    const rerunsByDate = new Map();
    for (const entry of firstReruns) {
      const date = iso(day(entry.start) + interval);
      if (lastDebut && date > lastDebut) continue;
      if (!rerunsByDate.has(date)) rerunsByDate.set(date, new Map());
      rerunsByDate.get(date).set(searchKey(entry.doll), entry);
      dates.add(date);
    }
    const proposals = [];
    const suggested = new Set();
    for (const date of [...dates].sort()) {
      if (proposals.length >= limit) break;
      if (date <= after || confirmed.some(entry=>entry.start===date)) continue;
      const open = day(date);
      const make = (entry,kind,reason,confidence) => ({doll:entry.doll,weapon:entry.weapon,
        element:profiles[entry.doll]?.element,kind,reason,confidence, date,predicted:true});
      const entries = debutRows.filter(entry=>entry.start===date).map(entry =>
        make(entry,"debut",entry.announced ? "已公布登場" : entry.preview ? "已預告 · 日期預估" : "預估首發",
          entry.announced ? "announced" : "estimated"));
      for (const entry of rerunsByDate.get(date)?.values() || []) {
        entries.push(make(entry, "first-rerun", "預估復刻", high ? "high" : "estimated"));
      }
      const leads = entries.filter(entry => entry.kind === "debut");
      if (leads.length) {
        const {partners, later, capacity} = mainlandReruns(catalog, leads, today);
        const occupied = new Set(entries.map(entry => searchKey(entry.doll)));
        function include(row, kind) {
          const id = searchKey(row.doll);
          if (occupied.has(id) || suggested.has(id) || catalog.standardOnly.has(id)) return;
          const previous = history.get(id)?.filter(pool => pool.start <= today);
          if (!previous || previous.length < 2) return;
          const latest = previous.at(-1);
          // Keep the teammate even when a double debut produced two first reruns.
          // Only fill spare slots from the rest of that CN lineup.
          if (kind === "later-rerun" && (entries.length >= capacity || open - day(latest.start) < 3 * cycle)) return;
          entries.push(make(latest, kind, "預估復刻", "inferred"));
          occupied.add(id);
          suggested.add(id);
        }
        for (const partner of partners) include(partner, "team-rerun");
        for (const rerun of later) include(rerun, "later-rerun");
      }
      if (entries.length) proposals.push({date,entries});
    }
    return proposals;
  }

  function planSchedule(catalog, now = Date.now()) {
    const today = taipeiDay(now);
    const schedule = new Map();
    function add(doll, entry) {
      if (!schedule.has(doll)) schedule.set(doll, []);
      schedule.get(doll).push(entry);
    }
    for (const rows of catalog.history.intl.values()) {
      rows.forEach((row, index) => {
        const status = scheduleStatus(row, now);
        add(row.doll, {date:row.start, status, occurrence:index + 1});
      });
    }
    // Keep elapsed estimates pending until actual pool data replaces them.
    const latest = catalog.regions.intl.filter(row => row.doll && row.start <= today)
      .map(row => row.start).sort().at(-1);
    const counts = new Map();
    for (const period of forecastLineups(catalog, "intl", now, Infinity, latest)) {
      for (const entry of period.entries) {
        const key = catalog.searchKey(entry.doll);
        const occurrence = (counts.get(key) ?? catalog.history.intl.get(key)?.length ?? 0) + 1;
        counts.set(key, occurrence);
        const predicted = entry.confidence !== "announced";
        const days = day(period.date) - day(today);
        const early = predicted && days > catalog.forecast.cycle ? days - catalog.forecast.cycle : null;
        add(entry.doll, {date:period.date, occurrence, predicted, early, status:days > 0 ? "upcoming" : "awaiting"});
      }
    }
    return schedule;
  }

  function plannedPeriods(catalog, options, now) {
    if (options.region !== "intl" || options.kind === "selection") return [];
    const {forecast} = catalog;
    const today = taipeiDay(now);
    return filterPeriods(catalog, {...options, region: "future"}).flatMap(period => {
      const prediction = period.prediction;
      if (!prediction) return [];
      const end = prediction.end || (forecast.poolDays ? iso(day(prediction.start) + forecast.poolDays - 1) : prediction.start);
      const timing = {...prediction, end};
      const status = scheduleStatus(timing, now);
      if (status === "ended" || (!prediction.confirmed && today < prediction.start)) return [];
      return [{...period, ...timing, status}];
    });
  }

  function filterPeriods(catalog, {region, query = "", year = "all", kind = "all", sort = "desc"}) {
    const {searchKey} = catalog;
    const term = searchKey(query);
    const matches = name => name && searchKey(name).includes(term);
    const direction = sort === "asc" ? 1 : -1;
    if (region === "future") {
      return catalog.regions.future.filter(entry => matches(entry.doll) || matches(entry.weapon))
        .map(entry => {
          const prediction = catalog.forecast.forecasts.get(entry.doll);
          return {start: prediction?.start || "", prediction, entries: [entry]};
        })
        .filter(period => year === "all" || period.start.startsWith(year))
        .sort((a, b) => Number(Boolean(b.prediction?.confirmed)) - Number(Boolean(a.prediction?.confirmed))
          || Number(Boolean(b.start)) - Number(Boolean(a.start)) || direction * a.start.localeCompare(b.start));
    }
    const inYear = entry => year === "all" || entry.start.startsWith(year);
    const isDebut = entry => entry.doll && catalog.firstPools[region].get(searchKey(entry.doll))?.start === entry.start;
    const groups = new Map();
    if (kind !== "selection") {
      for (const entry of catalog.regions[region]) {
        if (!inYear(entry) || !(matches(entry.doll) || matches(entry.weapon))) continue;
        const key = JSON.stringify([entry.start, entry.end, Date.parse(entry.startsAt), Date.parse(entry.endsAt)]);
        if (!groups.has(key)) groups.set(key, {start: entry.start, end: entry.end, entries: []});
        groups.get(key).entries.push(entry);
      }
      for (const group of groups.values()) {
        const {debut, first, partners, later} = orderedLineup(catalog, group.entries);
        group.entries = [...debut, ...first, ...partners, ...later];
      }
    }
    const selections = kind === "featured" ? [] : catalog.selections
      .filter(entry => entry.server === region && inYear(entry)
        && (matches(entry.title) || entry.dolls.some(matches) || entry.weapons.some(matches)))
      .map(entry => ({start: entry.start, end: entry.end, selection: entry}));
    return [...groups.values(), ...selections].sort((a, b) => direction * a.start.localeCompare(b.start)
      || Boolean(a.selection) - Boolean(b.selection)
      || Number(Boolean(b.entries?.some(isDebut))) - Number(Boolean(a.entries?.some(isDebut))) || (a.end || "").localeCompare(b.end || ""));
  }

  function timelinePeriods(catalog, options, now) {
    const periods = filterPeriods(catalog, options);
    if (options.region === "future") return periods;

    const schedule = periods.map(period => {
      const items = period.selection ? [period.selection] : period.entries;
      return {...period, status: scheduleStatus(items[0], now)};
    }).concat(plannedPeriods(catalog, options, now).map(period => ({...period, provisional: true})));

    const statusRank = {active: 0, awaiting: 1, upcoming: 2, ended: 3};
    const rank = period => period.status === "upcoming" && (period.confirmed || !period.end
      || period.entries?.some(entry => entry.doll &&
        catalog.firstPools[entry.server].get(catalog.searchKey(entry.doll))?.start === entry.start))
      ? -1 : statusRank[period.status];
    const direction = options.sort === "asc" ? 1 : -1;
    return schedule.sort((a, b) => rank(a) - rank(b)
      || Number(Boolean(a.provisional)) - Number(Boolean(b.provisional))
      || (rank(a) === -1 ? 1 : direction) * a.start.localeCompare(b.start));
  }

  function recordIdentity(definition, server) {
    if (!definition?.startDate || !definition?.endDate || server === "dw-cn" ||
        definition.server === "overseas-candidate" || definition.verificationStatus === "cross-tool-candidate" || definition.matchWindow) return null;
    const type = Number(definition.poolType);
    if (!poolLabels[type]) return null;
    const {startDate: start, endDate: end} = definition;
    if (type === 6 || type === 7) {
      const name = selectionTitle(definition.sourceTitle);
      return name ? itemKey({server: "intl", type, start, end, name}) : null;
    }
    const names = new Set((definition.featuredFiveStar || []).map(item => item.name).filter(Boolean));
    if (definition.featuredItemName) names.add(definition.featuredItemName);
    if (names.size !== 1) return null;
    return itemKey({server: "intl", type, start, end, name: [...names][0]});
  }

  function filterDetailItems(catalog, {region, query = "", year = "all", kind = "all", sort = "desc", recordsOnly}, hasRecords) {
    const {searchKey} = catalog;
    const term = searchKey(query);
    const matches = name => searchKey(name).includes(term);
    const direction = sort === "asc" ? 1 : -1;
    return [...catalog.allItems.values()].filter(entry => entry.server === region
      && (year === "all" || entry.start.startsWith(year))
      && (kind === "all" || Number(kind) === entry.type)
      && (matches(entry.name) || matches(poolLabels[entry.type]) || entry.candidates?.some(matches))
      && (region !== "intl" || !recordsOnly || hasRecords(entry)))
      .sort((a, b) => direction * a.start.localeCompare(b.start) || a.type - b.type);
  }

  function mount({page, data, escape, art, hasRecords, periodDetails, signatureFor, openPlan, isPlanned}) {
    let catalog = data ? buildCatalog(data) : null;
    const searchKey = value => catalog.searchKey(value);
    const byId = id => page.querySelector(`#${id}`);
    const viewButtons = [...page.querySelectorAll("[data-catalog-view]")];
    const regionButtons = [...page.querySelectorAll("[data-catalog-region]")];
    const panel = byId("poolCatalogView");
    const lineups = byId("poolCatalogLineups");
    const detailLayout = byId("poolCatalogDetails");
    const list = byId("poolCatalogList");
    const detail = byId("poolCatalogDetail");
    const search = byId("poolCatalogSearch");
    const timelineKind = byId("poolCatalogTimelineKind");
    const detailKind = byId("poolCatalogDetailKind");
    const comparisonKind = byId("poolCatalogComparisonKind");
    const year = byId("poolCatalogYear");
    const sort = byId("poolCatalogSort");
    const recordsOnly = byId("poolCatalogRecordsOnly");
    const clear = byId("poolCatalogClear");
    const initial = {region: "intl", query: "", year: "all", kind: "all", sort: "desc"};
    const preferences = {timeline: {...initial, comparisonKind: "all"},
      detail: {...initial, recordsOnly: false}};
    let forecastsOpen = false;
    let rosterOpen = true;
    let selected = null;
    let view = "timeline";
    let lastDay = "";
    let lastSchedule = "";
    const date = value => value.replaceAll("-", "/");
    const empty = message => `<div class="pc-empty">${message}</div>`;

    function dateRange(start, end) {
      if (!end) return `<time datetime="${escape(start)}">${date(start)}</time>`;
      const firstYear = start.slice(0, 4), lastYear = end.slice(0, 4);
      const yearText = firstYear === lastYear ? firstYear : `${firstYear} – ${lastYear}`;
      const time = value => `<time datetime="${escape(value)}" aria-label="${date(value)}">${date(value).slice(5)}</time>`;
      return `<span class="pc-year" aria-hidden="true">${yearText}</span><span class="pc-date-range">${time(start)} <span aria-label="至">–</span> ${time(end)}</span>`;
    }

    function openItem(key) {
      const entry = catalog.allItems.get(key);
      if (!entry) return;
      selected = key;
      const option = preferences.detail;
      option.region = entry.server;
      option.query = entry.name;
      option.kind = String(entry.type);
      option.year = "all";
      option.recordsOnly = false;
      show("detail");
      panel.scrollIntoView({block: "start"});
      detail.focus({preventScroll: true});
    }

    function lineupCard(entry, forecastRegion = null) {
      if (forecastRegion) {
        const weapon = entry.weapon || signatureFor?.(entry.doll);
        const target = {doll:entry.doll, weapon, date:entry.date, predicted:entry.confidence !== "announced"};
        const plan = forecastRegion === "intl" ? planButton(target, "加入計畫") : "";
        return `<article class="pc-lineup-card pc-predicted">
          <div class="pc-portrait-button">${art(entry.doll, 3, "pc-portrait")}
            <small>${escape(entry.reason)}</small><strong>${escape(entry.doll)}</strong>
          </div>
          <div class="pc-lineup-foot">
            ${weapon ? `<span class="pc-weapon">${art(weapon, 4, "pc-weapon-art", true)}<span>${escape(weapon)}</span></span>` : ""}
            ${plan}
          </div>
        </article>`;
      }
      const [featured, weapon] = pairItems(entry);
      const portrait = art(featured.name, featured.type, featured.type === 4 ? "pc-portrait pc-standalone-weapon" : "pc-portrait");
      const signature = entry.doll ? signatureFor?.(entry.doll) : "";
      const weaponButton = weapon
        ? `<button type="button" class="pc-weapon" data-catalog-open="${escape(itemKey(weapon))}">${art(weapon.name, weapon.type, "pc-weapon-art", true)}<span>${escape(weapon.name)}</span></button>`
        : `<span class="pc-weapon pc-muted">${signature ? `${art(signature, 4, "pc-weapon-art", true)}<span>專武 · ${escape(signature)}</span>`
          : featured.type === 4 ? "軍備提升" : "軍備時程未收錄"}</span>`;
      return `<article class="pc-lineup-card"><button type="button" class="pc-portrait-button" data-catalog-open="${escape(itemKey(featured))}">${portrait}<strong>${escape(featured.name)}</strong></button><div class="pc-lineup-foot">${weaponButton}</div></article>`;
    }

    function candidateList(names, type, term, hidden) {
      return `<ul class="pc-candidates${hidden ? ' hidden' : ''}" data-catalog-candidates="${type}" aria-label="${type === 3 ? '候選人形' : '候選武器'}">${names.map(name =>
        `<li${term && searchKey(name).includes(term) ? ' class="pc-match"' : ''}>${art(name, type, "pc-candidate-art", true)}<span>${escape(name)}</span></li>`
      ).join("")}</ul>`;
    }

    function selectionCard(entry, term) {
      const dollMatches = Boolean(term) && entry.dolls.some(name => searchKey(name).includes(term));
      const weaponMatches = Boolean(term) && entry.weapons.some(name => searchKey(name).includes(term));
      const showWeapons = weaponMatches && !dollMatches;
      const avatars = entry.dolls.slice(0, 5).map(name => `<span>${art(name, 3, "pc-avatar-image", true)}</span>`).join("");
      const remaining = entry.dolls.length > 5 ? `<span class="pc-avatar-more">+${entry.dolls.length - 5}</span>` : "";
      return `<details class="pc-selection"${dollMatches || weaponMatches ? " open" : ""}>
        <summary><span class="pc-selection-title"><strong>${escape(entry.title)}</strong><small>${entry.dolls.length} 位候選人形 · ${entry.weapons.length} 把候選武器</small></span>
          <span class="pc-avatars" aria-hidden="true">${avatars}${remaining}</span>
          <span class="pc-disclosure"><span class="pc-collapse-label">收合名單</span><span class="pc-expand-label">展開名單</span></span></summary>
        <div class="pc-selection-body"><div class="pc-candidate-heading">
          <div class="pc-segmented" role="group" aria-label="候選名單類型">
            <button type="button" data-catalog-candidate-type="3" class="${showWeapons ? "" : "active"}" aria-pressed="${!showWeapons}">人形 ${entry.dolls.length}</button>
            <button type="button" data-catalog-candidate-type="4" class="${showWeapons ? "active" : ""}" aria-pressed="${showWeapons}">軍備 ${entry.weapons.length}</button>
          </div><span>人形與軍備各選一個 UP 目標</span></div>
          ${candidateList(entry.dolls, 3, term, showWeapons)}${candidateList(entry.weapons, 4, term, !showWeapons)}
        </div></details>`;
    }

    function renderComparison(state, now) {
      const rows = filterComparison(catalog.comparison, state, now, searchKey);
      byId("poolCatalogCount").textContent = `${rows.length} 位人形`;
      const currentDisclosure = lineups.querySelector("[data-catalog-forecast]");
      if (currentDisclosure) forecastsOpen = currentDisclosure.open;
      if (!rows.length) {
        lineups.innerHTML = empty("沒有符合條件的人形。");
        return;
      }
      const announced = rows.filter(row => row.prediction?.confirmed || row.intl && scheduleStatus(row.intl, now) === "upcoming");
      const estimated = rows.filter(row => row.prediction && !row.prediction.confirmed).sort((a, b) => a.intlStart.localeCompare(b.intlStart));
      const history = rows.filter(row => !announced.includes(row) && !estimated.includes(row));
      const disclosure = content => estimated.length ? `<details class="pc-compare-forecast" data-catalog-forecast${forecastsOpen ? " open" : ""}>
        <summary><strong>預估卡池</strong><span>${estimated.length} 位</span></summary>${content}</details>` : "";
      const time = value => `<time datetime="${value}">${date(value)}</time>`;
      const timing = entry => `<button type="button" class="pc-compare-date" data-catalog-open="${escape(itemKey(pairItems(entry)[0]))}" aria-label="查看${entry.server === "intl" ? "國際服" : "陸服"}${escape(entry.doll)}首發卡池">
        <strong>${time(entry.start)}</strong>${entry.end ? `<small>至 ${time(entry.end)}</small>` : ""}</button>`;
      const internationalTiming = row => {
        if (row.intl) {
          const upcoming = scheduleStatus(row.intl, now) === "upcoming";
          return `${upcoming ? '<span class="pc-compare-announced">已公布登場日</span>' : ""}${timing(row.intl)}`;
        }
        if (!row.prediction) return `<span class="pc-muted">${row.standard ? "常駐人形" : "尚未公布"}</span>`;
        const {confirmed, start, end, earliest, latest} = row.prediction;
        const label = confirmed ? start >= taipeiDay(now) ? "已公布登場日" : "已到公布日期 · 待確認"
          : latest < taipeiDay(now) ? "預估日期已過" : row.prediction.preview ? "已預告 · 日期預估" : "預估登場";
        return `<div class="pc-compare-date pc-compare-estimate">
          <small class="${confirmed ? "pc-compare-announced" : "pc-muted"}">${label}</small><strong>${time(start)}<small>（週${weekdays[weekday(day(start))]}）</small></strong>
          ${end ? `<small>至 ${time(end)}</small>` : ""}
          ${earliest && latest ? `<small>可能 ${time(earliest)} – ${time(latest)}</small>` : ""}
        </div>`;
      };
      const differences = row => {
        const notes = [["國際服同日首發", row.sameDay, "pc-compare-partners"], ["國際服先於", row.advanced], ["國際服晚於", row.delayed]]
          .filter(([, names]) => names.length)
          .map(([label, names, classes]) => `<span${classes ? ` class="${classes}"` : ""}>${label} <strong>${escape(names.join("、"))}</strong></span>`).join("");
        if (row.gap === null) return notes || '<span class="pc-muted">—</span>';
        const gap = row.gap === 0 ? "同日開池" : `國際服${row.gap > 0 ? "晚" : "早"} ${Math.abs(row.gap)} 天`;
        const estimated = row.prediction && !row.prediction.confirmed;
        return `<strong class="pc-compare-gap${estimated ? " pc-muted" : ""}">${estimated ? "預估 " : ""}${gap}</strong>${notes}`;
      };
      const doll = row => `<span class="pc-compare-doll">${art(row.doll, 3, "pc-compare-avatar", true)}<strong>${escape(row.doll)}</strong></span>`;
      const chinaTiming = row => row.cn
        ? `${row.cn.end ? "" : '<span class="pc-compare-announced">已公布登場日</span>'}${timing(row.cn)}`
        : '<span class="pc-muted">未收錄</span>';
      const table = group => group.length ? `<div class="pc-compare-scroll" role="region" aria-label="兩服人形首發排程" tabindex="0">
      <table class="pc-compare-table" aria-label="國際服與陸服首發日期比較">
        <thead><tr><th scope="col">人形</th><th scope="col">國際服首發</th><th scope="col">陸服首發</th><th scope="col">排程差異</th></tr></thead>
        <tbody>${group.map(row => `<tr><th scope="row">${doll(row)}</th>
          <td>${internationalTiming(row)}</td><td>${chinaTiming(row)}</td>
          <td><div class="pc-compare-differences">${differences(row)}</div></td></tr>`).join("")}</tbody>
      </table></div>` : "";
      lineups.innerHTML = table(announced) + disclosure(table(estimated)) + table(history);
    }

    function planButton(entry, label) {
      if (!openPlan || !entry.doll) return "";
      const tracked = isPlanned?.(entry);
      if (tracked) label = "已加入";
      return `<button type="button" class="pc-plan-button${tracked ? " is-tracked" : ""}" title="${escape(label + "：" + entry.doll)}" aria-label="${escape(label + "：" + entry.doll)}" data-catalog-plan="${escape(JSON.stringify(entry))}"><span>${label}</span></button>`;
    }

    function renderPredictedLineups(state, now) {
      if (state.kind === "selection") return "";
      const {region} = state;
      const open = lineups.querySelector("[data-predicted-lineups]");
      if (open) rosterOpen = open.open;
      const term = searchKey(state.query);
      const periods = forecastLineups(catalog,region,now).filter(period =>
        (!state.year || state.year === "all" || period.date.startsWith(state.year)) &&
        period.entries.some(entry=>[entry.doll,entry.weapon || signatureFor?.(entry.doll)].some(value=>value && searchKey(value).includes(term))));
      if (!periods.length) return "";
      return `<details class="pc-prediction-section pc-compare-forecast" data-predicted-lineups ${rosterOpen ? "open" : ""}>
          <summary><strong>${region === "cn" ? "陸服" : "國際服"}陣容預估</strong></summary>
          <div class="pc-prediction-list${region === "cn" ? " is-cn" : ""}">
            ${periods.map(period => `<article class="pc-period">
              <h3 class="pc-period-dates"><time datetime="${period.date}">${date(period.date)}</time></h3>
              <div class="pc-lineup-grid">${period.entries.map(entry => lineupCard(entry, region)).join("")}</div>
            </article>`).join("")}
          </div></details>`;
    }

    function renderTimeline(state, now = Date.now()) {
      if (state.region === "compare") return renderComparison(state, now);
      const periods = timelinePeriods(catalog, state, now);
      const term = searchKey(state.query);
      byId("poolCatalogCount").textContent = `${periods.length} 組期別`;
      const predicted = renderPredictedLineups(state, now);
      const timeline = periods.map(period => {
        const classes = period.selection ? "pc-period pc-selection-period" : "pc-period";
        const label = period.provisional
          ? period.confirmed ? (period.status === "upcoming" ? "已公布登場日" : "已到公布日期 · 待確認")
            : "預估開放 · 待確認"
          : !period.end ? "已公布登場日" : period.status === "active" ? "現正開放" : period.status === "upcoming" ? "即將開放" : "";
        const status = label ? `<span class="pc-period-status${!period.provisional && period.status === "active" ? " is-current" : ""}">${label}</span>` : "";
        const dates = period.provisional && !period.prediction.end
          ? `<time datetime="${period.start}">${date(period.start)}</time>`
          : dateRange(period.start, period.end);
        const cards = period.selection ? selectionCard(period.selection, term)
          : `<div class="pc-lineup-grid">${period.entries.map(entry => lineupCard(entry)).join("")}</div>`;
        return `<article class="${classes}"><h3 class="pc-period-dates">${status}${dates}</h3>${cards}</article>`;
      }).join("");
      lineups.innerHTML = predicted + timeline || empty("沒有符合條件的卡池。");
    }

    function renderDetail(entry) {
      if (!entry) {
        detail.innerHTML = empty("選擇一期卡池，即可查看開放期間與獲取紀錄。");
        return;
      }
      const { name, type, start, end } = entry;
      const profile = (type === 3 ? [entry.profession, entry.affiliation, entry.weaponType] : [entry.weaponType])
        .filter(Boolean).map(escape).join(" · ");
      const stats = entry.server === "intl" ? periodDetails(entry) : null;
      const related = [...catalog.allItems.values()].filter(item => item.server === entry.server && item.type === type
        && item.name === name && itemKey(item) !== selected)
        .sort((a,b) => b.start.localeCompare(a.start));
      const candidates = entry.candidates ? `<section class="pc-events"><h4>${type === 6 ? "候選人形" : "候選武器"}（${entry.candidates.length}）</h4>
        ${candidateList(entry.candidates, type === 6 ? 3 : 4, searchKey(preferences.detail.query), false)}</section>` : "";
      const metrics = stats ? `<div class="pc-metrics">
        <div><span>本期總抽數</span><strong>${stats.pulls} 抽</strong></div>
        <div><span>菁英獲取</span><strong>${stats.elites} 次</strong></div>
        <div><span>UP／歪</span><strong>${stats.up}／${stats.off}</strong>${stats.unknown ? `<small>未知 ${stats.unknown} 次</small>` : ""}</div>
        </div><section class="pc-events"><h4>本期獲取明細</h4><p class="pc-actual-dates">實際抽卡 ${escape(date(stats.firstPull))}${stats.lastPull !== stats.firstPull ? ` – ${escape(date(stats.lastPull))}` : ""}</p>${stats.eventsHtml}</section>`
        : `<div class="pc-empty">${!end ? "結束日期待官方公布" : entry.server === "cn" ? "陸服開放時程" : "此期沒有可確認的本機抽卡紀錄。"}</div>`;
      detail.innerHTML = `<header class="pc-detail-hero${type === 4 ? " pc-detail-weapon" : ""}${candidates ? " pc-detail-selection" : ""}">
          ${candidates ? "" : art(name, type, "pc-hero-art")}<div class="pc-detail-title">
          <span class="pc-pool-tag">${poolLabels[type]}</span><h3>${escape(name)}</h3>
          ${profile ? `<small>${profile}</small>` : ""}
          <div class="pc-detail-dates"><small>${end ? "卡池開放期間" : "已公布登場日"}</small>${dateRange(start, end)}</div></div>
        </header><div class="pc-detail-body">${entry.server === "intl" && type === 3 ?
          planButton({doll:name,weapon:entry.weapon || signatureFor?.(name),date:start},"加入抽卡計畫") : ""}${candidates}${metrics}${related.length ? `<section class="pc-related">
        <h4>${candidates ? "其他期別" : "同一 UP 的其他期別"}</h4>${related.map(item =>
          `<button type="button" data-catalog-related="${escape(itemKey(item))}">${dateRange(item.start, item.end)}</button>`
        ).join("")}</section>` : ""}</div>`;
    }

    function renderDetailList(state) {
      const entries = filterDetailItems(catalog, state, hasRecords);
      if (!entries.some(entry => itemKey(entry) === selected)) selected = entries.length ? itemKey(entries[0]) : null;
      byId("poolCatalogCount").textContent = `${entries.length} 期`;
      list.innerHTML = entries.map(entry => {
        const key = itemKey(entry);
        return `<button type="button" class="pc-list-item" aria-pressed="${key === selected}" data-catalog-item="${escape(key)}">
          ${entry.candidates ? '<span class="pc-list-art pc-selection-icon" aria-hidden="true">◇</span>' : art(entry.name, entry.type, "pc-list-art", true)}<span><strong>${escape(entry.name)}</strong><small>${poolLabels[entry.type]}</small></span>
          <span class="pc-list-dates">${dateRange(entry.start, entry.end)}</span></button>`;
      }).join("") || empty("沒有符合條件的卡池。");
      detail.tabIndex = -1;
      renderDetail(catalog.allItems.get(selected));
    }

    function updateClear(state) {
      const kind = state.region === "compare" ? state.comparisonKind : state.kind;
      clear.classList.toggle("hidden", !state.query && state.year === "all" && kind === "all" && !(state.region === "intl" && state.recordsOnly));
      clear.textContent = view === "detail" ? "顯示全部卡池" : "清除篩選";
    }

    function render() {
      if (view === "plan") return;
      if (!catalog) return;
      const state = preferences[view];
      const inTimeline = view === "timeline";
      const compare = state.region === "compare";
      const dates = compare ? catalog.comparison.flatMap(row => [row.intlStart, row.cn?.start]).filter(Boolean)
        : catalog.regions[state.region].map(entry => entry.start);
      if (!compare) dates.push(...catalog.selections.filter(entry => entry.server === state.region).map(entry => entry.start));
      if (inTimeline && !compare) {
        const now = Date.now();
        if (state.region === "intl") dates.push(...plannedPeriods(catalog,{region:"intl"},now).map(entry => entry.start));
        dates.push(...forecastLineups(catalog,state.region,now).map(period=>period.date));
      }
      const years = [...new Set(dates.map(value => value.slice(0, 4)))].sort().reverse();
      if (!years.includes(state.year)) state.year = "all";
      year.innerHTML = '<option value="all">全部年份</option>' + years.map(value => `<option value="${value}">${value} 年</option>`).join("");
      year.value = state.year;
      year.setAttribute("aria-label", compare ? "任一服首發年份" : "年份");
      sort.value = state.sort;
      search.value = state.query;
      search.placeholder = inTimeline ? "搜尋 UP 人形或武器" : "搜尋卡池、人形或武器";
      timelineKind.classList.toggle("hidden", !inTimeline || compare);
      detailKind.classList.toggle("hidden", inTimeline);
      comparisonKind.classList.toggle("hidden", !compare);
      timelineKind.value = inTimeline ? state.kind : "all";
      detailKind.value = inTimeline ? "all" : state.kind;
      comparisonKind.value = state.comparisonKind || "all";
      recordsOnly.checked = !inTimeline && state.recordsOnly;
      byId("poolCatalogRecordsLabel").classList.toggle("hidden", inTimeline || state.region !== "intl");
      updateClear(state);
      byId("poolCatalogTitle").textContent = inTimeline ? "卡池一覽" : "圖鑑詳情";
      byId("poolCatalogContext").textContent = compare ? "依同一人形對照兩服的定向採購首發日期與登場順序。"
        : inTimeline ? "依開放日期瀏覽 UP 人形、軍備和自選卡池。" : "查看各期卡池、候選名單與獲取紀錄。";
      byId("poolCatalogNote").textContent = compare ? "預估依國際服換池週期與陸服首發順序排列，實際日期以官方公告為準。"
        : state.region === "cn" ? "陸服早期軍備及部分自選期別仍待補齊。" : "";
      byId("poolCatalogNote").classList.toggle("hidden", state.region === "intl");
      for (const button of regionButtons) {
        const active = button.dataset.catalogRegion === state.region;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
        button.classList.toggle("hidden", !inTimeline && button.dataset.catalogRegion === "compare");
      }
      lineups.classList.toggle("hidden", !inTimeline);
      detailLayout.classList.toggle("hidden", inTimeline);
      if (inTimeline) renderTimeline(state);
      else renderDetailList(state);
    }

    function show(target) {
      view = target;
      panel.classList.toggle("hidden", view === "plan");
      byId("planPage").hidden = view !== "plan";
      for (const button of viewButtons) {
        const active = button.dataset.catalogView === view;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
      }
      refresh();
    }

    page.addEventListener("click", event => {
      const tab = event.target.closest("[data-catalog-view]");
      if (tab) {
        show(tab.dataset.catalogView);
        return;
      }
      if (!catalog || view === "plan") return;
      const region = event.target.closest("[data-catalog-region]");
      if (region) {
        preferences[view].region = region.dataset.catalogRegion;
        render();
        return;
      }
      const plan = event.target.closest("[data-catalog-plan]");
      if (plan) {
        openPlan?.(JSON.parse(plan.dataset.catalogPlan));
        return;
      }
      const card = event.target.closest("[data-catalog-open], [data-catalog-related]");
      if (card) {
        openItem(card.dataset.catalogOpen || card.dataset.catalogRelated);
        return;
      }
      const row = event.target.closest("[data-catalog-item]");
      if (row) {
        selected = row.dataset.catalogItem;
        for (const item of list.querySelectorAll("[data-catalog-item]")) {
          item.setAttribute("aria-pressed", String(item === row));
        }
        renderDetail(catalog.allItems.get(selected));
        return;
      }
      const candidate = event.target.closest("[data-catalog-candidate-type]");
      if (candidate) {
        const selection = candidate.closest("details");
        for (const button of selection.querySelectorAll("[data-catalog-candidate-type]")) {
          button.classList.toggle("active", button === candidate);
          button.setAttribute("aria-pressed", String(button === candidate));
        }
        for (const candidateList of selection.querySelectorAll("[data-catalog-candidates]")) {
          candidateList.classList.toggle("hidden", candidateList.dataset.catalogCandidates !== candidate.dataset.catalogCandidateType);
        }
      }
    });

    search.addEventListener("input", () => {
      const state = preferences[view];
      state.query = search.value;
      updateClear(state);
      if (view === "timeline") renderTimeline(preferences.timeline);
      else renderDetailList(preferences.detail);
    });
    clear.addEventListener("click", () => {
      Object.assign(preferences[view], {query: "", year: "all", kind: "all", comparisonKind: "all", recordsOnly: false});
      render();
      search.focus({preventScroll: true});
    });
    for (const [control, field] of [[year,"year"],[sort,"sort"],[timelineKind,"kind"],[detailKind,"kind"],[comparisonKind,"comparisonKind"],[recordsOnly,"recordsOnly"]]) {
      control.addEventListener("change", () => {
        const state = preferences[view];
        state[field] = control.type === "checkbox" ? control.checked : control.value;
        render();
      });
    }
    function refresh() {
      if (!catalog || !page.classList.contains("active")) return;
      lastDay = taipeiDay(Date.now());
      render();
    }

    function checkSchedule() {
      if (!catalog || view !== "timeline" || !page.classList.contains("active")) return;
      const now = Date.now();
      const region = preferences.timeline.region;
      const inRegion = entry => region === "compare" || entry.server === region;
      const schedule = (region === "compare" ? catalog.regions.intl.concat(catalog.regions.cn) : catalog.regions[region])
        .concat(catalog.selections.filter(inRegion)).map(entry => scheduleStatus(entry, now))
        .concat(plannedPeriods(catalog, {region: region === "compare" ? "intl" : region}, now).map(entry => entry.status)).join(",");
      if (lastSchedule === schedule && lastDay === taipeiDay(now)) return;
      lastSchedule = schedule;
      refresh();
    }

    root.setInterval(checkSchedule, 30_000);
    root.addEventListener("focus", checkSchedule);
    return {
      refresh,
      planSchedule: () => catalog ? planSchedule(catalog) : new Map(),
      replaceData(next) {
        catalog = buildCatalog(next);
        refresh();
      }
    };
  }

  const api = {mount, buildCatalog, filterPeriods, filterDetailItems, filterComparison, timelinePeriods, plannedPeriods, forecastLineups, scheduleStatus, validateData, overlayPoolTable,
    planSchedule, taipeiDay, itemKey, recordIdentity, poolLabels};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.gf2PoolCatalog = api;
})(typeof window === "undefined" ? globalThis : window);
