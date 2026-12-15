const progressV12 = { mode:"combined",search:"",sort:"recent",filter:"all",teams:[],cards:new Map(),focus:null };
const PROGRESS_V12_PREF="gf2.progress.preferences.v2";
let progressDataCache=null;

let progressTeamControl, progressTeamFilter, progressTeamSummary, progressTeamOptions;
let displayedTeamsV12;
const unknownTeamV12 = {name: "未確認小隊"};

function teamDetailsV12(key) {
  const teams = characterArtMap.profiles?.teams;
  return teams && Object.hasOwn(teams, key) ? teams[key] : unknownTeamV12;
}

function characterProfileV12(name) {
  const profiles = characterArtMap.profiles?.roles;
  if (!profiles) return undefined;
  const officialId = characterArtMap.roles?.[name]?.officialId;
  return profiles[officialId] || Object.values(profiles).find(profile => profile.name === name);
}

function characterTeamV12(name) {
  return characterProfileV12(name)?.team || "unknown";
}

function teamWatermarkV12(team) {
  return team.logo
    ? `<img class="character-team-watermark" src="${escapeHtml(team.logo)}" alt="" aria-hidden="true">`
    : "";
}

function characterIdentityV12(name) {
  const profile = characterProfileV12(name);
  const team = teamDetailsV12(profile?.team);
  const profession = characterArtMap.profiles?.professions?.[profile?.profession];
  const icon = profession
    ? `<img class="character-profession-icon" src="${escapeHtml(profession.icon)}" alt="${escapeHtml(profession.name)}" title="${escapeHtml(profession.name)}">`
    : "";
  return {
    team: escapeHtml(team.name),
    teamTitle: escapeHtml(profile?.note || team.name),
    name: `<h3 class="character-name-with-profession">${icon}<span>${escapeHtml(name)}</span></h3>`,
    watermark: teamWatermarkV12(team)
  };
}

function renderTeamFilterV12(mode, available) {
  const isWeapon = mode === "weapon";
  progressTeamControl.hidden = isWeapon;
  progressTeamControl.closest(".progress-toolbar").classList.toggle("has-team-filter", !isWeapon);
  if (isWeapon) {
    progressTeamFilter.open = false;
    return;
  }
  const teams = characterArtMap.profiles?.teams;
  if (displayedTeamsV12 !== teams || !progressTeamOptions.hasChildNodes()) {
    displayedTeamsV12 = teams;
    const entries = [...Object.entries(teams || {}), ["unknown", unknownTeamV12]];
    if (teams) progressV12.teams = progressV12.teams.filter(key => key === "unknown" || Object.hasOwn(teams, key));
    progressTeamOptions.innerHTML = entries.map(([key, team]) => {
      const logo = team.logo
        ? `<img src="${escapeHtml(team.logo)}" alt="" style="--team-inset:${escapeHtml(team.inset)}">`
        : '<span class="team-option-empty" aria-hidden="true">—</span>';
      return `<label><input type="checkbox" value="${escapeHtml(key)}">${logo}<span>${escapeHtml(team.name)}</span><small>0</small></label>`;
    }).join("");
  }
  const counts = new Map();
  for (const item of available) {
    const team = characterTeamV12(item.name);
    counts.set(team, (counts.get(team) || 0) + 1);
  }
  for (const input of progressTeamOptions.querySelectorAll("input")) {
    const count = counts.get(input.value) || 0;
    input.checked = progressV12.teams.includes(input.value);
    input.closest("label").querySelector("small").textContent = count;
  }
  const selected = progressV12.teams.map(key => teamDetailsV12(key).name);
  progressTeamSummary.textContent = selected.length === 0 ? "全部小隊" : selected.length === 1 ? selected[0] : `已選 ${selected.length} 隊`;
  progressTeamFilter.querySelector("summary").title = selected.length ? selected.join("、") : "全部小隊";
}

function positionTeamFilterV12() {
  if (!progressTeamFilter.open) return;
  const rect = progressTeamFilter.querySelector("summary").getBoundingClientRect();
  const above = rect.top - 12;
  const below = window.innerHeight - rect.bottom - 12;
  const opensUp = below < 365 && above > below;
  progressTeamFilter.classList.toggle("opens-up", opensUp);
  progressTeamFilter.style.setProperty("--team-options-height", `${Math.max(72, Math.floor((opensUp ? above : below) - 64))}px`);
}

