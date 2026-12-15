(() => {
  "use strict";
  const id = key => document.getElementById(key);
  const page = id("specialPage");
  const esc = escapeHtml;
  const pools = ["定向採購","軍備提升","常規採購","自選人形","自選武器"];
  const titles = ["神速降臨","極限長征","歐氣連勝","命運連敗"];
  const awards = [
    ["一發入魂","第 1 抽獲取菁英"],["十抽奇蹟","10 抽內獲取菁英"],
    ["雙星閃耀","同批 2 位菁英"],["三重奏","同批 3 位菁英"],["天選之人","同批至少 4 位菁英"],
    ["接踵而至","相鄰兩抽都是菁英"],["峰迴路轉","同批先歪後 UP"],["雙倍驚喜","同批至少 2 次 UP"],
    ["命中注定","同批重複獲取相同菁英"],["壓線逆轉","前次菁英達 60 抽，本次 10 抽內獲取"]
  ];
  const batchSize = 5;
  const batchList = id("srBatchList");
  let elites, journeys, batches, hits, wall, storage, snapshot;
  let batchPage = 0;
  let pool = "全部", mode = "最歐", award = -1;

  function picture(event) {
    const visual = getRecruitmentEventVisual(event);
    return renderVisualArt(visual.path,"event-art",event.name,"",true);
  }

  function link(event) {
    return `data-source="${esc(event.source)}" data-id="${esc(event.eventId)}"`;
  }

  function streaks() {
    const best = {};
    for (const source of pools) {
      for (const rows of getPityGroups(source)) {
        let run = 0, losses = 0, same = 0, previous, guaranteed = false, period, local = 0;
        for (const row of rows) {
          if (row.rarity !== "橙色") continue;
          const status = getUpClassification(row).status;
          const key = getPeriodKey(row);
          if (period !== key) local = 0;
          period = key;
          if (status === "up") {
            run++;
            local++;
            if (!guaranteed) losses = same = 0;
            guaranteed = false;
          } else {
            run = local = 0;
            guaranteed = status === "off";
            if (guaranteed) {
              losses++;
              same = previous === row.name ? same + 1 : 1;
              previous = row.name;
            } else losses = same = 0;
          }
          for (const [label,count] of Object.entries({run,losses,same,local})) {
            if (count > (best[label]?.count || 0)) best[label] = {...row,count,eventId:createRecordId(row)};
          }
        }
      }
    }
    return best;
  }

  function ranks() {
    const modes = ["最歐","最非","最非含歪"];
    const controls = (items,current) => items.map(value =>
      `<button data-filter="${value}" aria-pressed="${current === value}">${value}</button>`).join("");
    const rows = (mode === modes[2] ? journeys : elites).filter(e => pool === "全部" || e.source === pool)
      .sort((a,b) => (mode === "最歐" ? a.count-b.count : b.count-a.count) || Date.parse(b.time)-Date.parse(a.time)).slice(0,5);
    id("srRanks").innerHTML = `<header><h3>個人排行榜 · TOP 5</h3><div>${controls(pool === "常規採購" ? modes.slice(0,2) : modes,mode)}</div></header>
      <div class="sr-pools">${controls(["全部",...pools],pool)}</div>` + (rows.map((e,i) =>
      `<button class="sr-row" ${link(e)}><b>${i+1}</b>${picture(e)}<strong>${esc(e.name)}</strong><span>${e.source}</span>
      <span>${mode === modes[2] ? `歪 ${e.offRateCount} 次` : esc(upStatusLabel(e))}</span><time>${getDateOnly(e.time)}</time><b>${e.count} 抽</b></button>`).join("") || "<p>尚無完整紀錄</p>");
  }

  function highlights() {
    hits = awards.map(() => []);
    for (const source of pools) {
      const previous = new Map();
      for (const e of elites.filter(e => e.source === source)) {
        const key = source.startsWith("自選") ? e.periodId : window.gf2PoolResolver.recordServer(poolMap,e,poolMap.server);
        if (e.count === 1) hits[0].push(e);
        if (e.count <= 10) {
          hits[1].push(e);
          if (previous.get(key) >= 60) hits[9].push(e);
        }
        previous.set(key,e.count);
      }
    }
    batches = pools.flatMap(source => confirmedTenPulls(source)).map(rows => {
      const gold = rows.filter(r => r.rarity === "橙色");
      const tags = [];
      if (gold.length >= 2) {
        tags.push(Math.min(4,gold.length));
        if (rows.some((r,i) => r.rarity === "橙色" && rows[i-1]?.rarity === "橙色")) tags.push(5);
        const outcomes = gold.map(r => getUpClassification(r).status);
        if (outcomes.includes("off") && outcomes.lastIndexOf("up") > outcomes.indexOf("off")) tags.push(6);
        if (outcomes.filter(s => s === "up").length >= 2) tags.push(7);
        if (new Set(gold.map(r => r.name)).size < gold.length) tags.push(8);
      }
      const batch = {rows,tags,time:rows[0].time,gold:gold.length,source:rows[0].source,
        periodId:getPeriodKey(rows[0]),poolName:getRecordPoolName(rows[0])};
      tags.forEach(i => hits[i].push(batch));
      return batch;
    }).filter(b => b.gold).sort((a,b) => Date.parse(b.time)-Date.parse(a.time));
    // Interval achievements may come from single pulls, including imported summaries.
    // Only attach a ten-pull grid when the exact event belongs to a confirmed batch.
    const rowsByElite = new Map();
    for (const batch of batches) {
      for (const row of batch.rows) {
        if (row.rarity === "橙色") rowsByElite.set(createRecordId(row), batch.rows);
      }
    }
    for (const index of [0,1,9]) {
      hits[index] = hits[index].map(event => ({...event, rows:rowsByElite.get(event.eventId)}));
    }
    for (const group of hits) group.sort((a,b) => Date.parse(b.time) - Date.parse(a.time));
    if (award < 0 ? !batches.length : !hits[award].length) resetHighlights();
    id("srAwards").innerHTML = awards.map(([label,desc],i) =>
      `<button type="button" data-award="${i}" aria-controls="srBatchList" ${hits[i].length ? "" : "disabled"}>${label}<b>${hits[i].length} 次</b><small>${desc}</small></button>`).join("");
    renderBatchPage();
  }

  function resetHighlights() {
    award = -1;
    batchPage = 0;
    batchList.hidden = true;
  }

  function renderBatchPage() {
    const selected = award < 0 ? batches : hits[award];
    const pages = Math.max(1, Math.ceil(selected.length / batchSize));
    batchPage = Math.max(0, Math.min(batchPage, pages - 1));
    for (const button of id("srAwards").children) {
      button.setAttribute("aria-pressed", String(Number(button.dataset.award) === award));
    }
    id("srBatchTitle").textContent = `${award < 0 ? "含菁英的十連" : awards[award][0]} · ${selected.length}`;
    const showAll = id("srBatches").querySelector('[data-award="-1"]');
    showAll.hidden = award < 0;
    showAll.textContent = batches.length ? "全部十連" : "清除篩選";
    id("srToggle").disabled = !selected.length;
    id("srToggle").textContent = batchList.hidden ? "展開" : "收合";
    id("srToggle").setAttribute("aria-expanded", String(!batchList.hidden));
    id("srBatchPages").hidden = batchList.hidden || pages === 1;
    id("srPageNumber").textContent = `${batchPage + 1} / ${pages}`;
    id("srBatchPages").querySelector('[data-step="-1"]').disabled = batchPage === 0;
    id("srBatchPages").querySelector('[data-step="1"]').disabled = batchPage === pages - 1;
    batchList.replaceChildren();
    if (batchList.hidden) return;
    const start = batchPage * batchSize;
    for (const item of selected.slice(start, start + batchSize)) {
      const detail = document.createElement("details");
      detail.name = "sr-highlight";
      const result = item.tags ? item.tags.map(i => awards[i][0]).join(" · ") || "單菁英"
        : `${item.name} · ${item.count} 抽`;
      detail.innerHTML = `<summary><span>${esc(item.poolName || item.source)}</span>
        <time>${esc(item.time)}</time><b>${esc(result)}</b></summary>`;
      detail.addEventListener("toggle", () => {
        if (!detail.open || !detail.isConnected) return;
        if (!detail.querySelector(".sr-period")) showHighlight(detail, item);
        if (detail.getClientRects().length) revealRecruitmentElement(detail);
      });
      batchList.append(detail);
    }
    if (award >= 0 && batchList.firstElementChild) batchList.firstElementChild.open = true;
  }

  function showHighlight(detail, item) {
    const rows = item.rows || [];
    const gold = rows.filter(row => row.rarity === "橙色");
    const cards = rows.map((row,index) => {
      const thumb = getRecruitmentEventVisual(row).path ? picture(row) : `<span class="sr-slot">第 ${index+1} 抽</span>`;
      const rarity = row.rarity === "橙色" ? "gold" : row.rarity === "紫色" ? "purple" : "";
      const action = rarity === "gold" ? `data-elite="${esc(createRecordId(row))}"` : "disabled";
      return `<button type="button" ${action} class="${rarity}" title="${esc(row.name)}">${thumb}<small>${esc(row.name)}</small></button>`;
    }).join("");
    const table = renderRecordedPeriodEvents(item.source, item.periodId);
    detail.insertAdjacentHTML("beforeend", `${cards ? `<div class="sr-ten">${cards}</div>` : ""}
      <div class="sr-period"><strong>本期獲取明細</strong>${table}</div>`);
    function markEvents(ids) {
      for (const el of detail.querySelectorAll("[data-elite], [data-period-event]")) {
        const selected = ids.includes(el.dataset.elite ?? el.dataset.periodEvent);
        el.classList.toggle("is-linked", selected);
      }
      const target = detail.querySelector("tr.is-linked");
      if (target) {
        const scroller = target.closest(".period-event-scroll");
        scroller.scrollTop += target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientHeight / 2;
      }
    }
    markEvents(item.tags ? gold.map(row => String(createRecordId(row))) : [String(item.eventId)]);
    detail.addEventListener("click", event => {
      const button = event.target.closest("[data-elite]");
      if (button) markEvents([button.dataset.elite]);
    });
  }

  function collection() {
    wall = mergeLoadoutsV12().filter(item => item.completed);
    const dates = [];
    const cards = wall.map((item,i) => {
      const events = [...sortByGameOrder(item.character.stat.upPullDetails).slice(0,7),
        ...sortByGameOrder(item.signature.stat.upPullDetails).slice(0,item.sixSix ? 6 : 1)];
      const complete = events.length === (item.sixSix ? 13 : 8) && !item.externalCount;
      const date = complete ? getDateOnly(sortByGameOrder(events).at(-1).time) : "日期待確認";
      if (item.character.stat.upPullDetails.length >= 7 && !item.character.externalCount) dates.push({name:item.name,date:getDateOnly(sortByGameOrder(item.character.stat.upPullDetails)[6].time)});
      const identity = characterIdentityV12(item.name);
      const cost = complete && events.every(e => Number.isFinite(e.count)) ? events.reduce((sum,e)=>sum+e.count,0)+" 抽" : "待確認";
      return `<article class="sr-hero ${item.sixSix ? "legend" : ""}">${identity.watermark}${renderVisualArt(characterArtMap.roles?.[item.name]?.display,"sr-art",item.name)}
        <div><b>${item.sixSix ? "6+6" : "6+1"} COMPLETE</b>${identity.name}<small>${esc(item.signatureName)} · ${date}</small>
        <p>投入合計 ${cost}</p><button data-report="${i}">分享戰報</button></div></article>`;
    });
    const first = dates.sort((a,b) => a.date.localeCompare(b.date))[0];
    id("srCollection").innerHTML = `<h3>滿椎榮譽牆 · ${wall.length} 位</h3>${first ? `<p>最早滿椎　${esc(first.name)} · ${first.date}</p>` : ""}
      <div class="sr-wall">${cards.join("") || "<p>達成 6+1 後收錄於此</p>"}</div>`;
  }
  function fun(best) {
    const days = new Map(), periods = new Map(), months = new Map(), misses = new Map();
    let gap = 0;
    const sorted = sortByGameOrder(elites);
    sorted.forEach((e,i) => {
      if (e.isOffRate && (e.source === "定向採購" || e.source === "自選人形")) misses.set(e.name,(misses.get(e.name)||0)+1);
      if (i) gap = Math.max(gap,(Date.parse(getDateOnly(e.time))-Date.parse(getDateOnly(sorted[i-1].time)))/86400000 || 0);
    });
    for (const r of getGameRecords()) {
      if (!pools.includes(r.source)) continue;
      const date = getDateOnly(r.time);
      const day = days.get(date) || {pulls:0,gold:0};
      day.pulls += getRecordPullCount(r);
      if (r.rarity === "橙色") day.gold++;
      if (date !== "日期未知") days.set(date,day);
      if (r.source === "常規採購") continue;
      const key = getPeriodKey(r);
      if (!key.startsWith('["period",')) continue;
      const period = periods.get(key) || {label:r.source+" · "+date,pulls:0};
      period.pulls += getRecordPullCount(r);
      periods.set(key,period);
    }
    for (const e of journeys) {
      const key = getDateOnly(e.time).slice(0,7);
      if (!key.includes("-")) continue;
      const group = months.get(key) || [];
      group.push(e.count);
      months.set(key,group);
    }
    const averages = [...months].filter(([,items])=>items.length>=3).map(([key,items]) =>
      [key,items.reduce((a,b)=>a+b,0)/items.length]).sort((a,b)=>a[1]-b[1]);
    const month = entry => entry && `${entry[0]} · ${entry[1].toFixed(1)} 抽`;
    const peak = field => [...days].sort((a,b)=>b[1][field]-a[1][field])[0];
    const busy = peak("pulls"), lucky = peak("gold");
    const period = [...periods.values()].sort((a,b)=>b.pulls-a.pulls)[0];
    const visitor = [...misses].sort((a,b)=>b[1]-a[1])[0];
    const love = getCombinedLoadoutStats().filter(item=>!item.character.unknownCostCount && !item.signature?.unknownCostCount)
      .sort((a,b)=>b.currentTotalPulls-a.currentTotalPulls)[0];
    const rows = [
      ["常駐之緣","最常歪的人形",visitor && `${visitor[0]} · ${visitor[1]} 次`],
      ["陰魂不散","連續歪同一項",best.same && `${best.same.name} · ${best.same.count} 次`],
      ["精準打擊","單期連續 UP",best.local && `${best.local.source} · ${best.local.count} 次`],
      ["散盡家財","單期最多抽",period && `${period.label} · ${period.pulls} 抽`],
      ["招募狂熱","單日最多抽",busy && `${busy[0]} · ${busy[1].pulls} 抽`],
      ["漫長等待","菁英間隔",sorted.length>1 && `${gap} 天`],
      ["幸運月份","最低平均 UP · 至少 3 次",month(averages[0])],
      ["至暗時刻","最高平均 UP · 至少 3 次",month(averages.at(-1))],
      ["奇蹟之日","單日最多菁英",lucky?.[1].gold && `${lucky[0]} · ${lucky[1].gold} 位`],
      ["鍾愛一生","人形與專武投入",love && `${love.character.name} · ${love.currentTotalPulls} 抽`]
    ];
    id("srFun").innerHTML = rows.map(([label,desc,value])=>`<article><small>${label} · ${desc}</small><strong>${esc(value || "—")}</strong></article>`).join("");
  }

  function visit() {
    if (!snapshot) return;
    snapshot.fresh = [];

    document.querySelector('[data-page-target="specialPage"]').classList.remove("sr-alert");
    try {localStorage.setItem(storage,JSON.stringify(snapshot));} catch {}
  }

  function render() {
    elites = pools.flatMap(source=>getOrangeHistory(source).history).filter(e=>!e.initialCostUnverified);
    journeys = pools.flatMap(getUpJourneyHistory).filter(e=>!e.initialCostUnverified);
    const best = streaks();
    const featured = [[...elites].sort((a,b)=>a.count-b.count)[0],
      [...journeys].sort((a,b)=>b.count-a.count)[0],best.run,best.losses];
    const accountKey = accountPreferenceKeys.special(accountContext?.accountId || "local");
    if (accountKey !== storage) resetHighlights();
    storage = accountKey;
    let previous;
    try {previous = JSON.parse(localStorage.getItem(storage));} catch {}
    if (!Array.isArray(previous?.values) || !Array.isArray(previous.fresh)) previous = null;
    const values = featured.map(e=>e?.count || 0);
    const fresh = previous?.values.some(Boolean) ? values.flatMap((n,i)=>n && (i ? n>previous.values[i] : n<previous.values[i]) ? [i] : []) : [];
    snapshot = {values,fresh:[...new Set([...(previous?.fresh || []),...fresh])]};
    if (!values.some(Boolean)) snapshot.fresh = [];
    try {localStorage.setItem(storage,JSON.stringify(snapshot));} catch {}
    document.querySelector('[data-page-target="specialPage"]').classList.toggle("sr-alert",!!snapshot.fresh.length);
    if (fresh.length && previous.values.some(Boolean)) showToast("個人紀錄刷新　"+fresh.map(i=>`${titles[i]} ${previous.values[i]} → ${values[i]}`).join("、"));
    id("srBest").innerHTML = featured.map((e,i)=>{
      const art = characterArtMap.roles?.[e?.name]?.display || weaponArtMap.weapons?.[e?.name];
      return `<button class="sr-hero" ${e ? link(e) : "disabled"}>
        ${e ? characterIdentityV12(e.name).watermark + renderVisualArt(art,"sr-art",e.name) : ""}
        <div>${titles[i]} ${snapshot.fresh.includes(i) ? '<b class="sr-new">NEW</b>' : ""}
        <strong>${e ? e.count + (i<2 ? " 抽" : " 次") : "—"}</strong>
        <small>${e ? `${esc(e.name)} · ${e.source}<br>${getDateOnly(e.time)}` : "尚無紀錄"}</small></div></button>`;
    }).join("");
    ranks();
    highlights();
    fun(best);
    collection();
  }

  page.addEventListener("click",event=>{
    const button = event.target.closest("button");
    if (!button) return;
    const d = button.dataset;
    if (d.srTab) {
      for (const tab of page.querySelectorAll("[data-sr-tab]")) {
        tab.classList.toggle("active", tab === button);
        tab.setAttribute("aria-pressed", String(tab === button));
      }
      page.querySelectorAll("[data-sr-panel]").forEach(panel=>panel.hidden=panel.dataset.srPanel!==d.srTab);
      if (d.srTab==="summary") visit();
    }
    if (d.filter) {
      if (pools.includes(d.filter) || d.filter==="全部") pool = d.filter;
      else mode = d.filter;
      if (pool==="常規採購" && mode==="最非含歪") mode="最非";
      ranks();
    }
    if (button.closest("#srAwards, .sr-batch-actions")) {
      if (d.award != null) {
        award = Number(d.award);
        batchPage = 0;
        batchList.hidden = award < 0 && !batches.length;
      } else if (button === id("srToggle")) {
        batchList.hidden = !batchList.hidden;
      } else if (d.step) {
        batchPage += Number(d.step);
      }
      renderBatchPage();
      if (award < 0 && !batchList.hidden) revealRecruitmentElement(id("srBatches"));
    }
    if (d.report != null) openRecruitmentReport(wall[Number(d.report)]);
    if (d.source) button.querySelector(".sr-new")?.remove();
    if (d.source) navigateToPage("historyPage",{poolName:d.source,eventId:d.id,section:"eliteEventDetail"});
  });
  window.specialRecords = {render,visit};
})();
