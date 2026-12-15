(function (root) {
  "use strict";
  const types = {"常規採購":1,"新手採購":2,"定向採購":3,"軍備提升":4,"自選人形":6,"自選武器":7,"神秘箱":8,"新裝採購":9};
  const overseasServers = new Set(["台港澳服","國際服","日服","韓服","dw-us","hao-asia","hao-intl","hao-jp","hao-kr"]);
  const serverAliases = {
    "dw-cn":"dw-cn", "dw-us":"dw-us", "hao-asia":"hao-asia", "hao-intl":"hao-intl",
    "hao-jp":"hao-jp", "hao-kr":"hao-kr",
    cn:"dw-cn", us:"dw-us", asia:"hao-asia", tw:"hao-asia", intl:"hao-intl", jp:"hao-jp", kr:"hao-kr",
    "台港澳服":"hao-asia", "日服":"hao-jp", "韓服":"hao-kr"
  };
  const indexes = new WeakMap();
  const day = value => String(value || "").match(/^\d{4}-\d{2}-\d{2}/)?.[0] || "";

  function serverKey(value) {
    const key = String(value || "").trim().toLowerCase();
    if (Object.hasOwn(serverAliases,key)) return serverAliases[key];
    return serverKeyFromHostname(key);
  }

  function serverKeyFromHostname(hostname) {
    const region = hostname.match(/^gf2-gacha-record-(cn|us|asia|intl|jp|kr)\.(sunborngame\.com|haoplay\.com)$/)?.[1];
    return region ? serverAliases[region] : null;
  }

  function serverKeyFromUrl(value) {
    try {
      const hostname = new URL(value).hostname.toLowerCase();
      return serverKeyFromHostname(hostname);
    } catch (_) {
      return null;
    }
  }

  function recordServer(map, record, fallback) {
    return serverKey(record.serverKey) || record.serverKey || serverKey(record.server) ||
      serverKey(map?.serverKey) || serverKey(fallback) || record.server || fallback || "";
  }

  function unixSeconds(value) {
    if (value == null || value === "") return null;
    const text = String(value);
    if (/^\d{10}$/.test(text)) return Number(text);
    if (/^\d{13}$/.test(text)) return Math.floor(Number(text) / 1000);
    if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
      const milliseconds = Date.parse(text);
      if (Number.isFinite(milliseconds)) return Math.floor(milliseconds / 1000);
    }
    return null;
  }

  function timestamp(record) {
    const raw = unixSeconds(record.rawTimestamp ?? record.gacha_timestamp ?? record.timestamp);
    if (raw !== null) return raw;
    const parts = String(record.id || "").split("_");
    if (parts.length === 5 && parts[0] === String(record.poolType ?? types[record.source]) &&
        parts[1] === String(record.poolId) && parts[2] === String(record.itemId)) {
      const embedded = unixSeconds(parts[3]);
      if (embedded !== null) return embedded;
    }
    return unixSeconds(record.time);
  }

  function recordType(record) {
    // The API novice type 5 is Table type 2. Other raw types retain their identity.
    if (record.source === "新手採購" && [0,2,5].includes(Number(record.poolType || 0))) return 2;
    return Number(record.poolType || types[record.source]) || null;
  }

  function recordIdentity(record, fallbackServer = "") {
    const region = serverKey(record.serverKey) || record.serverKey || serverKey(record.server) ||
      record.server || serverKey(fallbackServer) || fallbackServer || "";
    // Older manual templates used the row index in the ID. Re-imports of
    // the same entries in a different order must still match occurrences.
    if (record.manual === true) {
      return JSON.stringify([region,"manual",record.source,String(record.poolId ?? ""),
        String(record.itemId ?? ""),record.time,record.name,record.rarity,
        record.type === "角色" ? "人形" : record.type,
        record.summaryOnly ? Number(record.pullCount) : null]);
    }
    const time = timestamp(record);
    const rawType = Number(record.poolType) || recordType(record);
    if (!record.manual && !record.summaryOnly && time !== null && rawType &&
        record.poolId != null && String(record.poolId) && record.itemId != null && String(record.itemId)) {
      return JSON.stringify([region,rawType,String(record.poolId),String(record.itemId),time]);
    }
    return JSON.stringify([region,record.id || [record.source,record.poolId,record.itemId,record.time,record.name,record.drawIndex??0]]);
  }

  // Match occurrences rather than collapsing identical same-second items.
  // Existing raw identifiers and timestamps remain untouched.
  function mergeRecords(existing, incoming, fallbackServer = "", authoritative = false) {
    const merged = [...existing];
    const positions = new Map();
    for (let i=0;i<merged.length;i++) {
      const key=recordIdentity(merged[i],fallbackServer);
      if(!positions.has(key)) positions.set(key,[]);
      positions.get(key).push(i);
    }
    const used = new Map();
    let addedCount=0,skippedCount=0,updatedCount=0;
    for (const record of incoming) {
      const key=recordIdentity(record,fallbackServer);
      const index=used.get(key)||0;
      used.set(key,index+1);
      const existingIndex=positions.get(key)?.[index];
      if (existingIndex===undefined) {
        merged.push({...record});
        addedCount++;
        continue;
      }
      skippedCount++;
      if (!authoritative) continue;
      const previous=merged[existingIndex];
      const update={};
      if (Number.isInteger(record.syncOrder) && previous.syncOrder!==record.syncOrder) update.syncOrder=record.syncOrder;
      if (record.selectedItemId!=null &&
          String(previous.syncSelectedItemId??previous.selectedItemId??previous.selected_item_id??"")!==String(record.selectedItemId)) {
        update.syncSelectedItemId=record.selectedItemId;
      }
      if (Object.keys(update).length) {
        merged[existingIndex]={...previous,...update};
        updatedCount++;
      }
    }
    let suspectedExtraCount=0;
    if(authoritative){
      for(const [key,count] of used) suspectedExtraCount+=Math.max(0,(positions.get(key)?.length||0)-count);
    }
    return {records:merged,addedCount,skippedCount,updatedCount,suspectedExtraCount};
  }

  function isCandidate(pool) {
    return pool.verificationStatus === "cross-tool-candidate" || pool.server === "overseas-candidate";
  }

  function matchWindow(pool) {
    return pool.matchWindow || {start: pool.startDate ?? null, end: pool.endDate ?? null};
  }

  function recordDay(record) {
    const instant = timestamp(record);
    return day(record.time) || (instant === null ? "" : new Date(instant * 1000).toISOString().slice(0, 10));
  }

  function inPeriod(pool, record) {
    const instant = timestamp(record);
    if (instant !== null && (pool.startTimestamp != null || pool.endTimestamp != null)) {
      return (pool.startTimestamp == null || instant >= Number(pool.startTimestamp)) &&
        (pool.endTimestamp == null || instant <= Number(pool.endTimestamp));
    }
    const {start, end} = matchWindow(pool);
    const date = !pool.matchWindow && instant !== null
      ? new Date(instant * 1000).toISOString().slice(0, 10) : recordDay(record);
    return (!start && !end) || Boolean(date && (!start || date >= start) && (!end || date <= end));
  }

  function hasExternalDateMatch(pool, record, region) {
    if (pool.server || !serverKey(region)) return false;
    const date = recordDay(record);
    if (!date) return false;
    return (pool.externalSchedules || []).some(schedule =>
      serverKey(schedule.server) === region &&
      day(schedule.source_start) && day(schedule.source_end) &&
      date >= day(schedule.source_start) && date <= day(schedule.source_end));
  }

  function featuredIds(pool) {
    const ids = (pool.featuredFiveStar || []).map(item => item.id || item.name);
    return [...new Set([...ids, pool.featuredItemId].filter(Boolean).map(String))].sort();
  }

  function dateIdentity(pool) {
    const {start, end} = matchWindow(pool);
    // Candidate end windows can be refined as sources are recovered. A correction
    // to the end day must not create another candidate for the same early banner.
    return [serverKey(pool.server) || pool.server || "unspecified", Number(pool.poolType), String(pool.poolId),
      start ?? null, isCandidate(pool) ? "candidate" : end ?? null, featuredIds(pool)];
  }

  function periodId(pool) {
    const identity = dateIdentity(pool);
    if (!isCandidate(pool) && (pool.startTimestamp != null || pool.endTimestamp != null)) {
      identity.push(pool.startTimestamp == null ? null : Number(pool.startTimestamp), pool.endTimestamp == null ? null : Number(pool.endTimestamp));
    }
    return JSON.stringify(identity);
  }

  function uniqueEvidence(rows) {
    return [...new Map(rows.map(row => [JSON.stringify(row), row])).values()];
  }

  function scheduleStartKey(pool) {
    return !isCandidate(pool)&&pool.startDate ? JSON.stringify([
      serverKey(pool.server)||pool.server||"unspecified",Number(pool.poolType),String(pool.poolId),pool.startDate,featuredIds(pool)
    ]) : null;
  }

  function sameScheduleStart(a,b) {
    const key=scheduleStartKey(a);
    return !!key && key===scheduleStartKey(b) &&
      (a.startTimestamp==null||b.startTimestamp==null||Number(a.startTimestamp)===Number(b.startTimestamp));
  }

  function scheduleEvidence(pool) {
    return {periodId:periodId(pool),startDate:pool.startDate,endDate:pool.endDate,
      startTimestamp:pool.startTimestamp??null,endTimestamp:pool.endTimestamp??null,version:pool.scheduleVersion??null};
  }

  function poolDisplayName(pool) {
    if (!pool) return "";
    if ([6, 7].includes(Number(pool.poolType))) {
      // Phase is derived from an image asset. Only the localized Table title
      // can distinguish 自選採購 from 重逢採購.
      const storedTitle = pool.displayName && !/｜第\s*\d+\s*期$/.test(pool.displayName) ? pool.displayName : "";
      return pool.sourceTitle || storedTitle || pool.categoryName || (Number(pool.poolType) === 6 ? "自選人形" : "自選武器");
    }
    return pool.displayName || pool.sourceTitle || pool.categoryName || "";
  }

  function mergePools(...maps) {
    const periods = new Map();
    const dateIndex=new Map(),startIndex=new Map();
    const indexKeys=(index,key)=>index.get(key)||new Set();
    const indexPeriod=(id,pool,remove=false)=>{
      for(const [index,key] of [[dateIndex,JSON.stringify(dateIdentity(pool))],[startIndex,scheduleStartKey(pool)]]){
        if(key==null) continue;
        const ids=indexKeys(index,key);
        if(remove) ids.delete(id);
        else ids.add(id);
        if(ids.size) index.set(key,ids);
        else index.delete(key);
      }
    };
    const metadata = {};
    const comparisons = [];
    for (const map of maps) {
      if (!map) continue;
      const {pools, poolCount, externalComparisons, ...rest} = map;
      Object.assign(metadata, rest);
      comparisons.push(...(externalComparisons || []));
      for (const original of pools || []) {
        const pool = isCandidate(original)
          ? {...original, matchWindow: matchWindow(original), startDate: null, endDate: null}
          : {...original,scheduleVersion:original.scheduleVersion||map.generatedAt||null};
        let key = periodId(pool);
        const dateKey = JSON.stringify(dateIdentity(pool));
        const compatible = [...indexKeys(dateIndex,dateKey)].map(id=>[id,periods.get(id)]).filter(([,existing]) =>
          ["startTimestamp","endTimestamp"].every(field =>
            existing[field] == null || pool[field] == null || Number(existing[field]) === Number(pool[field])));
        const revisions = compatible.length ? [] : [...indexKeys(startIndex,scheduleStartKey(pool))]
          .map(id=>[id,periods.get(id)]).filter(([,existing])=>sameScheduleStart(existing,pool));
        const previousEntry = periods.has(key) ? [key,periods.get(key)] : compatible.length === 1 ? compatible[0] :
          revisions.length===1 ? revisions[0] : null;
        const previous = previousEntry?.[1];
        const legacyCandidate = isCandidate(pool) && previous?.externalSchedules?.length &&
          !pool.externalSchedules?.length;
        const olderSchedule = previous?.scheduleVersion && pool.scheduleVersion && previous.scheduleVersion > pool.scheduleVersion;
        const next = legacyCandidate || olderSchedule ? {...pool, ...previous} : {...previous, ...pool};
        if(previous && previousEntry[0]!==key && sameScheduleStart(previous,pool)) {
          next.scheduleRevisions=uniqueEvidence([...(previous.scheduleRevisions||[]),...(pool.scheduleRevisions||[]),
            scheduleEvidence(previous),scheduleEvidence(pool)]);
          next.periodAliases=[...new Set([...(previous.periodAliases||[]),...(pool.periodAliases||[]),previousEntry[0],key])];
        } else if(previous?.periodAliases || pool.periodAliases) {
          next.periodAliases=[...new Set([...(previous?.periodAliases||[]),...(pool.periodAliases||[])])];
          next.scheduleRevisions=uniqueEvidence([...(previous?.scheduleRevisions||[]),...(pool.scheduleRevisions||[])]);
        }
        if ([6, 7].includes(Number(next.poolType))) next.displayName = poolDisplayName(next);
        for (const field of ["startTimestamp", "endTimestamp"]) {
          if (pool[field] == null && previous?.[field] != null) next[field] = previous[field];
        }
        next.sources = uniqueEvidence([...(previous?.sources || []), ...(legacyCandidate ? [] : pool.sources || [])]);
        next.externalSchedules = uniqueEvidence([...(previous?.externalSchedules || []), ...(pool.externalSchedules || [])]);
        key = periodId(next);
        next.periodId = key;
        if (previousEntry) {
          indexPeriod(previousEntry[0],previousEntry[1],true);
          if(previousEntry[0]!==key) periods.delete(previousEntry[0]);
        }
        periods.set(key, next);
        indexPeriod(key,next);
      }
    }
    const externalComparisons = uniqueEvidence(comparisons);
    for (const comparison of externalComparisons) {
      const pool = periods.get(comparison.table?.periodId) ||
        [...periods.values()].find(entry=>entry.periodAliases?.includes(comparison.table?.periodId));
      if (!pool) continue;
      const schedule = {
        sourceId: comparison.source?.sourceId || null,
        server: comparison.source?.server || null,
        source_start: comparison.source_start,
        source_end: comparison.source_end,
        timezone: comparison.source?.timezone ?? null,
        startTimestamp: null,
        endTimestamp: null,
        comparisonStatus: comparison.comparisonStatus,
        dateDifference: comparison.dateDifference
      };
      pool.externalSchedules = uniqueEvidence([...(pool.externalSchedules || []), schedule]);
    }
    return {...metadata, schemaVersion: 3, pools: [...periods.values()], poolCount: periods.size,
      externalComparisons};
  }

  function getIndex(map) {
    if (!map || typeof map !== "object") return new Map();
    if (indexes.has(map)) return indexes.get(map);
    const index = new Map();
    for (const pool of map.pools || []) {
      const key = JSON.stringify([Number(pool.poolType), String(pool.poolId)]);
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(pool);
    }
    indexes.set(map, index);
    return index;
  }

  function eligiblePeriods(map, record, server) {
    if (record.poolId == null || String(record.poolId) === "" || !recordType(record)) return [];
    return (getIndex(map).get(JSON.stringify([recordType(record), String(record.poolId)])) || [])
      .filter(pool => !pool.server || (serverKey(pool.server) || pool.server) === server ||
        (pool.server === "overseas-candidate" && overseasServers.has(server)));
  }

  function withMainlandFallback(map = {}, calendar, items = {}) {
    // A mainland ID supplies the missing identifier, while the published
    // international schedule establishes the applicable period and UP target.
    const aliases = calendar?.aliases || {};
    const canonical = value => {
      const name = typeof value === "string" ? value.normalize("NFKC").trim() : "";
      return Object.hasOwn(aliases, name) ? aliases[name] : name;
    };
    const byTarget = new Map();
    for (const entry of calendar?.entries || []) {
      const publisher = /^(hao-asia|hao-intl|hao-jp|hao-kr|dw-us)$/.test(entry.publisher) && entry.publisher;
      const startsAt = Date.parse(entry.startsAt) / 1000;
      const endsAt = Date.parse(entry.endsAt) / 1000;
      if (entry.server !== "intl" || !publisher || !/^https:\/\//.test(entry.source)
        || !Number.isSafeInteger(startsAt) || !Number.isSafeInteger(endsAt) || startsAt >= endsAt
        || day(entry.start) !== entry.start || day(entry.end) !== entry.end) continue;
      for (const [type, name] of [[3, entry.doll], [4, entry.weapon]]) {
        if (!name) continue;
        const key = JSON.stringify([type, canonical(name)]);
        if (!byTarget.has(key)) byTarget.set(key, []);
        byTarget.get(key).push({entry, publisher, name, startsAt, endsAt});
      }
    }
    const pools = map.pools || [];
    const fallbacks = new Map();
    for (const pool of pools) {
      const type = Number(pool.poolType);
      if (![3, 4].includes(type) || serverKey(pool.server) !== "dw-cn" ||
        pool.verificationStatus !== "regional-table" || !/^\d+$/.test(pool.poolId)) continue;
      const featured = featuredIds(pool);
      if (featured.length !== 1 || !/^\d+$/.test(featured[0])) continue;
      const id = featured[0];
      const name = canonical(items[id]?.name || pool.featuredItemName || pool.featuredFiveStar?.[0]?.name);
      for (const {entry, publisher, name: target, startsAt, endsAt} of byTarget.get(JSON.stringify([type, name])) || []) {
        const assigned = pools.some(other => Number(other.poolType) === type && String(other.poolId) !== String(pool.poolId)
          && (!other.server || serverKey(other.server) === publisher) && !isCandidate(other)
          && other.startDate && other.endDate && other.startDate <= entry.end && entry.start <= other.endDate
          && featuredIds(other).includes(id));
        if (assigned) continue;
        const categoryName = type === 3 ? "定向採購" : "軍備提升";
        const period = {poolId: String(pool.poolId), poolType: type, server: publisher, categoryName,
          displayName: categoryName + "｜" + target + "（陸服 ID 參照）",
          startDate: entry.start, endDate: entry.end, startTimestamp: startsAt, endTimestamp: endsAt - 1,
          featuredFiveStar: [{id, name: target}], featuredItemName: target,
          verificationStatus: "mainland-id-fallback", sources: [entry.source, "陸服 GachaData.bytes"]};
        fallbacks.set(periodId(period), period);
      }
    }
    return {...map, mainlandFallback: {pools: [...fallbacks.values()]}};
  }

  function resolveResult(map, record, server) {
    const region = recordServer(map, record, server);
    const eligible = eligiblePeriods(map, record, region);
    const exactDateKeys = new Set(eligible.filter(pool => pool.startTimestamp != null || pool.endTimestamp != null)
      .map(pool => JSON.stringify(dateIdentity(pool))));
    const candidates = eligible.filter(pool => (
      pool.startTimestamp != null || pool.endTimestamp != null ||
      !exactDateKeys.has(JSON.stringify(dateIdentity(pool)))
    ) && (inPeriod(pool, record) || hasExternalDateMatch(pool, record, region)));
    const exact = candidates.filter(pool => pool.server && (serverKey(pool.server) || pool.server) === region);
    const matches = exact.length ? exact : candidates;
    if (!matches.length) {
      const fallbackRegion = region === "國際服" ? "hao-asia" : region;
      const fallbacks = eligiblePeriods(map?.mainlandFallback, record, fallbackRegion).filter(pool => inPeriod(pool, record));
      if (fallbacks.length === 1) return {period:fallbacks[0], confidence:"mainland-id", reason:null};
      return {period:null, confidence:"unknown", reason:fallbacks.length ? "ambiguous-period" : "missing-period"};
    }
    if (matches.length > 1) return {period:null, confidence:"unknown", reason:"ambiguous-period"};
    const period = matches[0];
    const confidence = isCandidate(period) ? "candidate" :
      !inPeriod(period,record) ? "external-schedule" :
      period.server && (serverKey(period.server) || period.server) === region ? "regional-table" : "table";
    return {period, confidence, reason:null};
  }

  function resolve(map, record, server) {
    return resolveResult(map, record, server).period;
  }

  function key(map, record, server) {
    const region = recordServer(map, record, server);
    const pool = resolve(map, record, region);
    if (pool) return JSON.stringify(["period",region,periodId(pool)]);
    if (record.poolId == null || String(record.poolId) === "") {
      return JSON.stringify(["missing", region, recordType(record), record.id || [
        record.time, record.itemId, record.name, record.drawIndex, record.pageIndex
      ]]);
    }
    // Keep unresolved records on opposite sides of a known reused ID apart.
    const date = recordDay(record);
    const segment = eligiblePeriods(map, record, region).map(candidate => {
      const {start, end} = matchWindow(candidate);
      return [periodId(candidate), date && start && date < start ? "before" :
        date && end && date > end ? "after" : "uncertain"];
    });
    return JSON.stringify(["unresolved", region, recordType(record), String(record.poolId), segment]);
  }

  function isFeatured(pool, record) {
    if (!pool) return null;
    const featured = [...(pool.featuredFiveStar || [])];
    if (pool.featuredItemId) featured.push({id:pool.featuredItemId, name:pool.featuredItemName});
    if (record.itemId != null && String(record.itemId) !== "") {
      const ids = featured.map(item => item.id).filter(Boolean).map(String);
      return ids.length ? ids.includes(String(record.itemId)) : null;
    }
    const names = featured.map(item => item.name).filter(Boolean);
    if (!record.name || /^未知/.test(record.name) || !names.length) return null;
    return names.includes(record.name);
  }

  function definitionForKey(map, key) {
    let identity = key;
    try {
      const parts = JSON.parse(key);
      if (parts[0] === "period") identity = parts[2];
    } catch (_) {}
    const matches = pool => periodId(pool) === identity || pool.periodAliases?.includes(identity);
    return map?.pools?.find(matches) || map?.mainlandFallback?.pools?.find(matches) || null;
  }

  const api = {timestamp,recordType,serverKey,serverKeyFromUrl,recordServer,recordIdentity,mergeRecords,periodId,mergePools,withMainlandFallback,resolve,resolveResult,key,definitionForKey,isCandidate,isFeatured,poolDisplayName};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.gf2PoolResolver = api;
})(typeof window === "undefined" ? globalThis : window);