function initTeamFilterV12() {
  progressTeamControl = document.getElementById("progressTeamControl");
  progressTeamFilter = document.getElementById("progressTeamFilter");
  progressTeamSummary = document.getElementById("progressTeamSummary");
  progressTeamOptions = document.getElementById("progressTeamOptions");
  progressV12.teams = Array.isArray(progressV12.teams)
    ? [...new Set(progressV12.teams.filter(key => typeof key === "string"))]
    : [];
  progressTeamOptions.addEventListener("change", event => {
    if (event.target.type !== "checkbox") return;
    progressV12.teams = [...progressTeamOptions.querySelectorAll("input:checked")].map(input => input.value);
    renderProgressPageV12();
  });
  document.getElementById("clearProgressTeamsBtn").addEventListener("click", () => {
    progressV12.teams = [];
    renderProgressPageV12();
  });
  document.addEventListener("click", event => {
    if (!progressTeamFilter.contains(event.target)) progressTeamFilter.open = false;
  }, true);
  progressTeamFilter.addEventListener("toggle", positionTeamFilterV12);
  window.addEventListener("resize", positionTeamFilterV12);
  window.addEventListener("scroll", positionTeamFilterV12);
  progressTeamFilter.addEventListener("keydown", event => {
    if (event.key === "Escape" && progressTeamFilter.open) {
      event.stopPropagation();
      progressTeamFilter.open = false;
      progressTeamFilter.querySelector("summary").focus();
    }
  });
}

function getProgressDataCache() {
  const inputs=[records,poolMap,externalAcquisitions,itemMap,signatureMap,characterArtMap,weaponArtMap];
  if(!progressDataCache||inputs.some((value,index)=>value!==progressDataCache.inputs[index])) {
    progressDataCache={inputs,units:new Map(),loadouts:new Map(),recorded:new Map()};
  }
  return progressDataCache;
}

function progressModeV12(){const id=document.querySelector("[data-progress-target].active")?.dataset.progressTarget;return id==="characterProgressPanel"?"character":id==="weaponProgressPanel"?"weapon":"combined"}
function poolDefinitionV12(periodId){return window.gf2PoolResolver.definitionForKey(poolMap,periodId)}
function unitSourcesV12(kind){return kind==="weapon"?["軍備提升","自選武器"]:["定向採購","自選人形"]}
function sourceStatsV12(kind){const [limited,selected]=unitSourcesV12(kind);return mergeProgressStats(getLimitedPoolStats(limited),getSelectedPoolStats(selected))}
function recordsForPoolV12(kind,periodId){return unitSourcesV12(kind).flatMap(source=>getRecordsByPeriod(source,periodId))}

function buildPeriodsV12(stat,kind) {
  const groups = new Map();
  for (const detail of stat.upPullDetails) {
    if (!groups.has(detail.periodId)) groups.set(detail.periodId, []);
    groups.get(detail.periodId).push(detail);
  }
  return [...groups].map(([periodId, details]) => {
    const records = recordsForPoolV12(kind, periodId);
    const definition = poolDefinitionV12(periodId);
    const times = [...records.map(record => record.time), ...details.map(detail => detail.time)]
      .filter(Boolean).sort((a,b) => new Date(a) - new Date(b));
    return {
      periodId, poolId: details[0].poolId,
      name: definition ? definition.displayName + (definition.verificationStatus === "cross-tool-candidate" ? "（卡池期別待確認）" : "") : "未識別卡池",
      opening: formatPoolOpening(definition),
      candidateWindow: formatCandidateWindow(definition),
      actualStart: times[0] ? getDateOnly(times[0]) : "日期未知",
      actualEnd: times.at(-1) ? getDateOnly(times.at(-1)) : "日期未知",
      totalPulls: records.reduce((sum, record) => sum + getRecordPullCount(record), 0),
      shared: records.some(record=>record.source.startsWith("自選")),
      details, records
    };
  }).sort((a,b) => new Date(b.actualEnd) - new Date(a.actualEnd));
}

function recordedUnitsV12(kind) {
  return cachedValue(getProgressDataCache().recorded,kind,()=>computeRecordedUnitsV12(kind));
}

function computeRecordedUnitsV12(kind) {
  const counts=new Map();
  for(const record of getGameRecords()) {
    if(record.rarity!=="橙色" || !window.gf2OverviewStats.GENERAL_RECRUITMENT_POOLS.has(record.source)) continue;
    const actualKind=getRecruitmentItemKind(record);
    if(actualKind!==kind || !record.name || record.name.startsWith("未知")) continue;
    const entry=counts.get(record.name)||{count:0,lastTime:null};
    entry.count++;
    if(!entry.lastTime || new Date(record.time)>new Date(entry.lastTime)) entry.lastTime=record.time;
    counts.set(record.name,entry);
  }
  return counts;
}

function aggregateUnitsV12(kind) {
  return cachedValue(getProgressDataCache().units,kind,()=>computeUnitsV12(kind));
}

function computeUnitsV12(kind) {
  const stats = new Map(sourceStatsV12(kind).map(stat => [stat.name, stat]));
  const recorded=recordedUnitsV12(kind);
  const permanentNames=kind==="weapon"?permanentWeaponNames:permanentTargetCharacters;
  for(const [name] of recorded) {
    if(!stats.has(name) && !permanentNames.includes(name)) stats.set(name,createCharacterStat(name));
  }
  externalAcquisitions.filter(entry => entry.itemType === kind).forEach(entry => {
    if (!stats.has(entry.itemName)) stats.set(entry.itemName,createCharacterStat(entry.itemName));
  });
  return [...stats.values()].map(stat => {
    const periods = buildPeriodsV12(stat,kind);
    const totalPulls = periods.reduce((sum,period) => sum + period.totalPulls,0);
    const externalCount = getExternalAcquisitionCount(stat.name,kind);
    const recordedCount=Math.max(stat.upCount,recorded.get(stat.name)?.count||0);
    const ownedCount=recordedCount+externalCount;
    return {
      key:`${kind}:${stat.name}`, kind:"unit", itemKind:kind, name:stat.name, stat, periods, totalPulls,
      acquisitionPulls:stat.acquisitionPulls, up:stat.upCount, completedUp:stat.completedUpCount,
      unknownCost:stat.unknownCostCount, provisionalCount:stat.provisionalCount,
      off:stat.offRateCount, elite:stat.upCount+stat.offRateCount, externalCount, ownedCount,
      art:kind==="weapon"?weaponArtMap.weapons?.[stat.name]:characterArtMap.roles?.[stat.name]?.illustration,
      recordedCount, latest:Math.max(new Date(stat.lastTime||0).getTime(),new Date(recorded.get(stat.name)?.lastTime||0).getTime())
    };
  });
}

function emptyUnitV12(name,kind) {
  const stat=createCharacterStat(name), externalCount=getExternalAcquisitionCount(name,kind);
  const recorded=recordedUnitsV12(kind).get(name);
  const recordedCount=recorded?.count||0;
  return {key:`${kind}:${name}`,kind:"unit",itemKind:kind,name,stat,periods:[],totalPulls:0,
    acquisitionPulls:0,up:0,completedUp:0,unknownCost:0,provisionalCount:0,off:0,elite:0,
    externalCount,recordedCount,ownedCount:recordedCount+externalCount,
    art:kind==="weapon"?weaponArtMap.weapons?.[name]:characterArtMap.roles?.[name]?.illustration,
    latest:recorded?.lastTime?new Date(recorded.lastTime).getTime():0};
}

function mergeLoadoutsV12() {
  return cachedValue(getProgressDataCache().loadouts,"combined",computeLoadoutsV12);
}

function computeLoadoutsV12() {
  const characters=aggregateUnitsV12("character"), weapons=aggregateUnitsV12("weapon");
  const characterMap=new Map(characters.map(item=>[item.name,item]));
  const weaponMap=new Map(weapons.map(item=>[item.name,item]));
  weapons.forEach(weapon=>{
    const owner=Object.entries(signatureMap).find(([,signature])=>signature===weapon.name)?.[0];
    if(owner&&!characterMap.has(owner))characterMap.set(owner,emptyUnitV12(owner,"character"));
  });
  return [...characterMap.values()].map(character=>{
    const signatureName=signatureMap[character.name];
    if(!signatureName)return null;
    const signature=weaponMap.get(signatureName)||emptyUnitV12(signatureName,"weapon");
    return {key:`combined:${character.name}`,kind:"combined",name:character.name,signatureName,character,signature,
      totalPulls:character.totalPulls+signature.totalPulls,acquisitionPulls:character.acquisitionPulls+signature.acquisitionPulls,
      up:character.up+signature.up,completedUp:character.completedUp+signature.completedUp,
      unknownCost:character.unknownCost+signature.unknownCost,provisionalCount:character.provisionalCount+signature.provisionalCount,
      off:character.off+signature.off,elite:character.elite+signature.elite,externalCount:character.externalCount+signature.externalCount,
      latest:Math.max(character.latest,signature.latest),completed:character.ownedCount>=7&&signature.ownedCount>=1,
      sixSix:character.ownedCount>=7&&signature.ownedCount>=6};
  }).filter(Boolean);
}

function valuesV12(item) {
  const known=item.completedUp;
  return {pulls:item.unknownCost?null:item.acquisitionPulls,average:known?item.acquisitionPulls/known:null,
    upRate:known+item.off?known/(known+item.off):null,recent:item.latest||0,up:item.up,off:item.off};
}

function metricValuesV12(item){const completedCost=item.acquisitionPulls;
  const known=item.completedUp;
  const pricedElites=known+item.off;
  return {eliteRate:completedCost&&pricedElites?`${(pricedElites/completedCost*100).toFixed(1)}%`:"—",
    eliteCost:pricedElites?`${(completedCost/pricedElites).toFixed(1)} 抽`:"—",
    upProbability:completedCost&&known?`${(known/completedCost*100).toFixed(1)}%`:"—",
    upCost:known?`${(completedCost/known).toFixed(1)} 抽`:"—",
    hitRate:known+item.off?`${(known/(known+item.off)*100).toFixed(1)}%`:"—"};
}

function costNoteV12(item) {
  return item.unknownCost ? `｜${item.unknownCost} 次成本未知` : "";
}

function filterSortV12(items,mode){
  const q=progressV12.search.trim().toLocaleLowerCase("zh-Hant");
  const filtered = items.filter(item => {
    const text = item.kind === "combined" ? `${item.name} ${item.signatureName}` : item.name;
    if (q && !text.toLocaleLowerCase("zh-Hant").includes(q)) return false;
    if (mode !== "weapon" && progressV12.teams.length && !progressV12.teams.includes(characterTeamV12(item.name))) return false;
    const filter = progressV12.filter;
    if (filter === "all") return true;
    if (mode === "combined") {
      return filter === "character" ? item.character.ownedCount > 0
        : filter === "weapon" ? item.signature.ownedCount > 0
        : filter === "sixOne" ? item.completed
        : filter === "sixSix" ? item.sixSix : true;
    }
    if (filter === "limited") return item.periods.some(period => period.records.some(record => record.source === (mode === "weapon" ? "軍備提升" : "定向採購")));
    if (filter === "selected") return item.periods.some(period => period.records.some(record => record.source === (mode === "weapon" ? "自選武器" : "自選人形")));
    return filter === "offRate" ? item.off > 0 : true;
  });
  if(progressV12.sort==="name")return filtered.sort((a,b)=>a.name.localeCompare(b.name,"zh-Hant")||a.key.localeCompare(b.key));
  const map={recent:["recent",-1],pullsDesc:["pulls",-1],pullsAsc:["pulls",1],averageDesc:["average",-1],averageAsc:["average",1],upRateDesc:["upRate",-1]},[metric,direction]=map[progressV12.sort]||map.recent;
  return filtered.sort((a,b)=>{const av=valuesV12(a)[metric],bv=valuesV12(b)[metric];if(av===null&&bv!==null)return 1;if(bv===null&&av!==null)return-1;if(av!==bv)return(av-bv)*direction;return a.key.localeCompare(b.key)});
}

function metricsHtmlV12(item,extraClass=""){const metric=metricValuesV12(item);return`<div class="progress-card-metrics unified-up-metrics ${extraClass}"><div><span title="成本可確認的 UP 次數除以已完成的 UP 獲取總成本">UP 機率</span><strong>${metric.upProbability}</strong></div><div><span title="已完成的 UP 獲取總成本除以成本可確認的 UP 次數">平均 UP 抽數</span><strong>${metric.upCost}</strong></div><div><span title="已完成且成本可確認的 UP 獲取統計">命中率</span><strong>${metric.hitRate}</strong></div></div>`}

function combinedCardV12(item) {
  progressV12.cards.set(item.key, item);
  const character = item.character, signature = item.signature;
  const identity = characterIdentityV12(item.name);
  const roleArt = characterArtMap.roles?.[item.name];
  const art = roleArt?.display || roleArt?.illustration;
  const weapon = weaponArtMap.weapons?.[item.signatureName];
  const status = item.sixSix ? "6+6 COMPLETE" : item.completed ? "6+1 COMPLETE" : "IN PROGRESS";
  const cone = Math.min(6, Math.max(character.ownedCount - 1, 0));
  const tuning = signature.ownedCount ? Math.min(signature.ownedCount, 6) : 0;
  return `<article class="character-stat-card combined-stat-card ${item.completed ? "is-complete" : "is-pending"}" tabindex="0" role="button" data-progress-v12="${escapeHtml(item.key)}">
    <div class="loadout-card-header">
      ${identity.watermark}
      ${renderVisualArt(art, "loadout-character-art", item.name)}
      <div class="loadout-identity"><span class="loadout-code" title="${identity.teamTitle}">${identity.team}</span>${identity.name}<p class="character-stat-meta">專武：${escapeHtml(item.signatureName)}</p></div>
      <span class="loadout-status ${item.sixSix ? "is-legend" : ""}">${item.sixSix ? '<span class="achievement-mark" aria-hidden="true">✦</span>' : ""}${status}</span>
    </div>
    <div class="combined-loadout-body compact-loadout-summary">
      <div class="loadout-cost-panel">
        <span title="已獲取 UP 的已知抽卡成本，養成進度依所有已記錄獲取計算">${cone}＋${tuning} 總成本</span>
        <strong>${item.acquisitionPulls}<small>抽${item.unknownCost ? "（已知）" : ""}</small></strong>
      </div>
      <div class="loadout-progress-panel">
        <div><span title="依已記錄獲取及額外獲取推算">目前進度</span><strong>${character.ownedCount ? `${cone} 椎` : "無獲取紀錄"}</strong><small>${signature.ownedCount ? `調校 ${tuning} 等` : "專武無獲取紀錄"}</small></div>
        ${renderVisualArt(weapon, "loadout-signature-art", item.signatureName)}
      </div>
    </div>
    <div class="combined-result-heading"><span>人形＋專武抽卡統計</span><small>${item.elite} 菁英｜${item.up} UP／${item.off} 歪${costNoteV12(item)}${item.externalCount ? `｜額外 +${item.externalCount}` : ""}</small></div>
    ${metricsHtmlV12(item, "combined-summary-metrics")}
    <div class="progress-card-footer"><span>查看完整分析</span><b>→</b></div>
  </article>`;
}

function unitCardV12(item) {
  progressV12.cards.set(item.key, item);
  const isWeapon = item.itemKind === "weapon";
  const identity = isWeapon ? null : characterIdentityV12(item.name);
  const art = isWeapon ? item.art : characterArtMap.roles?.[item.name]?.display || item.art;
  const progress = isWeapon
    ? item.ownedCount ? `調校 ${Math.min(item.ownedCount, 6)} 等` : "無獲取紀錄"
    : item.ownedCount ? `${Math.min(6, Math.max(item.ownedCount - 1, 0))} 椎` : "無獲取紀錄";
  return `<article class="character-stat-card period-stat-card aggregate-unit-card is-${item.itemKind}" tabindex="0" role="button" data-progress-v12="${escapeHtml(item.key)}">
    <div class="period-card-visual">
      ${identity?.watermark || ""}
      ${renderVisualArt(art, `period-${item.itemKind}-art`, item.name)}
      <div class="period-card-identity"><span title="${identity?.teamTitle || "WEAPON ARCHIVE"}">${identity?.team || "WEAPON ARCHIVE"}</span>${identity?.name || `<h3>${escapeHtml(item.name)}</h3>`}<p>${item.periods.length} 期卡池｜${progress}${item.externalCount ? `｜額外 +${item.externalCount}` : ""}</p></div>
      <em>完整統計</em>
    </div>
    <div class="period-result-summary">
      <div class="unit-cost"><span>${item.unknownCost ? "已知 UP 成本" : "總成本"}</span><strong>${item.up ? item.acquisitionPulls : "—"}${item.up ? "<small>抽</small>" : ""}</strong></div>
      <div class="unit-result"><span>菁英獲取</span><strong>${item.elite} 次</strong><small>${item.up} UP／${item.off} 歪${costNoteV12(item)}</small></div>
    </div>
    ${metricsHtmlV12(item)}
    <div class="progress-card-footer"><span>查看完整分析</span><b>→</b></div>
  </article>`;
}

function toolbarV12(mode){const sorts=[["recent","近期獲取"],["pullsDesc","總抽數最多"],["pullsAsc","總抽數最少"],["averageDesc","平均 UP 抽數最高"],["averageAsc","平均 UP 抽數最低"],["upRateDesc","UP 命中率最高"],["name","名稱排序"]],filters=mode==="combined"?[["all","全部"],["character","有本體獲取紀錄"],["weapon","有專武獲取紀錄"],["sixOne","已完成 6+1"],["sixSix","已完成 6+6"]]:[["all","全部"],["limited",mode==="weapon"?"軍備提升":"限定 UP"],["selected",mode==="weapon"?"自選武器":"自選招募"],["offRate","有抽歪紀錄"]];if(!filters.some(option=>option[0]===progressV12.filter))progressV12.filter="all";progressSortSelect.innerHTML=sorts.map(option=>`<option value="${option[0]}"${option[0]===progressV12.sort?" selected":""}>${option[1]}</option>`).join("");progressFilterSelect.innerHTML=filters.map(option=>`<option value="${option[0]}"${option[0]===progressV12.filter?" selected":""}>${option[1]}</option>`).join("");progressSearchInput.value=progressV12.search}
function renderProgressPageV12(){
  const mode=progressModeV12();
  progressV12.mode=mode;
  toolbarV12(mode);
  progressV12.cards.clear();
  const available=mode==="combined"?mergeLoadoutsV12():aggregateUnitsV12(mode);
  renderTeamFilterV12(mode, available);
  const items=filterSortV12(available,mode);
  const target=document.getElementById(mode==="combined"?"combinedLoadoutStats":mode==="character"?"targetCharacterStats":"weaponTargetStats");
  target.before(progressEmptyState);
  target.innerHTML=items.map(item=>mode==="combined"?combinedCardV12(item):unitCardV12(item)).join("");
  document.querySelectorAll("#progressPage .character-stats-grid").forEach(grid=>{if(grid!==target)grid.innerHTML=""});
  progressResultSummary.textContent=`${items.length} 張卡片`;
  progressEmptyState.classList.toggle("hidden",items.length>0);
  const hasRecords=records.length>0 || externalAcquisitions.length>0;
  const filtered=available.length>0;
  document.getElementById("progressEmptyTitle").textContent=filtered?"沒有符合條件的紀錄":hasRecords?"此檢視尚無養成紀錄":"尚無抽卡紀錄";
  document.getElementById("progressEmptyText").textContent=filtered?"可以修改名稱、排序或篩選條件。":hasRecords?"獲取適用的人形或武器，或登記額外獲取後即可查看。":"更新資料或匯入備份後，即可查看養成進度。";
  emptyClearProgressBtn.classList.toggle("hidden",!filtered);
  document.getElementById("progressEmptySyncBtn").classList.toggle("hidden",filtered||hasRecords);
  document.getElementById("progressEmptyImportBtn").classList.toggle("hidden",filtered||hasRecords);
  document.getElementById("progressEmptyExternalBtn").classList.toggle("hidden",filtered||!hasRecords);
  try{localStorage.setItem(PROGRESS_V12_PREF,JSON.stringify({search:progressV12.search,sort:progressV12.sort,filter:progressV12.filter,teams:progressV12.teams}))}catch(_){}
}

function numberedDetailsV12(item){
  if(item.kind==="combined"){const character=item.character.stat.upPullDetails.map(detail=>({...detail,itemKind:"character",label:item.name})),weapon=item.signature.stat.upPullDetails.map(detail=>({...detail,itemKind:"weapon",label:item.signatureName})),counters={character:0,weapon:0};return sortByGameOrder([...character,...weapon]).map(detail=>({...detail,order:++counters[detail.itemKind]})).reverse()}
  return sortByGameOrder(item.stat.upPullDetails).map((detail,index)=>({...detail,itemKind:item.itemKind,label:item.name,order:index+1})).reverse();
}
function itemPeriodsV12(item){if(item.kind!=="combined")return item.periods.map(period=>({...period,itemKind:item.itemKind}));return[...item.character.periods.map(period=>({...period,itemKind:"character"})),...item.signature.periods.map(period=>({...period,itemKind:"weapon"}))].sort((a,b)=>new Date(b.actualEnd||0)-new Date(a.actualEnd||0))}
function drawerMetricsV12(item){const metric=metricValuesV12(item);return`<div class="drawer-metric-sections"><section><h4>獲取效率</h4><div class="drawer-metric-row drawer-metric-row-two"><div><span>菁英機率</span><b>${metric.eliteRate}</b></div><div><span>平均菁英抽數</span><b>${metric.eliteCost}</b></div></div></section><section><h4 title="依已完成且成本可確認的 UP 獲取計算，未完成墊抽與未歸屬抽歪保留在卡池統計">UP 表現</h4><div class="drawer-metric-row"><div><span title="成本可確認的 UP 次數除以已完成的 UP 獲取總成本">UP 機率</span><b>${metric.upProbability}</b></div><div><span title="已完成的 UP 獲取總成本除以成本可確認的 UP 次數">平均 UP 抽數</span><b>${metric.upCost}</b></div><div><span>命中率</span><b>${metric.hitRate}</b><em class="drawer-hit-summary"><span>${item.up} UP／${item.off} 歪</span>${item.unknownCost ? `<span class="drawer-confidence-note">成本未知 ${item.unknownCost} 次</span>` : ""}</em></div></div></section></div>`}

function characterDrawerClassV12(art, item) {
  const layout = getArtPresentation(art);
  if (layout?.portrait) return "character-drawer-hero has-portrait";
  const clearCorners = layout?.drawerClearCorners;
  const needsFooter = !clearCorners || item.unknownCost || item.externalCount || item.acquisitionPulls >= 100000;
  return `character-drawer-hero${needsFooter ? " has-art-footer" : ""}`;
}

function drawerPortraitV12(path, name, header = false, preferCloseup = true) {
  const closeup = characterArtMap.roles?.[name]?.closeup;
  if (!header && preferCloseup && closeup) {
    return `<span class="drawer-character-art portrait-frame" data-art-size="600x800">
      <img class="drawer-closeup" src="${escapeHtml(closeup)}" data-doll="${escapeHtml(name)}" decoding="async" alt="">
    </span>`;
  }
  const {portrait, size} = getArtPresentation(path) || {};
  if (!portrait || !size) {
    if (!header) return renderVisualArt(path, "drawer-character-art", name);
    const head = characterArtMap.roles?.[name]?.head;
    return head ? `<img class="drawer-head-fallback" src="${escapeHtml(head)}" alt="">` : "";
  }
  const [width, height] = size;
  const style = `--portrait-height:${height / portrait.height * 100}%;` +
    `--portrait-x:${-portrait.centerX / width * 100}%;--portrait-top:${-portrait.top / portrait.height * 100}%`;
  const frame = header ? "drawer-display" : "drawer-character-art";
  return `<span class="${frame} portrait-frame" style="${style}" data-art-size="${width}x${height}">
    <img src="${escapeHtml(path)}" alt="" decoding="async">
  </span>`;
}

function renderDrawerPoolV12(period) {
  const source = period.records[0]?.source ?? period.details[0]?.source;
  const events = renderRecordedPeriodEvents(source, period.periodId, {compact:true});
  return `<details class="drawer-period-card">
    <summary>
      <div class="drawer-period-heading">
        <div><span>${period.itemKind === "weapon" ? "武器卡池" : "人形卡池"}</span><strong>${escapeHtml(period.name)}</strong></div>
        <div class="drawer-list-cost"><span>${period.shared ? "本池總抽數" : "本期投入"}</span><b>${period.totalPulls} 抽</b></div>
      </div>
      <small>開放 ${escapeHtml(period.opening)}</small>
      ${period.candidateWindow ? `<small>${escapeHtml(period.candidateWindow)}</small>` : ""}
      <small>實際抽卡 ${escapeHtml(period.actualStart)} ～ ${escapeHtml(period.actualEnd)}</small>
    </summary>
    <div class="drawer-period-body">${events}</div>
  </details>`;
}

function openDrawerV12(item,trigger){
  if(!item)return;progressV12.focus=trigger||document.activeElement;const combined=item.kind==="combined",isWeapon=!combined&&item.itemKind==="weapon";detailDrawerTitle.textContent=item.name;detailDrawerSubtitle.textContent=combined?`專武 ${item.signatureName}｜人形與專武合併統計`:`${isWeapon?"武器":"人形"}完整統計｜${item.periods.length} 期卡池`;
  const role = isWeapon ? null : characterArtMap.roles?.[item.name];
  document.getElementById("drawerHeadshot").innerHTML = role ? drawerPortraitV12(role.display, item.name, true) : "";
  if(combined){const art=role?.illustration,weapon=weaponArtMap.weapons?.[item.signatureName];drawerOverview.innerHTML=`<div class="drawer-hero ${characterDrawerClassV12(art,item)} combined-drawer-hero">${drawerPortraitV12(art, item.name)}${renderVisualArt(weapon, "drawer-weapon-art", item.signatureName)}<div><span>${item.unknownCost ? "合計已知成本" : "合計總成本"}</span><strong>${item.acquisitionPulls} 抽</strong><small>${item.up} UP／${item.off} 歪${costNoteV12(item)}${item.externalCount?`｜額外 +${item.externalCount}`:""}</small></div></div><div class="drawer-section-title">獲取成本</div><div class="drawer-kpis drawer-kpis-three"><div><span>人形總成本</span><strong>${item.character.acquisitionPulls} 抽</strong></div><div><span>武器總成本</span><strong>${item.signature.acquisitionPulls} 抽</strong></div><div><span>合計</span><strong>${item.acquisitionPulls} 抽</strong></div></div>${drawerMetricsV12(item)}`}
  else{const progress=isWeapon?(item.ownedCount?`調校 ${Math.min(item.ownedCount,6)} 等`:"無獲取紀錄"):(item.ownedCount?`${Math.min(6,Math.max(item.ownedCount-1,0))} 椎`:"無獲取紀錄");drawerOverview.innerHTML=`<div class="drawer-hero ${isWeapon?"is-weapon":characterDrawerClassV12(item.art,item)}">${isWeapon ? renderVisualArt(item.art, "drawer-single-weapon-art", item.name) : drawerPortraitV12(item.art, item.name)}<div><span>${item.unknownCost ? "已知成本" : "總成本"}</span><strong>${item.acquisitionPulls} 抽</strong><small>${progress}${costNoteV12(item)}${item.externalCount?`｜額外 +${item.externalCount}`:""}</small></div></div><div class="drawer-section-title">統計總覽</div><div class="drawer-kpis drawer-kpis-three"><div><span>參與卡池</span><strong>${item.periods.length} 期</strong></div><div><span>獲取總成本</span><strong>${item.acquisitionPulls} 抽</strong></div><div><span>${isWeapon?"武器調校":"人形椎體"}</span><strong>${isWeapon?(item.ownedCount?`${Math.min(item.ownedCount,6)} 等`:"無獲取紀錄"):(item.ownedCount?`${Math.min(6,Math.max(item.ownedCount-1,0))} 椎`:"無獲取紀錄")}</strong></div></div>${drawerMetricsV12(item)}`}
  if (combined) {
    drawerOverview.insertAdjacentHTML("afterbegin",'<button type="button" class="secondary-btn drawer-report-btn">分享戰報</button>');
    drawerOverview.querySelector(".drawer-report-btn").addEventListener("click", () => openRecruitmentReport(item));
  }
  const details=numberedDetailsV12(item);drawerRecords.innerHTML=details.length?`<div class="drawer-record-list">${details.map(detail=>`<article><div><strong>${detail.itemKind==="weapon"?`第 ${detail.order} 把`:`第 ${detail.order} 隻`}${combined?` · ${escapeHtml(detail.label)}`:""}</strong><small>${escapeHtml(detail.time||"日期未知")}</small></div><div class="drawer-list-cost"><span>UP 成本</span><b>${detail.count === null ? "未知" : `${detail.count} 抽`}</b></div></article>`).join("")}</div>`:`<div class="drawer-empty">尚無 UP 獲取紀錄</div>`;
  const periods=itemPeriodsV12(item);
  drawerPools.innerHTML=periods.length
    ? `<div class="drawer-pool-list">${periods.map(renderDrawerPoolV12).join("")}</div>`
    : '<div class="drawer-empty">尚無可辨識的卡池履歷</div>';
  document.querySelectorAll("[data-drawer-tab]").forEach((button,index)=>button.classList.toggle("active",index===0));
  document.querySelectorAll(".drawer-panel").forEach((panel,index)=>panel.classList.toggle("active",index===0));
  openAppOverlay("detailDrawerShell",trigger||document.activeElement);
  refreshTabGroups();
  document.querySelectorAll(".drawer-panel").forEach(panel=>{panel.scrollTop=0});
  closeDetailDrawerBtn.focus({preventScroll:true});
}

function findUnifiedItemV12(name){const unit=[...aggregateUnitsV12("character"),...aggregateUnitsV12("weapon")].find(item=>item.name===name);if(unit)return unit;return mergeLoadoutsV12().find(item=>item.name===name)}
function openDetailDrawerV12(name){openDrawerV12(findUnifiedItemV12(name),document.activeElement)}
const closeDrawerOriginalV12=closeDetailDrawer;closeDetailDrawer=function(){closeDrawerOriginalV12();progressV12.focus=null};openDetailDrawer=openDetailDrawerV12;
const renderOriginalV12=renderTargetCharacterStats;renderTargetCharacterStats=function(){renderProgressPageV12()};renderCombinedLoadoutStats=function(){renderProgressPageV12()};

function initProgressV12(){
  try{Object.assign(progressV12,JSON.parse(localStorage.getItem(PROGRESS_V12_PREF)||"{}"))}catch(_){}
  initTeamFilterV12();
  const page=document.getElementById("progressPage");page.addEventListener("click",event=>{const card=event.target.closest("[data-progress-v12]");if(!card)return;event.stopImmediatePropagation();openDrawerV12(progressV12.cards.get(card.dataset.progressV12),card)},true);page.addEventListener("keydown",event=>{const card=event.target.closest("[data-progress-v12]");if(!card||!["Enter"," "].includes(event.key))return;event.preventDefault();event.stopImmediatePropagation();openDrawerV12(progressV12.cards.get(card.dataset.progressV12),card)},true);
  document.querySelectorAll("[data-progress-target]").forEach(button=>button.addEventListener("click",()=>{progressV12.filter="all";closeDetailDrawer();requestAnimationFrame(renderProgressPageV12)}));progressSearchInput.addEventListener("input",event=>{progressV12.search=event.target.value;renderProgressPageV12()});progressSortSelect.addEventListener("change",event=>{progressV12.sort=event.target.value;renderProgressPageV12()});progressFilterSelect.addEventListener("change",event=>{progressV12.filter=event.target.value;renderProgressPageV12()});const clear=()=>{progressV12.search="";progressV12.sort="recent";progressV12.filter="all";progressV12.teams=[];renderProgressPageV12()};clearProgressFiltersBtn.addEventListener("click",clear);emptyClearProgressBtn.addEventListener("click",clear);renderProgressPageV12();
}
initProgressV12();
