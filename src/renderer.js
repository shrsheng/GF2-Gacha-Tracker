let records = [];
let rawRecords = [];
let accountContext = null;
let accountInfo = null;
let accountOperationBusy = false;
let statsCache = null;
let poolCatalogController = null;
let recruitmentPlanUI = null;
let poolCatalogData = null;
const overlayStack = [];

function focusableControls(shell) {
  return [...shell.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]')]
    .filter(element => element.tabIndex >= 0 && element.getClientRects().length > 0);
}

function openAppOverlay(id, trigger = document.activeElement) {
  const shell = document.getElementById(id);
  if (!overlayStack.some(entry => entry.shell === shell)) overlayStack.push({shell, trigger});
  shell.classList.remove("hidden");
  shell.setAttribute("aria-hidden", "false");
  document.documentElement.classList.add("overlay-open");
}

function closeAppOverlay(id) {
  const shell = document.getElementById(id);
  if (!shell || shell.classList.contains("hidden")) return;
  const index = overlayStack.findIndex(entry => entry.shell === shell);
  const wasTop = index === overlayStack.length - 1;
  const entry = index >= 0 ? overlayStack.splice(index, 1)[0] : null;
  shell.classList.add("hidden");
  shell.setAttribute("aria-hidden", "true");
  if (!overlayStack.length) document.documentElement.classList.remove("overlay-open");
  if (entry && wasTop) {
    const top = overlayStack.at(-1)?.shell;
    const target = entry.trigger;
    if (target?.isConnected && target.getClientRects().length && (!top || top.contains(target))) {
      if (target.disabled) requestAnimationFrame(() => { if (!target.disabled && target.isConnected) target.focus({preventScroll:true}); });
      else target.focus({preventScroll:true});
    }
    else if (top) focusableControls(top)[0]?.focus({preventScroll:true});
  }
}

function initOverlayControls() {
  document.addEventListener("keydown", event => {
    // Disabling the export button can temporarily move focus to the body.
    if (document.querySelector("dialog:modal")) return;
    const top = overlayStack.at(-1)?.shell;
    if (!top) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      const closers = {accountModal:closeAccountModal, accountEditModal:closeAccountEditModal,
        brandLogoModal:closeBrandLogoModal, externalAcquisitionModal:closeExternalAcquisitionModal,
        detailDrawerShell:closeDetailDrawer};
      closers[top.id]?.();
    } else if (event.key === "Tab") {
      const controls = focusableControls(top);
      if (!controls.length) { event.preventDefault(); return; }
      const first = controls[0], last = controls.at(-1), active = document.activeElement;
      if (!top.contains(active) || (event.shiftKey ? active === first : active === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus({preventScroll:true});
      }
    }
  }, true);
  document.addEventListener("focusin", event => {
    if (event.target.closest?.("dialog[open]")) return;
    const top = overlayStack.at(-1)?.shell;
    if (top && !top.contains(event.target)) focusableControls(top)[0]?.focus({preventScroll:true});
  });
}

function refreshTabGroups() {
  document.querySelectorAll('[role="tablist"]').forEach(group => {
    const buttons = [...group.querySelectorAll("button")];
    const activeButton = buttons.find(button => button.classList.contains("active")) || buttons[0];
    buttons.forEach(button => {
      const active = button === activeButton;
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
    });
  });
}

function initTabKeyboardNavigation() {
  refreshTabGroups();
  document.addEventListener("keydown", event => {
    const group = event.target.closest?.('[role="tablist"]');
    if (!group || !["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) return;
    const buttons = [...group.querySelectorAll("button:not(:disabled)")].filter(button => button.getClientRects().length);
    const index = buttons.indexOf(event.target);
    if (index < 0 || !buttons.length) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 :
      (index + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next].click();
    buttons[next].focus({preventScroll:true});
    refreshTabGroups();
  });
  document.addEventListener("click", event => {
    if (event.target.closest?.('[role="tablist"]')) refreshTabGroups();
  });
}

function getStatsCache() {
  if (!statsCache || statsCache.records!==records || statsCache.poolMap!==poolMap) {
    statsCache={records,poolMap,lists:new Map(),periods:new WeakMap(),classifications:new WeakMap(),
      journeys:new Map(),history:new Map(),acquisitions:new Map(),periodRecords:new Map(),periodEvents:new Map(),catalogPeriods:new Map()};
  }
  return statsCache;
}

function cachedValue(cache,key,compute) {
  if(!cache.has(key)) cache.set(key,compute());
  return cache.get(key);
}

async function runAccountOperation(action) {
  if (accountOperationBusy) return;
  accountOperationBusy=true;
  const buttons=["realSyncBtn","fullSyncBtn","continueSyncVerificationBtn","confirmSyncIdentityBtn","accountSwitcherBtn","createAccountBtn","saveAccountEditBtn","saveSyncConfigBtn",
    "importBtn","importManualBtn","clearBtn","updateItemMapBtn","exportBtn"].map(id=>document.getElementById(id)).filter(Boolean);
  buttons.push(...document.querySelectorAll("[data-data-action]"));
  buttons.forEach(button=>button.disabled=true);
  try {await action();}
  catch(error){console.error(error);alert(error.message||"操作失敗，請稍後再試");}
  finally {accountOperationBusy=false;buttons.forEach(button=>button.disabled=false);}
}

function bindAccountAction(id,action) {
  document.getElementById(id).addEventListener("click",()=>runAccountOperation(action));
}

let externalAcquisitions = [];
let itemMap = {};
let signatureMap = {};
let characterArtMap = { roles: {}, wallpapers: {} };
let weaponArtMap = { weapons: {} };
let outfitPoolMap = { pools: {} };
let poolMap = { pools: [] };
let currentRecordPage = 1;
let currentPoolFilter = "全部";
let currentRarityFilter = "全部";
let currentRecordSearch = "";
let pendingRecordFocusId = null;
let editingAccountId = null;
const RECORD_PAGE_SIZE_PREF_KEY = "gf2.records.pageSize";
const RECORD_PAGE_SIZE_OPTIONS = [6, 10, 20, 30, 50, 100];
let recordsPerPage = getSavedRecordPageSize();
const ANALYSIS_PREF_KEY = "gf2.recruitmentAnalysis.preferences";
const recruitmentAnalysisState = {
  category: "limited",
  poolName: "定向採購",
  historyView: "portrait",
  eliteFilter: "all",
  elitePeriodKey: null,
  distributionView: "elite",
  advancedExpanded: false,
  selectedEventId: null,
  selectedPeriodKey: null
};
const recruitmentPoolGroups = {
  limited: ["定向採購", "軍備提升"],
  standard: ["常規採購", "新手採購"],
  selected: ["自選人形", "自選武器"],
  special: ["新裝採購", "神秘箱"]
};

const permanentTargetCharacters = [
  "維普蕾",
  "佩里緹亞",
  "托洛洛",
  "瓊玖",
  "塞布麗娜",
  "莫辛納甘",
  "緋",
  "哈卜茜"
];

const permanentWeaponNames = [
  "斯摩希克",
  "獵心者",
  "光學幻境",
  "游星",
  "金石奏",
  "梅扎露娜",
  "赫斯提亞",
  "二律背反"
];

function sortByGameOrder(recordsToSort, direction = "oldToNew") {
  return [...recordsToSort].sort((a, b) => {
    const resolver = window.gf2PoolResolver;
    const aTime = resolver.timestamp(a);
    const bTime = resolver.timestamp(b);
    const first = aTime === null ? new Date(a.time).getTime() : aTime * 1000;
    const second = bTime === null ? new Date(b.time).getTime() : bTime * 1000;
    const timeDiff =
      direction === "oldToNew"
        ? first - second
        : second - first;

    if (Number.isFinite(timeDiff) && timeDiff !== 0) return timeDiff;

    if(first===second) {
      const poolA=JSON.stringify([a.source,resolver.recordServer(poolMap,a,poolMap.server)]);
      const poolB=JSON.stringify([b.source,resolver.recordServer(poolMap,b,poolMap.server)]);
      if(poolA!==poolB) return poolA.localeCompare(poolB)*(direction==="oldToNew"?1:-1);
      const orderA=Number.isInteger(a.syncOrder)?a.syncOrder:null;
      const orderB=Number.isInteger(b.syncOrder)?b.syncOrder:null;
      if(orderA!==orderB) {
        if(orderA===null || orderB===null) return (orderA===null?1:-1)*(direction==="oldToNew"?-1:1);
        return direction==="oldToNew" ? orderB-orderA : orderA-orderB;
      }
    }

    const pageOrderDiff =
      direction === "oldToNew"
        ? (b.pageOrder ?? 0) - (a.pageOrder ?? 0)
        : (a.pageOrder ?? 0) - (b.pageOrder ?? 0);

    if (pageOrderDiff !== 0) return pageOrderDiff;

    // 關鍵：
    // 顯示 newToOld：pageIndex 由小到大
    // 計算 oldToNew：必須反過來，pageIndex 由大到小
    return direction === "oldToNew"
      ? (b.pageIndex ?? 0) - (a.pageIndex ?? 0)
      : (a.pageIndex ?? 0) - (b.pageIndex ?? 0);
  });
}

function getGameRecords(poolName = null, direction = "oldToNew") {
  const cache=getStatsCache().lists;
  const key=JSON.stringify([poolName,direction]);
  return cachedValue(cache,key,()=>{
    const list=poolName?records.filter(record=>record.source===poolName):records;
    return sortByGameOrder(list,direction);
  });
}

function getRecordsByPeriod(source, periodId) {
  const index=cachedValue(getStatsCache().periodRecords,source,()=>{
    const groups=new Map();
    for(const record of getGameRecords(source)) {
      const key=getPeriodKey(record);
      if(!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(record);
    }
    return groups;
  });
  return index.get(periodId)||[];
}

function getExternalAcquisitionCount(name, itemType = "character") {
  return externalAcquisitions
    .filter(entry => entry.itemType === itemType && entry.itemName === name)
    .reduce((sum, entry) => sum + Math.max(0, Math.trunc(Number(entry.quantity) || 0)), 0);
}

function sortRecordsByTime() {
  records = sortByGameOrder(records, "oldToNew");
}

function getUpClassification(record) {
  return cachedValue(getStatsCache().classifications,record,()=>computeUpClassification(record));
}

function computeUpClassification(record) {
  const limited = ["定向採購", "軍備提升"].includes(record.source);
  const selected = ["自選人形", "自選武器"].includes(record.source);
  if (record.rarity !== "橙色" || (!limited && !selected)) return {status: "not-applicable", confidence: "not-applicable"};
  const resolver = window.gf2PoolResolver;
  const result = resolver.resolveResult(poolMap, record, poolMap.server);
  const knownName = typeof record.name === "string" && record.name.trim() && !/^未知/.test(record.name);
  const permanent = (["定向採購", "自選人形"].includes(record.source)
    ? permanentTargetCharacters : permanentWeaponNames).includes(record.name);
  if (limited && result.period) {
    const featured = resolver.isFeatured(result.period, record);
    if (featured !== null) return {status: featured ? "up" : "off", confidence: result.confidence};
  }
  if (selected) {
    // The Table's featured item/defaultSelectionId is only the default choice.
    // Actual per-record selection is authoritative when the import supplies it.
    const chosen = record.syncSelectedItemId ?? record.selectedItemId ?? record.selected_item_id;
    if (chosen != null && record.itemId != null) {
      return {status: String(chosen) === String(record.itemId) ? "up" : "off", confidence: "record"};
    }
    if ((result.period || record.manual) && knownName && !permanent) return {status: "up", confidence: "inferred"};
    if (knownName && permanent && result.period?.selectionCandidates?.length) {
      const canSelect = result.period.selectionCandidates.some(item =>
        record.itemId ? String(item.id) === String(record.itemId) : item.name === record.name);
      if (!canSelect) return {status: "off", confidence: result.confidence};
    }
  }
  // Older summary-only imports without a pool ID still support the established
  // non-permanent UP rule. A permanent item could have been a limited UP.
  if (limited && record.manual && !record.poolId && knownName && !permanent) {
    return {status: "up", confidence: "inferred"};
  }
  return {status: "unknown", confidence: "unknown"};
}

function isOffRateRecord(record) {
  const status = getUpClassification(record).status;
  return status === "unknown" ? null : status === "off";
}

function upStatusLabel(event) {
  const status = event.upStatus;
  if (status === "unknown") return "未判定";
  if (status === "not-applicable") return "菁英";
  return status === "off" ? "歪" : "UP";
}

function upStatusTitle(event) {
  const label = upStatusLabel(event);
  return event.upConfidence === "mainland-id" ? label + "（陸服 ID 參照）" : label;
}

function upStatusClass(event) {
  return event.upStatus === "up" ? "is-up" : event.upStatus === "off" ? "is-off" : "is-neutral";
}

function resolvePoolPeriod(record) {
  return window.gf2PoolResolver.resolve(poolMap, record, poolMap.server);
}

function getPeriodKey(record) {
  return cachedValue(getStatsCache().periods,record,()=>window.gf2PoolResolver.key(poolMap,record,poolMap.server));
}

function createRecordId(record) {
  if (record.id) {
    return record.id;
  }

  return [
    record.source,
    record.poolId || "",
    record.itemId || "",
    record.time,
    record.name,
    record.drawIndex ?? 0
  ].join("_");
}

function rebuildRecordViews() {
  const originalIds = new Set(rawRecords.map(record => String(record.id || createRecordId(record))));
  const occurrence = new Map();
  records = rawRecords.map(original => {
    const record = {...original};
    const identity = String(original.id || createRecordId(original));
    let count = occurrence.get(identity) || 0;
    // A legacy import may already contain an ID with a suffix. Reserve all
    // original IDs so generated duplicate suffixes cannot collide with them.
    while (count && originalIds.has(`${identity}#${count}`)) count++;
    occurrence.set(identity, count + 1);
    record.id = count ? `${identity}#${count}` : identity;
    const timestamp = window.gf2PoolResolver.timestamp(original);
    if (timestamp !== null && record.rawTimestamp == null) record.rawTimestamp = timestamp;
    if(record.summaryOnly && Number.isInteger(Number(record.pullCount)) && Number(record.pullCount)>0) record.pullCount=Number(record.pullCount);
    refreshRecordMetadata(record);
    normalizeSpecialRecruitRecord(record);
    return record;
  });
  sortRecordsByTime();
}

const gfl2HelpPoolNames = {
  1: "常規採購",
  3: "定向採購",
  4: "軍備提升",
  5: "新手採購",
  6: "自選人形",
  7: "自選武器",
  8: "神秘箱",
  9: "新裝採購"
};

function formatImportedTimestamp(timestamp) {
  const date = new Date(Number(timestamp) * 1000);
  if (Number.isNaN(date.getTime())) return "";
  const pad = value => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function findGfl2HelpServers(payload) {
  const candidates = [];
  const visited = new Set();

  function walk(value, path = [], depth = 0) {
    if (!value || typeof value !== "object" || Array.isArray(value) || depth > 3 || visited.has(value)) return;
    visited.add(value);

    const poolEntries = Object.entries(value).filter(([key, list]) => {
      return /^\d+$/.test(key) && Array.isArray(list);
    });
    const recordCount = poolEntries.reduce((sum, [, list]) => sum + list.length, 0);

    if (poolEntries.length > 0 && recordCount > 0) {
      candidates.push({
        label: path.join(" / ") || "預設資料",
        serverKey: path.map(key => window.gf2PoolResolver.serverKey(key)).find(Boolean) || null,
        sourceServerKey: path.find(key => window.gf2PoolResolver.serverKey(key)) || path.at(-1) || null,
        pools: value,
        recordCount
      });
      return;
    }

    Object.entries(value).forEach(([key, child]) => walk(child, [...path, key], depth + 1));
  }

  walk(payload);
  return candidates;
}

function chooseImportSource(sources, title, description, selectedIndex = 0) {
  const dialog = document.getElementById("importSourceDialog");
  const select = document.getElementById("importSourceSelect");
  document.getElementById("importSourceTitle").textContent = title;
  document.getElementById("importSourceDescription").textContent = description;
  select.replaceChildren(...sources.map((source, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = `${source.label}（${source.recordCount} 筆）`;
    return option;
  }));
  select.value = String(selectedIndex);
  dialog.returnValue = "";
  return new Promise(resolve => {
    dialog.addEventListener("close", () => {
      resolve(dialog.returnValue === "import" ? sources[Number(select.value)] || null : null);
    }, {once:true});
    dialog.showModal();
    select.focus();
  });
}

function findAccountBackupSources(payload) {
  if (!Array.isArray(payload?.accounts)) return [];
  return payload.accounts.filter(account => account && Array.isArray(account.records)).map(account => ({
    label: [account.name, account.server, account.uid].filter(Boolean).join("｜") || "原有帳號",
    recordCount: account.records.length,
    account
  }));
}

function normalizeGfl2HelpImport(payload, selectedServer = null) {
  const servers = findGfl2HelpServers(payload);
  if (servers.length === 0) return null;
  if (servers.length > 1 && !selectedServer) return {requiresSelection:true, servers};
  const selected = selectedServer || servers[0];

  const duplicateCounter = new Map();
  const normalized = [];
  let unknownItems = 0, invalidRecords = 0;

  Object.entries(selected.pools).forEach(([poolTypeText, list]) => {
    if (!Array.isArray(list)) return;
    const poolType = Number(poolTypeText);
    const source = gfl2HelpPoolNames[poolType];
    if (!source) return;

    list.forEach((remote, pageIndex) => {
      const item = remote?.item_id ?? remote?.item;
      const timestamp = remote?.gacha_timestamp ?? remote?.timestamp ?? remote?.time;
      const poolId = remote?.pool_id;
      const validTime = window.gf2PoolResolver.timestamp({rawTimestamp:timestamp}) !== null ||
        (typeof timestamp === "string" && !/^\d+$/.test(timestamp) && Number.isFinite(Date.parse(timestamp)));
      if (!["string","number"].includes(typeof item) || String(item) === "" ||
          !["string","number"].includes(typeof poolId) || String(poolId) === "" || !validTime) {
        invalidRecords++;
        return;
      }
      const itemId = String(item);

      const info = itemMap[itemId];
      if (!info) unknownItems++;
      const baseKey = `${poolType}_${poolId}_${itemId}_${timestamp}`;
      const drawIndex = duplicateCounter.get(baseKey) || 0;
      duplicateCounter.set(baseKey, drawIndex + 1);

      let type = info?.type || "未知";
      if (poolType === 8) type = "神秘箱獎勵";
      if (poolType === 9) {
        if (info?.name?.startsWith("衣裝·")) type = "服裝";
        else if (info?.name?.startsWith("塗裝·")) type = "塗裝";
        else type = "服裝池獎勵";
      }

      normalized.push({
        id: `${poolType}_${poolId}_${itemId}_${timestamp}_${drawIndex}`,
        drawIndex,
        pageOrder: 0,
        pageIndex,
        itemId,
        poolId,
        poolType,
        itemNum: Number(remote.item_num ?? 1),
        rawTimestamp: timestamp,
        serverKey: window.gf2PoolResolver.serverKey(remote.serverKey ?? remote.server_key ?? remote.server) || selected.serverKey,
        importedServerKey: remote.serverKey ?? remote.server_key ?? remote.server ?? selected.sourceServerKey,
        ...(remote.selectedItemId != null || remote.selected_item_id != null
          ? {selectedItemId: remote.selectedItemId ?? remote.selected_item_id} : {}),
        time: /^\d+$/.test(String(timestamp)) ? formatImportedTimestamp(window.gf2PoolResolver.timestamp({rawTimestamp: timestamp}) ?? timestamp) : String(timestamp),
        source,
        type,
        name: info?.name || `未知道具(${itemId})`,
        // gfl2help 的 type 8／9 quality 與遊戲物件表不完全一致，統一由本機表判斷。
        rarity: info?.rarity || "未知",
        importedFrom: "gfl2help"
      });
    });
  });

  return { records: normalized, server: selected.label, serverKey: selected.serverKey, unknownItems, invalidRecords };
}

function normalizeSpecialRecruitRecord(record) {
  const poolId = String(record.poolId ?? "");
  if (record.source === "服裝池" || record.source === "外觀補給") {
    record.source = poolId === "99001" ? "神秘箱" : "新裝採購";
  }
  if (Number(record.poolType) === 8) record.source = "神秘箱";
  if (Number(record.poolType) === 9) record.source = "新裝採購";
  if (record.itemNum === undefined || record.itemNum === null) record.itemNum = 1;
  return record;
}

function refreshRecordMetadata(record) {
  const info = itemMap[String(record.itemId ?? "")];
  if (!info || record.manual === true) return record;

  record.name = info.name || record.name;
  record.rarity = info.rarity || record.rarity;
  if (Number(record.poolType) !== 8 && Number(record.poolType) !== 9) {
    record.type = info.type || record.type;
  }
  return record;
}

function getDateOnly(timeText) {
  return String(timeText || "").replaceAll("/", "-").match(/^\d{4}-\d{2}-\d{2}/)?.[0] || "日期未知";
}

function getEarliestApiRecordDate(source) {
  const apiRecords = records.filter(record => record.manual !== true && (!source||record.source===source));

  if (apiRecords.length === 0) {
    return null;
  }

  const sorted = [...apiRecords].sort((a, b) => {
    return new Date(a.time) - new Date(b.time);
  });

  return getDateOnly(sorted[0].time);
}

function checkManualRecord(record, index, earliestApiDate) {
  const requiredFields = ["time", "source", "type", "name", "rarity"];

  for (const field of requiredFields) {
    if (!record?.[field]) {
      return {
        valid: false,
        reason: "INVALID",
        message: `第 ${index + 1} 筆缺少欄位：${field}`
      };
    }
  }

  const manualTime = record && new Date(record.time).getTime();

  if (Number.isNaN(manualTime)) {
    return {
      valid: false,
      reason: "INVALID",
      message: `第 ${index + 1} 筆 time 格式錯誤：${record.time}`
    };
  }


  const validSources = [
    "定向採購",
    "軍備提升",
    "常規採購",
    "自選人形",
    "自選武器"
  ];
  const validTypes = ["人形", "角色", "武器"];
  const validRarities = ["橙色", "紫色", "藍色"];

  if (!validSources.includes(record.source)) {
    return {
      valid: false,
      reason: "INVALID",
      message: `第 ${index + 1} 筆 source 錯誤：${record.source}`
    };
  }

  if (!validTypes.includes(record.type)) {
    return {
      valid: false,
      reason: "INVALID",
      message: `第 ${index + 1} 筆 type 錯誤：${record.type}`
    };
  }

  if (!validRarities.includes(record.rarity)) {
    return {
      valid: false,
      reason: "INVALID",
      message: `第 ${index + 1} 筆 rarity 錯誤：${record.rarity}`
    };
  }

  const manualDate = getDateOnly(record.time);

  if (earliestApiDate && manualDate >= earliestApiDate) {
    return {
      valid: false,
      reason: "API_RANGE",
      message: `第 ${index + 1} 筆落在 API 同步資料範圍內：${record.time}`
    };
  }

  return {
    valid: true,
    manualTime
  };
}

function normalizeManualRecords(manualRecords) {
  const earliestBySource=new Map();

  const validRecords = [];
  const skippedApiRange = [];
  const skippedInvalid = [];

  manualRecords.forEach((record, index) => {
    const earliestApiDate=cachedValue(earliestBySource,record?.source,()=>getEarliestApiRecordDate(record?.source));
    const checkResult = checkManualRecord(record,index,earliestApiDate);

    if (!checkResult.valid) {
      if (checkResult.reason === "API_RANGE") {
        skippedApiRange.push({
          index: index + 1,
          record,
          message: checkResult.message
        });
      } else {
        skippedInvalid.push({
          index: index + 1,
          record,
          message: checkResult.message
        });
      }

      return;
    }

    const pullCount =
      record.pullCount === undefined || record.pullCount === null || record.pullCount === ""
        ? null
        : Number(record.pullCount);

    const isSummaryOnly = pullCount !== null;

    if (isSummaryOnly) {
      if (!Number.isInteger(pullCount) || pullCount <= 0) {
        skippedInvalid.push({
          index: index + 1,
          record,
          message: `第 ${index + 1} 筆 pullCount 必須是正整數`
        });
        return;
      }

      if (record.rarity !== "橙色") {
        skippedInvalid.push({
          index: index + 1,
          record,
          message: `第 ${index + 1} 筆使用 pullCount 時 rarity 必須為橙色`
        });
        return;
      }

    }

    validRecords.push({
      time: record.time,
      source: record.source,
      type: record.type,
      name: record.name,
      rarity: record.rarity,
      manual: true,
      summaryOnly: isSummaryOnly,
      pullCount: isSummaryOnly ? pullCount : undefined,
      id: [
        isSummaryOnly ? "manual_summary" : "manual",
        record.source,
        record.time,
        record.name,
        record.rarity,
        index
      ].join("_")
    });
  });

  return {
    validRecords,
    skippedApiRange,
    skippedInvalid
  };
}

function validateImportedRecords(values) {
  if(!Array.isArray(values) || values.some(record=>!record || typeof record!=="object" ||
      typeof record.time!=="string" || !Number.isFinite(Date.parse(record.time)) ||
      typeof record.source!=="string" || !record.source ||
      ["type","name","rarity"].some(key=>record[key]!=null&&typeof record[key]!=="string") ||
      (record.summaryOnly && (!Number.isInteger(Number(record.pullCount)) || Number(record.pullCount)<=0)))) {
    throw new Error("抽卡紀錄格式錯誤，原有資料已保留。");
  }
}

function refreshRecordPages() {
  renderLastSyncStatus();
  renderRecords();
  renderStats();
  renderSpecialRecords();
  renderTargetCharacterStats();
  renderAppearanceAnalysis();
  updateStatsDate();
  recruitmentPlanUI?.refresh();
  poolCatalogController?.refresh();
}

async function addRecords(newRecords, entries = externalAcquisitions) {
  validateImportedRecords(newRecords);
  const result=window.gf2PoolResolver.mergeRecords(rawRecords,newRecords,poolMap.serverKey||poolMap.server);
  const externalChanged=entries!==externalAcquisitions;
  if(!result.addedCount && !externalChanged) return result;
  const saved=await window.gf2API.saveRecords(result.records,accountContext,externalChanged?entries:undefined);
  if(saved?.accountId) accountContext=saved;
  rawRecords=result.records;
  externalAcquisitions=entries;
  rebuildRecordViews();
  currentRecordPage=1;
  refreshRecordPages();
  return result;
}

function renderLastSyncStatus() {
  const status = document.getElementById("syncStatus");
  const sync = accountInfo?.lastSync;
  const timestamp = Date.parse(sync?.at);
  if (Number.isFinite(timestamp)) {
    status.textContent = `上次同步 ${formatImportedTimestamp(timestamp / 1000)}${sync.partial ? "（部分卡池）" : ""}`;
  } else {
    status.textContent = rawRecords.length ? "已有招募紀錄｜無同步時間" : "尚未同步此帳號";
  }
  status.title = "";
}

function showToast(message, type = "success", duration = 3600) {
  const region = document.getElementById("toastRegion");
  region.replaceChildren();
  const toast = document.createElement("div");
  toast.className = `app-toast app-toast-${type}`;
  toast.innerHTML = `<span>${type === "success" ? "✓" : type === "error" ? "!" : "i"}</span><p>${escapeHtml(message)}</p>`;
  region.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add("visible"));
  setTimeout(() => {
    toast.classList.remove("visible");
    setTimeout(() => toast.remove(), 220);
  }, duration);
}

function setSyncProgress(step, total, title, detail) {
  clearSyncProgressHideTimer();
  const panel = document.getElementById("syncProgress");
  panel.classList.remove("hidden", "sync-progress-error", "sync-progress-complete", "sync-progress-pending");
  document.getElementById("syncProgressBar").style.width = `${Math.round(step / total * 100)}%`;
  document.getElementById("syncProgressTitle").textContent = title;
  document.getElementById("syncProgressDetail").textContent = detail;
  document.getElementById("syncProgressDetail").title = "";
}

let syncProgressHideTimer = null;

function clearSyncProgressHideTimer() {
  if (syncProgressHideTimer !== null) clearTimeout(syncProgressHideTimer);
  syncProgressHideTimer = null;
}

function scheduleSyncProgressHide() {
  clearSyncProgressHideTimer();
  syncProgressHideTimer = setTimeout(() => {
    syncProgressHideTimer = null;
    const panel = document.getElementById("syncProgress");
    if (panel.classList.contains("sync-progress-complete")) panel.classList.add("hidden");
  }, 2500);
}

const syncPoolNames={1:"常規採購",2:"其他卡池",3:"定向採購",4:"軍備提升",5:"新手採購",6:"自選人形",7:"自選武器",8:"神秘箱",9:"新裝採購"};

function hideSyncIdentityActions() {
  document.getElementById("continueSyncVerificationBtn").classList.add("hidden");
  document.getElementById("confirmSyncIdentityBtn").classList.add("hidden");
}

async function syncAllPoolsReal(mode,confirmedIdentity=false) {
  const cancel=document.getElementById("cancelSyncBtn");
  cancel.classList.remove("hidden");
  cancel.disabled=false;
  const unsubscribe=window.gf2API.onSyncProgress(progress=>{
    const active=progress.activePools;
    const verifying=progress.verification?.status==="probing";
    const details=active.map(pool=>`${syncPoolNames[pool.poolType]||"招募"} ${pool.pages} 頁／${pool.count.toLocaleString()} 筆`);
    setSyncProgress(progress.completed+progress.failed,progress.total+1,
      verifying?"核對授權與歷史紀錄":active.length?`正在同步 ${active.length} 個卡池`:"整理同步結果",
      details.join("｜")||(verifying?"正在驗證帳號…":"正在保存資料…"));
    document.getElementById("syncProgressDetail").title=active.map(pool=>
      `${syncPoolNames[pool.poolType]}：${pool.mode==="verify"?"帳號驗證":pool.mode==="quick"?"快速同步":"完整讀取"}，${pool.pages} 頁，${(pool.elapsedMs/1000).toFixed(1)} 秒`).join("\n");
  });
  try {
    return await window.gf2API.syncAccount({mode,expected:accountContext,confirmedIdentity});
  } finally {
    unsubscribe();
    cancel.classList.add("hidden");
  }
}

function getRarityClass(rarity) {
  if (rarity === "橙色") return "rarity-elite";
  if (rarity === "紫色") return "rarity-standard";
  return "";
}

function formatRate(count, total) {
  return total > 0 ? `${(count / total * 100).toFixed(2)}%` : "-";
}

function makeAppearanceKpi(label, value, detail) {
  return `<article class="appearance-kpi"><span>${label}</span><strong>${value}</strong><small>${detail}</small></article>`;
}

function renderAppearanceAnalysis() {
  const outfitRecords = getGameRecords("新裝採購", "oldToNew").filter(record => !record.summaryOnly);
  const mysteryRecords = getGameRecords("神秘箱", "oldToNew").filter(record => !record.summaryOnly);
  const inferOutfitDefinition = poolRecords => {
    const itemMatchedDefinition = poolRecords
      .map(record => outfitPoolMap.itemMatchers?.[String(record.itemId)])
      .find(Boolean);
    if (itemMatchedDefinition) return itemMatchedDefinition;
    const featured = poolRecords.find(record => {
      return record.rarity === "橙色" && String(record.name || "").startsWith("衣裝·");
    });
    return featured ? {
      name: featured.name.replace(/^衣裝·/, ""),
      featuredOutfit: featured.name
    } : {};
  };
  const isLimitedOutfitReward = (record, definition = {}) => {
    const featuredName = definition.featuredOutfit;
    return featuredName
      ? record.name === featuredName
      : record.rarity === "橙色" && String(record.name || "").startsWith("衣裝·");
  };
  const isRareOutfitReward = (record, definition = {}) => {
    if (isLimitedOutfitReward(record, definition)) return false;
    const name = String(record.name || "");
    return name.startsWith("衣裝·") ||
      name.startsWith("塗裝·") ||
      name.startsWith("精雕奇憶·") ||
      name === "位鍵演化禮盒" ||
      name === "火控演化禮盒" ||
      (definition.rareItems || []).includes(name);
  };
  const groups = new Map();
  outfitRecords.forEach(record => {
    const key = getPeriodKey(record);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  });

  const poolCards = [...groups.values()].map(poolRecords => {
    const poolId = String(poolRecords[0].poolId ?? "unknown");
    const definition = outfitPoolMap.pools?.[poolId] || inferOutfitDefinition(poolRecords);
    const poolLimited = poolRecords.filter(record => isLimitedOutfitReward(record, definition));
    const poolRare = poolRecords.filter(record => isRareOutfitReward(record, definition));
    const featuredName = definition.featuredOutfit || "";
    const dateStart = poolRecords[0]?.time?.split(" ")[0] || "-";
    const dateEnd = poolRecords.at(-1)?.time?.split(" ")[0] || "-";
    const outfitDraws = poolRecords
      .map((record, index) => ({ record, drawNumber: index + 1 }))
      .filter(({ record }) => String(record.name).startsWith("衣裝·"));
    const outfitDrawList = outfitDraws.map(({ record, drawNumber }) => {
      const category = featuredName && record.name === featuredName ? "限定衣裝" : "稀有衣裝";
      const categoryClass = category === "限定衣裝" ? "featured" : "outfit";
      return `<li><span class="reward-badge ${categoryClass}">${category}</span><span>${escapeHtml(record.name)}</span><strong>第 ${drawNumber} 抽</strong></li>`;
    }).join("") || `<li class="empty-result">尚未獲取限定衣裝或稀有衣裝</li>`;

    const categorizedRare = poolRare.filter(record => !String(record.name).startsWith("衣裝·"));
    const categories = [
      ["衣裝部件", record => !String(record.name).startsWith("塗裝·") && !String(record.name).startsWith("精雕奇憶·") && !["位鍵演化禮盒", "火控演化禮盒"].includes(record.name)],
      ["武器塗裝與部件", record => String(record.name).startsWith("塗裝·")],
      ["精雕奇憶造物", record => String(record.name).startsWith("精雕奇憶·")],
      ["位鍵演化禮盒", record => record.name === "位鍵演化禮盒"],
      ["火控演化禮盒", record => record.name === "火控演化禮盒"]
    ];
    const categoryHtml = categories.map(([label, predicate]) => {
      const categoryRecords = categorizedRare.filter(predicate);
      const nameCounts = new Map();
      categoryRecords.forEach(record => nameCounts.set(record.name, (nameCounts.get(record.name) || 0) + 1));
      const detail = [...nameCounts.entries()].map(([name, count]) => `${escapeHtml(name)}${count > 1 ? ` ×${count}` : ""}`).join("、");
      return `<div class="reward-category"><div><span>${label}</span><small>${detail || "尚未獲取"}</small></div><strong>${categoryRecords.length}</strong></div>`;
    }).join("");
    const poolArt = definition.image
      ? `<img class="outfit-hero-art" src="${escapeHtml(definition.image)}" alt="${escapeHtml(definition.name || "新裝採購")}" loading="lazy">`
      : "";

    return `<article class="outfit-pool-card">
      <header class="outfit-hero"><div class="outfit-hero-copy"><span class="outfit-code">新裝採購${definition.provisional ? " · 卡池期別待確認" : ""}</span><h3>${escapeHtml(definition.name || "未識別的新裝採購")}</h3><small>${escapeHtml(dateStart)} ～ ${escapeHtml(dateEnd)}</small><div class="outfit-total"><strong>${poolRecords.length}</strong><span>總抽數</span></div><div class="outfit-core-stats"><div><span>限定</span><strong>${poolLimited.length}</strong><small>${formatRate(poolLimited.length, poolRecords.length)}／官方 1.18%</small></div><div><span>稀有</span><strong>${poolRare.length}</strong><small>${formatRate(poolRare.length, poolRecords.length)}／官方 16.02%</small></div></div></div>${poolArt}</header>
      <div class="outfit-result-grid">
        <section class="visual-reward-list"><div><span>衣裝獲取</span>${featuredName ? `<small>本期：${escapeHtml(featuredName.replace(/^衣裝·/, ""))}</small>` : ""}</div><ul>${outfitDrawList}</ul></section>
        <section class="rare-reward-summary"><h4>稀有獎品分類</h4><div class="reward-category-grid">${categoryHtml}</div></section>
      </div>
    </article>`;
  }).reverse().join("");

  document.getElementById("outfitPoolStats").innerHTML = poolCards || `<div class="appearance-empty"><strong>尚無新裝採購紀錄</strong><p>更新資料或匯入備份後，即可查看衣裝獲取情況。</p><div class="empty-state-actions"><button class="primary-btn" data-empty-action="sync">更新資料</button><button class="secondary-btn" data-empty-action="import">匯入備份</button></div></div>`;

  const isCatalogCharacterOrWeapon = record => {
    const catalogType = itemMap[String(record.itemId)]?.type || record.originalType || record.type || "";
    return catalogType === "人形" || catalogType === "角色" || String(catalogType).includes("武器");
  };
  const mysteryLimited = mysteryRecords.filter(record => record.rarity === "橙色" && isCatalogCharacterOrWeapon(record));
  const mysteryRare = mysteryRecords.filter(record => record.rarity === "紫色" && isCatalogCharacterOrWeapon(record));
  const limitedFragments = mysteryLimited.length * 90;
  const rareFragments = mysteryRare.length * 18;
  const totalFragments = limitedFragments + rareFragments;
  const convertedPulls = Math.floor(totalFragments / 30);
  const remainingFragments = totalFragments % 30;
  const mysteryRateDetail = (count, officialRate) => `<span>實際機率 ${formatRate(count, mysteryRecords.length)}</span><span>官方 ${officialRate}</span>`;
  document.getElementById("mysterySummary").innerHTML = !mysteryRecords.length ? `<div class="appearance-empty mystery-empty"><strong>尚無神秘箱紀錄</strong><p>更新資料或匯入備份後，即可查看獎品與碎片換算。</p><div class="empty-state-actions"><button class="primary-btn" data-empty-action="sync">更新資料</button><button class="secondary-btn" data-empty-action="import">匯入備份</button></div></div>` : [
    makeAppearanceKpi("神秘箱總抽數", `${mysteryRecords.length} 抽`, "每筆紀錄視為一次收取"),
    makeAppearanceKpi("限定獎品", `${mysteryLimited.length} 次`, mysteryRateDetail(mysteryLimited.length, "0.28%")),
    makeAppearanceKpi("稀有獎品", `${mysteryRare.length} 次`, mysteryRateDetail(mysteryRare.length, "3.92%")),
    `<article class="mystery-pull-hero"><span>碎片可換算</span><strong>${convertedPulls}<small>抽</small></strong><p><span>${totalFragments} 碎片</span><span>兌換後剩餘 ${remainingFragments} 碎片</span></p></article>`
  ].join("");
  const renderMysteryGroup = (kind, title, groupRecords, officialRate) => {
    const counts = new Map();
    groupRecords.forEach(record => counts.set(record.name, (counts.get(record.name) || 0) + 1));
    const rows = [...counts.entries()].sort((a, b) => b[1] - a[1])
      .map(([name, count]) => `<li><span>${escapeHtml(name)}</span><strong>×${count}</strong></li>`).join("");
    const sticker = kind === "limited" && (!counts.size || (counts.size === 1 && counts.has("佩里緹亞")))
      ? '<div class="mystery-featured-art"><img src="../assets/special-recruit/peritya-official-sticker.png" alt="佩里緹亞官方 Q 版貼圖" width="340" height="320" loading="lazy"></div>'
      : "";
    return `<section class="mystery-rewards is-${kind}"><header><div><span>${title}</span><small>官方機率 <b>${officialRate}</b></small></div><strong>${groupRecords.length} 次</strong></header><ul>${rows || '<li class="empty-result">尚無紀錄</li>'}</ul>${sticker}</section>`;
  };
  document.getElementById("mysteryBreakdown").innerHTML = [
    renderMysteryGroup("limited", "限定獎品", mysteryLimited, "0.28%"),
    renderMysteryGroup("rare", "稀有獎品", mysteryRare, "3.92%"),
    `<section class="fragment-conversion"><header><div><span>換算明細</span><small>每 30 碎片折算 1 抽</small></div><strong>${totalFragments} 碎片</strong></header><div class="fragment-equation"><div><span>限定人形</span><strong>${mysteryLimited.length} × 90</strong><small>${limitedFragments} 碎片</small></div><div><span>稀有武器</span><strong>${mysteryRare.length} × 18</strong><small>${rareFragments} 碎片</small></div></div></section>`
  ].join("");
  renderRecruitmentAnalysis();
}

function isValidRecordPageSize(size) {
  return Number.isInteger(size) && size >= 1 && size <= 200;
}

function getSavedRecordPageSize() {
  try {
    const saved = Number(localStorage.getItem(RECORD_PAGE_SIZE_PREF_KEY));
    if (isValidRecordPageSize(saved)) return saved;
  } catch (_) {}
  return 6;
}

function syncRecordPageSizeControl() {
  const select = document.getElementById("recordPageSizeSelect");
  const customForm = document.getElementById("recordCustomPageSizeForm");
  const customInput = document.getElementById("recordCustomPageSizeInput");
  const custom = !RECORD_PAGE_SIZE_OPTIONS.includes(recordsPerPage);
  select.value = custom ? "custom" : String(recordsPerPage);
  customInput.value = String(recordsPerPage);
  customForm.classList.toggle("hidden", !custom);
}

function setRecordPageSize(value) {
  const size = Number(value);
  if (!isValidRecordPageSize(size)) return;
  // Keep the first previously visible record within the newly sized page.
  const firstVisibleIndex = (currentRecordPage - 1) * recordsPerPage;
  recordsPerPage = size;
  currentRecordPage = Math.floor(firstVisibleIndex / recordsPerPage) + 1;
  try { localStorage.setItem(RECORD_PAGE_SIZE_PREF_KEY, String(size)); } catch (_) {}
  syncRecordPageSizeControl();
  renderRecords();
}

function initRecordPageSizeControls() {
  const select = document.getElementById("recordPageSizeSelect");
  const customForm = document.getElementById("recordCustomPageSizeForm");
  const customInput = document.getElementById("recordCustomPageSizeInput");
  syncRecordPageSizeControl();
  select.addEventListener("change", event => {
    if (event.target.value === "custom") {
      customInput.value = String(recordsPerPage);
      customForm.classList.remove("hidden");
      customInput.focus();
    } else {
      setRecordPageSize(event.target.value);
    }
  });
  customForm.addEventListener("submit", event => {
    event.preventDefault();
    setRecordPageSize(customInput.value);
  });
}

function renderPagination(totalPages) {

  const container = document.getElementById("recordPageNumbers");

  container.innerHTML = "";

  const start = Math.floor((currentRecordPage - 1) / 10) * 10 + 1;

  const end = Math.min(start + 9, totalPages);

  for (let i = start; i <= end; i++) {

    const btn = document.createElement("button");

    btn.className = "page-number";

    if (i === currentRecordPage) {

      btn.classList.add("active");
    }

    btn.textContent = i;

    btn.onclick = () => {

      currentRecordPage = i;

      renderRecords();

    };

    container.appendChild(btn);

  }

}

function getFilteredRecordList() {
  let filteredRecords = getGameRecords(null,"newToOld").filter(record=>!record.summaryOnly);

  if (currentPoolFilter !== "全部") {
    filteredRecords = filteredRecords.filter(record => {
      return record.source === currentPoolFilter;
    });
  }

  if (currentRarityFilter !== "全部") {
    filteredRecords = filteredRecords.filter(record => record.rarity === currentRarityFilter);
  }

  const keyword = currentRecordSearch.trim().toLocaleLowerCase("zh-Hant");
  if (keyword) {
    filteredRecords = filteredRecords.filter(record =>
      [record.name, record.source, record.type, getRecordPoolName(record)]
        .some(value => String(value ?? "").toLocaleLowerCase("zh-Hant").includes(keyword))
    );
  }

  return filteredRecords;
}

function getRecordPoolName(record) {
  const poolId = String(record?.poolId ?? "");
  if (!poolId) return record?.source ? `${record.source}（未識別期別）` : "未識別卡池";
  const resolution = window.gf2PoolResolver.resolveResult(poolMap, record, poolMap.server);
  const generalDefinition = resolution.period;
  const displayName = window.gf2PoolResolver.poolDisplayName(generalDefinition);
  if (resolution.confidence === "candidate") return displayName + "（卡池期別待確認）";
  if (resolution.confidence === "external-schedule") return displayName + "（參考時程）";
  if (displayName) return displayName;
  const outfitDefinition = record.source === "新裝採購" ? outfitPoolMap.pools?.[poolId] : null;
  if (outfitDefinition?.name) return outfitDefinition.name;
  return record?.source ? `${record.source}（未識別期別）` : "未識別卡池";
}

function formatPoolOpening(definition) {
  if (!definition?.startDate && !definition?.endDate) return "日期未知";
  return `${definition.startDate || "日期未知"} ～ ${definition.endDate || "日期未知"}`;
}

function formatCandidateWindow(definition) {
  const window = definition?.matchWindow;
  return window ? `參考日期 ${window.start || "未知"} ～ ${window.end || "未知"}` : "";
}

function renderRecords() {
  const table = document.getElementById("recordTable");
  table.innerHTML = "";

  const filteredRecords = getFilteredRecordList();

  const displayRecords = filteredRecords;

  const totalPages = Math.max(
    1,
    Math.ceil(displayRecords.length / recordsPerPage)
  );

  if (currentRecordPage > totalPages) {
    currentRecordPage = totalPages;
  }

  const startIndex = (currentRecordPage - 1) * recordsPerPage;
  const pageRecords = displayRecords.slice(
    startIndex,
    startIndex + recordsPerPage
  );

  document.getElementById("recordFilterSummary").textContent = `${displayRecords.length.toLocaleString()} 筆`;
  const emptyState = document.getElementById("recordEmptyState");
  const tableWrap = document.getElementById("recordTableWrap");
  const pagination = document.querySelector("#recordsPage .pagination");
  emptyState.classList.toggle("hidden", displayRecords.length > 0);
  const hasDetailedRecords = records.some(record => !record.summaryOnly);
  document.getElementById("recordEmptyTitle").textContent = hasDetailedRecords ? "找不到符合條件的紀錄" : "尚無逐筆抽卡紀錄";
  document.getElementById("recordEmptyText").textContent = hasDetailedRecords ? "可以調整搜尋內容或清除篩選條件。" : "更新資料或匯入備份後，即可查看抽卡紀錄。";
  document.getElementById("emptyClearFiltersBtn").classList.toggle("hidden", !hasDetailedRecords);
  document.getElementById("recordEmptySyncBtn").classList.toggle("hidden", hasDetailedRecords);
  document.getElementById("recordEmptyImportBtn").classList.toggle("hidden", hasDetailedRecords);
  tableWrap.classList.toggle("hidden", displayRecords.length === 0);
  pagination.classList.toggle("hidden", displayRecords.length === 0);

  pageRecords.forEach(record => {
    const tr = document.createElement("tr");
    if (pendingRecordFocusId && createRecordId(record) === pendingRecordFocusId) tr.classList.add("record-focus-row");
    const nameClass = getRarityClass(record.rarity);

    tr.innerHTML = `
      <td>${escapeHtml(record.time)}</td>
      <td>${escapeHtml(record.source)}</td>
      <td>${escapeHtml(record.type)}</td>
      <td class="${nameClass}" title="${escapeHtml(record.name)}">${escapeHtml(record.name)}</td>
      <td>${escapeHtml(record.itemNum ?? 1)}</td>
      <td title="${escapeHtml(getRecordPoolName(record))}">${escapeHtml(getRecordPoolName(record))}</td>
    `;

    table.appendChild(tr);
  });

  if (pendingRecordFocusId) {
    requestAnimationFrame(() => document.querySelector(".record-focus-row")?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }

  renderPagination(totalPages);

  document.getElementById("recordFirstBtn").disabled =
    currentRecordPage === 1;

  document.getElementById("recordPrevBtn").disabled =
    currentRecordPage === 1;

  document.getElementById("recordNextBtn").disabled =
    currentRecordPage === totalPages;

  document.getElementById("recordLastBtn").disabled =
    currentRecordPage === totalPages;
}

function getPoolStats(poolName) {
  const poolRecords = getGameRecords(poolName, "oldToNew");


  let total = 0;
  let elite = 0;
  poolRecords.forEach(record => {
    total += getRecordPullCount(record);
    if (record.rarity === "橙色") elite++;
  });

  return {
    total,
    elite,
    pity: getOrangeHistory(poolName).currentPity
  };
}

function getEliteRateText(poolStats) {
  if (poolStats.total === 0) {
    return "0（—）";
  }

  const rate = ((poolStats.elite / poolStats.total) * 100).toFixed(1);
  return `${poolStats.elite} (${rate}%)`;
}

function getRecordPullCount(record) {
  if (record.summaryOnly && Number.isInteger(Number(record.pullCount)) && Number(record.pullCount)>0) {
    return Number(record.pullCount);
  }

  return 1;
}

function createCharacterStat(name) {
  return {
    name,
    poolIds: new Set(),
    acquisitionPulls: 0,
    upCount: 0,
    completedUpCount: 0,
    unknownCostCount: 0,
    provisionalCount: 0,
    offRateCount: 0,
    offRateDetails: [],
    upPullDetails: [],
    firstTime: null,
    lastTime: null
  };
}

function updateCharacterStatDate(stat, time) {
  if (!time) return;

  if (!stat.firstTime || new Date(time) < new Date(stat.firstTime)) {
    stat.firstTime = time;
  }

  if (!stat.lastTime || new Date(time) > new Date(stat.lastTime)) {
    stat.lastTime = time;
  }
}

function getPityGroups(source) {
  const groups = new Map();
  for (const record of getGameRecords(source, "oldToNew")) {
    const key = source.startsWith("自選")
      ? getPeriodKey(record) : window.gf2PoolResolver.recordServer(poolMap, record, poolMap.server);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  return [...groups.values()];
}

function hasPreviousPeriodPulls(periodKeys, currentPeriodKey) {
  // Unresolved keys can represent missing IDs or incomplete dates rather than
  // distinct banner periods, so they cannot establish cross-period costs.
  return currentPeriodKey.startsWith('["period",') &&
    [...periodKeys].some(key => key !== currentPeriodKey && key.startsWith('["period",'));
}

function getUpJourneys(source) {
  return cachedValue(getStatsCache().journeys,source,()=>computeUpJourneys(source));
}

function computeUpJourneys(source) {
  const journeys = [];
  const probabilityCap = source === "定向採購" ? 80 : source === "軍備提升" ? 70 : 0;
  const permanent = source === "定向採購" ? permanentTargetCharacters : permanentWeaponNames;
  for (const group of getPityGroups(source)) {
    let pulls = 0;
    let sinceElite = 0;
    let offRates = [];
    let uncertain = false;
    let provisional = false;
    let hasVerifiedStart=false;
    let probabilityStart = false;
    const periodKeys = new Set();

    for (const record of group) {
      const detailedRecord = !record.manual && !record.summaryOnly;
      if (!detailedRecord) probabilityStart = false;
      const weight = getRecordPullCount(record);
      pulls += weight;
      sinceElite += weight;
      const periodId = getPeriodKey(record);
      periodKeys.add(periodId);
      if (record.rarity !== "橙色") continue;

      const interval = sinceElite;
      sinceElite = 0;
      const classification = getUpClassification(record);
      if (classification.status === "unknown") {
        // This elite may have reset UP pity. The next confirmed UP restores a
        // known starting point, but its preceding cost cannot be determined.
        uncertain = true;
        probabilityStart = false;
        continue;
      }
      if (classification.status === "not-applicable") continue;
      const knownLimitedElite = probabilityCap > 0 && detailedRecord &&
        ["table", "regional-table"].includes(classification.confidence);
      provisional ||= ["candidate", "inferred", "external-schedule", "mainland-id"].includes(classification.confidence);
      if (classification.status === "off") {
        probabilityStart &&= knownLimitedElite && interval <= probabilityCap;
        offRates.push({name: record.name, count: interval, time: record.time, eventId: createRecordId(record)});
        continue;
      }

      journeys.push({
        initialCostUnverified:!hasVerifiedStart && !(record.summaryOnly && pulls===weight),
        probabilityEligible: probabilityStart && knownLimitedElite && !provisional && !uncertain &&
          offRates.length <= 1 && interval <= probabilityCap && !permanent.includes(record.name),
        name: record.name,
        count: uncertain ? null : pulls,
        offRates: uncertain ? [] : offRates,
        offRateCount: uncertain ? null : offRates.length,
        time: record.time,
        source,
        poolId: record.poolId ? String(record.poolId) : "manual",
        periodId,
        crossPeriod: hasPreviousPeriodPulls(periodKeys, periodId),
        eventId: createRecordId(record),
        rawTimestamp:window.gf2PoolResolver.timestamp(record),
        pageOrder:record.pageOrder,pageIndex:record.pageIndex,syncOrder:record.syncOrder,serverKey:record.serverKey,
        provisional,
        upConfidence: classification.confidence
      });
      hasVerifiedStart=true;
      probabilityStart = knownLimitedElite;
      pulls = 0;
      offRates = [];
      uncertain = false;
      provisional = false;
      periodKeys.clear();
    }
  }
  return sortByGameOrder(journeys,"oldToNew");
}

function getAcquisitionStats(source) {
  return cachedValue(getStatsCache().acquisitions,source,()=>computeAcquisitionStats(source));
}

function computeAcquisitionStats(source) {
  const stats = new Map();
  for (const journey of getUpJourneys(source)) {
    if (!stats.has(journey.name)) stats.set(journey.name, createCharacterStat(journey.name));
    const stat = stats.get(journey.name);
    stat.upCount++;
    stat.upPullDetails.push(journey);
    stat.poolIds.add(journey.periodId);
    if (journey.count === null) {
      stat.unknownCostCount++;
    } else {
      stat.completedUpCount++;
      stat.acquisitionPulls += journey.count;
      stat.offRateCount += journey.offRateCount;
      stat.offRateDetails.push(...journey.offRates);
    }
    if (journey.provisional) stat.provisionalCount++;
    updateCharacterStatDate(stat, journey.offRates[0]?.time || journey.time);
    updateCharacterStatDate(stat, journey.time);
  }
  return [...stats.values()].sort((a, b) => new Date(b.lastTime || 0) - new Date(a.lastTime || 0));
}

function getLimitedPoolStats(source) {
  return getAcquisitionStats(source);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function formatCharacterCopies(upCount) {
  if (upCount === 0) return "未獲取";
  if (upCount === 1) return "本體（0 椎）";
  return `本體 + ${upCount - 1} 椎`;
}

function formatWeaponTuning(upCount) {
  if (upCount === 0) return "未獲取";

  const level = Math.min(upCount, 6);
  const overflow = Math.max(upCount - 6, 0);

  return overflow > 0
    ? `調校 ${level} 等（溢出 ${overflow} 把）`
    : `調校 ${level} 等`;
}

function getSelectedPoolStats(source) {
  return getAcquisitionStats(source);
}

function renderCharacterStatCards(containerId, characterStats, emptyText, itemKind = "character") {
  const container = document.getElementById(containerId);
  if (!container) return;

  if (characterStats.length === 0) {
    container.innerHTML = `<p class="character-stats-empty">${escapeHtml(emptyText)}</p>`;
    return;
  }

  container.innerHTML = characterStats.map(stat => {
    const periodCount = stat.poolIds.size || 1;
    const dateText = stat.firstTime && stat.lastTime
      ? `${getDateOnly(stat.firstTime)}～${getDateOnly(stat.lastTime)}`
      : "日期未知";
    const totalSpent = stat.acquisitionPulls;
    const progressionLabel = itemKind === "weapon" ? "武器／調校" : "人形／椎體";
    const progressionText = itemKind === "weapon"
      ? formatWeaponTuning(stat.upCount)
      : formatCharacterCopies(stat.upCount);
    const artPath = itemKind === "character"
      ? characterArtMap.roles?.[stat.name]?.illustration
      : weaponArtMap.weapons?.[stat.name];
    const artClass = itemKind === "weapon" ? "weapon-card-art" : "character-card-art";
    const cardArtClass = itemKind === "weapon" ? "has-weapon-art" : "has-character-art";
    const artHtml = artPath
      ? `<img class="${artClass}" src="${escapeHtml(artPath)}" alt="" loading="lazy">`
      : "";
    const offRateHtml = stat.offRateDetails.length > 0
      ? stat.offRateDetails.map(item => `
          <li>
            <span>${escapeHtml(item.name)}</span>
            <strong>${item.count} 抽</strong>
          </li>
        `).join("")
      : `<li class="off-rate-empty">沒有歪角</li>`;
    const efficiency = getStatEfficiency(stat);

    return `
      <article class="character-stat-card ${artPath ? cardArtClass : ""}">
        ${artHtml}
        <div class="character-card-content">
          <h3>${escapeHtml(stat.name)}</h3>
          <p class="character-stat-meta">${periodCount} 期卡池｜${dateText}</p>
          <div class="stat-row">
            <span class="stat-label">總抽數</span>
            <span class="stat-value character-stat-highlight">${totalSpent} 抽</span>
          </div>
          <div class="stat-row">
            <span class="stat-label">${progressionLabel}</span>
            <span class="stat-value">${progressionText}</span>
          </div>
          <div class="stat-row">
            <span class="stat-label">抽歪次數</span>
            <span class="stat-value">${stat.offRateCount} 次</span>
          </div>
          ${renderCardEfficiency(
            efficiency,
            itemKind === "weapon" ? "單武器抽卡統計" : "單角色抽卡統計"
          )}
          <div class="off-rate-breakdown">
            <div class="off-rate-breakdown-title">抽歪紀錄</div>
            <ul>${offRateHtml}</ul>
          </div>
        </div>
      </article>
    `;
  }).join("");
}

function renderTargetCharacterStats() {
  renderCharacterStatCards(
    "targetCharacterStats",
    getLimitedPoolStats("定向採購"),
    "尚無已完成的定向採購 UP 紀錄；目前墊抽會在獲取下一位 UP 後計入。"
  );
  renderCharacterStatCards(
    "weaponTargetStats",
    getLimitedPoolStats("軍備提升"),
    "尚無已完成的軍備提升 UP 紀錄；目前墊抽會在獲取下一把 UP 武器後計入。",
    "weapon"
  );
  renderCharacterStatCards(
    "selectCharacterStats",
    getSelectedPoolStats("自選人形"),
    "尚未獲取自選人形橙色；目前抽數會先保留為墊抽。"
  );
  renderCharacterStatCards(
    "selectWeaponCharacterStats",
    getSelectedPoolStats("自選武器"),
    "尚未獲取自選武器橙色；目前抽數會先保留為墊抽。",
    "weapon"
  );

  renderCombinedLoadoutStats();
}

function mergeProgressStats(...statGroups) {
  const merged = new Map();

  statGroups.flat().forEach(stat => {
    if (!merged.has(stat.name)) merged.set(stat.name, createCharacterStat(stat.name));
    const target = merged.get(stat.name);

    stat.poolIds.forEach(poolId => target.poolIds.add(poolId));
    target.acquisitionPulls += stat.acquisitionPulls;
    target.upCount += stat.upCount;
    target.completedUpCount += stat.completedUpCount;
    target.unknownCostCount += stat.unknownCostCount;
    target.provisionalCount += stat.provisionalCount;
    target.offRateCount += stat.offRateCount;
    target.offRateDetails.push(...stat.offRateDetails);
    target.upPullDetails.push(...stat.upPullDetails);
    updateCharacterStatDate(target, stat.firstTime);
    updateCharacterStatDate(target, stat.lastTime);
  });

  return [...merged.values()];
}

function getCombinedLoadoutStats() {
  const characterStats = mergeProgressStats(
    getLimitedPoolStats("定向採購"),
    getSelectedPoolStats("自選人形")
  );
  const weaponStats = mergeProgressStats(
    getLimitedPoolStats("軍備提升"),
    getSelectedPoolStats("自選武器")
  );
  const weaponByName = new Map(weaponStats.map(stat => [stat.name, stat]));

  return characterStats.map(character => {
    const signatureName = signatureMap[character.name];
    if (!signatureName) return null;

    const signature = weaponByName.get(signatureName) || null;
    const characterPulls=sortByGameOrder(character.upPullDetails);
    const signaturePulls=sortByGameOrder(signature?.upPullDetails||[]);
    const completed = characterPulls.length >= 7 && signaturePulls.length >= 1;
    const sixPlusSixCompleted = characterPulls.length >= 7 && signaturePulls.length >= 6;
    const sixPlusOneDetails = [...characterPulls.slice(0, 7), ...signaturePulls.slice(0, 1)];
    const sixPlusSixDetails = [...characterPulls.slice(0, 7), ...signaturePulls.slice(0, 6)];
    const sixPlusOnePulls = completed && sixPlusOneDetails.every(detail => Number.isFinite(detail.count))
      ? sixPlusOneDetails.reduce((sum, detail) => sum + detail.count, 0) : null;
    const sixPlusSixPulls = sixPlusSixCompleted && sixPlusSixDetails.every(detail => Number.isFinite(detail.count))
      ? sixPlusSixDetails.reduce((sum, detail) => sum + detail.count, 0) : null;

    return {
      character,
      signature,
      signatureName,
      completed,
      sixPlusOnePulls,
      sixPlusSixCompleted,
      sixPlusSixPulls,
      currentTotalPulls: character.acquisitionPulls + (signature?.acquisitionPulls || 0)
    };
  }).filter(Boolean)
    .sort((a, b) => new Date(b.character.lastTime || 0) - new Date(a.character.lastTime || 0));
}

function renderCombinedLoadoutStats() {
  const container = document.getElementById("combinedLoadoutStats");
  if (!container) return;

  const combinedStats = getCombinedLoadoutStats();
  if (combinedStats.length === 0) {
    container.innerHTML = `<p class="character-stats-empty">尚無可配對的人形與專武紀錄。</p>`;
    return;
  }

  container.innerHTML = combinedStats.map(item => {
    const character = item.character;
    const currentConeLevel = Math.max(character.upCount - 1, 0);
    const currentTuningLevel = Math.min(item.signature?.upCount || 0, 6);
    const currentProgressLabel = `${currentConeLevel}＋${currentTuningLevel}`;
    const efficiency = getStatEfficiency({
      acquisitionPulls: item.currentTotalPulls,
      upCount: character.upCount + (item.signature?.upCount || 0),
      offRateCount: character.offRateCount + (item.signature?.offRateCount || 0)
    });
    const artPath = characterArtMap.roles?.[character.name]?.display;
    const artHtml = artPath
      ? `<img class="loadout-character-art" src="${escapeHtml(artPath)}" alt="" loading="lazy">`
      : "";
    const weaponArtPath = weaponArtMap.weapons?.[item.signatureName];
    const weaponArtHtml = weaponArtPath
      ? `<img class="signature-weapon-art" src="${escapeHtml(weaponArtPath)}" alt="" loading="lazy">`
      : "";

    return `
      <article class="character-stat-card combined-stat-card ${item.completed ? "is-complete" : "is-pending"}">
        <div class="loadout-card-header">
          ${artHtml}
          <div class="loadout-identity">
            <span class="loadout-code">ELMO // LOADOUT</span>
            <h3>${escapeHtml(character.name)}</h3>
            <p class="character-stat-meta">專武：${escapeHtml(item.signatureName)}</p>
          </div>
          <span class="loadout-status ${item.sixPlusSixCompleted ? "is-legend" : ""}">${item.sixPlusSixCompleted ? "6＋6 LEGEND" : item.completed ? "6＋1 COMPLETE" : "IN PROGRESS"}</span>
        </div>
        <div class="combined-columns">
          <div class="combined-column combined-goal-column">
            <span class="combined-column-title">${currentProgressLabel} 總抽數</span>
            <strong class="combined-primary-value character-stat-highlight">${item.currentTotalPulls} 抽</strong>
          </div>
          <div class="combined-column combined-progress-column ${weaponArtPath ? "has-signature-art" : ""}">
            ${weaponArtHtml}
            <span class="combined-column-title">目前總進度</span>
            <strong>${formatCharacterCopies(character.upCount)}</strong>
            <span>${formatWeaponTuning(item.signature?.upCount || 0)}</span>
          </div>
        </div>
        ${renderCardEfficiency(efficiency, "人形＋專武抽卡統計")}
      </article>
    `;
  }).join("");
}

function getStatEfficiency(stat) {
  const pulls = stat?.acquisitionPulls || 0;
  const up = stat?.completedUpCount ?? stat?.upCount ?? 0;
  const off = stat?.offRateCount || 0;
  const orange = up + off;

  return {
    rate: pulls > 0 && orange > 0 ? `${((orange / pulls) * 100).toFixed(1)}%` : "-",
    average: up > 0 ? `${(pulls / up).toFixed(1)} 抽` : "-",
    upRate: orange > 0 ? `${((up / orange) * 100).toFixed(1)}%` : "-",
    detail: orange > 0 ? `${orange} 橙｜${up} UP／${off} 歪` : "尚無完整獲取紀錄"
  };
}

function renderCardEfficiency(stat, title) {
  return `
    <div class="card-efficiency">
      <div class="card-efficiency-heading"><span>${title}</span><small>${stat.detail}</small></div>
      <div class="card-efficiency-metrics">
        <div><span>菁英機率</span><strong>${stat.rate}</strong></div>
        <div><span>平均 UP 抽數</span><strong>${stat.average}</strong></div>
        <div><span>UP 率</span><strong>${stat.upRate}</strong></div>
      </div>
    </div>
  `;
}

function getOrangeHistory(poolName) {
  return cachedValue(getStatsCache().history,poolName,()=>computeOrangeHistory(poolName));
}

function computeOrangeHistory(poolName) {
  const poolRecords = getGameRecords(poolName, "oldToNew");
  const history = [];
  const isolateByPool = poolName.startsWith("自選");
  const countByPool = new Map();
  const periodsByPool = new Map();
  const previousElites=new Set();
  let latestPoolKey = "";

  for (const record of poolRecords) {
    const periodId = getPeriodKey(record);
    const poolKey = isolateByPool ? periodId :
      window.gf2PoolResolver.recordServer(poolMap, record, poolMap.server);
    latestPoolKey = poolKey;
    const currentCount = countByPool.get(poolKey) || 0;
    if (!periodsByPool.has(poolKey)) periodsByPool.set(poolKey, new Set());
    const periodKeys = periodsByPool.get(poolKey);

    // Summary records supply their own elite interval. Their individual pulls
    // are unavailable, so retain that interval without assigning earlier
    // observed pulls to it or asserting a cross-period elite cost.
    const summaryOnly = Boolean(record.summaryOnly && record.pullCount);
    if (record.rarity !== "橙色") {
      if (!summaryOnly) {
        periodKeys.add(periodId);
        countByPool.set(poolKey, currentCount + 1);
      }
      continue;
    }

    periodKeys.add(periodId);
    const classification = getUpClassification(record);
    history.push({
      initialCostUnverified:!summaryOnly&&!previousElites.has(poolKey),
      name: record.name,
      count: summaryOnly ? getRecordPullCount(record) : currentCount + 1,
      time: record.time,
      isOffRate: classification.status === "off",
      upStatus: classification.status,
      upConfidence: classification.confidence,
      poolName: getRecordPoolName(record),
      summaryOnly,
      manual: record.manual === true,
      poolId: record.poolId || "",
      periodId,
      crossPeriod: !summaryOnly && hasPreviousPeriodPulls(periodKeys, periodId),
      source: record.source,
      itemId: record.itemId || "",
      type: record.type || record.originalType || "",
      eventId: createRecordId(record)
    });
    previousElites.add(poolKey);
    countByPool.set(poolKey, 0);
    periodKeys.clear();
  }

  return {
    history,
    currentPity: countByPool.get(latestPoolKey) || 0
  };
}

function getAdvancedStats(poolName) {
  const result = getOrangeHistory(poolName);
  const eliteItems = result.history;

  let best = "-";
  let bestName = "";
  let worst = "-";
  let worstName = "";
  let average = "-";

  if (eliteItems.length > 0) {
    const counts = eliteItems.map(item => item.count);
    const sum = counts.reduce((total, count) => total + count, 0);

    average = (sum / counts.length).toFixed(1);

    eliteItems.forEach(item => {
      if (best === "-" || item.count < best) {
        best = item.count;
        bestName = item.name;
      }

      if (worst === "-" || item.count > worst) {
        worst = item.count;
        worstName = item.name;
      }
    });
  }

  return {
    eliteCount: eliteItems.length,
    currentPity: result.currentPity,
    best,
    bestName,
    worst,
    worstName,
    average
  };
}

function getPoolUpCost(poolName) {
  if (["常規採購", "新手採購"].includes(poolName)) return { average: "-", upCount: 0, spent: 0 };
  const stats = poolName.startsWith("自選")
    ? getSelectedPoolStats(poolName)
    : getLimitedPoolStats(poolName);
  const upCount = stats.reduce((sum, item) => sum + item.completedUpCount, 0);
  const knownUpCount = stats.reduce((sum, item) => sum + item.upCount, 0);
  const provisionalCount = stats.reduce((sum, item) => sum + item.provisionalCount, 0);
  const spent = stats.reduce((sum, item) => sum + item.acquisitionPulls, 0);
  return {
    average: upCount > 0 ? (spent / upCount).toFixed(1) : "-",
    upCount,
    knownUpCount,
    provisionalCount,
    spent
  };
}

function saveRecruitmentAnalysisPreference() {
  try {
    localStorage.setItem(ANALYSIS_PREF_KEY, JSON.stringify({
      category: recruitmentAnalysisState.category,
      poolName: recruitmentAnalysisState.poolName,
      historyView: recruitmentAnalysisState.historyView,
      eliteFilter: recruitmentAnalysisState.eliteFilter,
      distributionView: recruitmentAnalysisState.distributionView,
      advancedExpanded: recruitmentAnalysisState.advancedExpanded
    }));
  } catch (_) {}
}

function getRecruitmentItemKind(event) {
  const normalizedType=String(itemMap[String(event.itemId)]?.type||event.type||event.itemType||"").trim().toLowerCase();
  const isWeapon=normalizedType === "武器" || normalizedType.includes("weapon") || normalizedType.includes("槍");
  const isCharacter=["人形","角色","character","doll"].includes(normalizedType);
  return isWeapon?"weapon":isCharacter?"character":"unknown";
}

function getRecruitmentEventVisual(event) {
  const character = characterArtMap.roles?.[event.name];
  if (character) return {
    path: character.head || character.display || character.illustration || "",
    kind: "character",
    assetKind: character.head ? "head" : "fallback"
  };
  const weapon = weaponArtMap.weapons?.[event.name];
  if (weapon) return { path: weapon, kind: "weapon", assetKind: "weapon" };
  return {path:"",kind:getRecruitmentItemKind(event),assetKind:"missing"};
}

function getArtMetadataKey(path) {
  if (typeof path !== "string" || !path.startsWith("file:")) return path;
  const filePath = path.split(/[?#]/, 1)[0];
  const assetIndex = filePath.lastIndexOf("/assets/");
  if (assetIndex < 0) return path;
  try { return `..${decodeURI(filePath.slice(assetIndex))}`; } catch (_) { return path; }
}

function getArtPresentation(path) {
  const key = getArtMetadataKey(path);
  return characterArtMap.presentation?.[key] || weaponArtMap.presentation?.[key];
}

function renderVisualArt(path, className, name, alt = "", lazy = false) {
  const label = escapeHtml(name || "美術素材");
  if (!path) return `<span class="${className} visual-art-placeholder" role="img" aria-label="${label}（尚無圖片）">${escapeHtml((name || "◇").slice(0, 1))}</span>`;
  const {inset, size: dimensions} = getArtPresentation(path) || {};
  const imageAttributes = `src="${escapeHtml(path)}" alt="${escapeHtml(alt)}" data-art-name="${label}" decoding="async"${lazy ? ' loading="lazy"' : ""}`;
  if (inset && dimensions && path.includes("/roles/") && className !== "event-art") {
    const [top, right, bottom, left] = inset.match(/\d+(?:\.\d+)?/g).map(value => Number(value) / 100);
    const width = 1 - left - right, height = 1 - top - bottom;
    const aspect = dimensions[0] * width / (dimensions[1] * height);
    const style = `--art-ratio:${aspect};--source-w:${100 / width}%;--source-h:${100 / height}%;--source-x:${-left / width * 100}%;--source-y:${-top / height * 100}%`;
    return `<span class="${className} visual-art-frame" data-art-size="${dimensions.join("x")}"><span class="visual-art-crop" style="${style}"><img class="visual-art-source" ${imageAttributes}></span></span>`;
  }
  const style = inset && !path.includes("/roles/") ? ` style="--art-view-box:${inset}"` : "";
  return `<img class="${className}" ${imageAttributes}${style}>`;
}

function initVisualArtFallback() {
  function resetPortrait(image, frame) {
    if (image.classList.contains("drawer-closeup")) {
      const name = image.dataset.doll;
      frame.outerHTML = drawerPortraitV12(characterArtMap.roles?.[name]?.illustration, name, false, false);
      return;
    }
    const header = frame.closest("#drawerHeadshot");
    if (header) {
      header.replaceChildren();
      return;
    }
    const hero = frame.closest(".character-drawer-hero");
    hero.classList.remove("has-portrait");
    hero.classList.add("has-art-footer");
    image.className = "drawer-character-art";
    frame.replaceWith(image);
  }

  document.addEventListener("load", event => {
    const image = event.target;
    if (!(image instanceof HTMLImageElement)) return;
    const frame = image.closest(".visual-art-frame, .portrait-frame");
    if (!frame || frame.dataset.artSize === `${image.naturalWidth}x${image.naturalHeight}`) return;
    if (frame.classList.contains("portrait-frame")) return resetPortrait(image, frame);
    // A catalog update may replace the image with different dimensions.
    frame.closest(".character-drawer-hero")?.classList.add("has-art-footer");
    image.className = frame.className.replace(" visual-art-frame", "");
    frame.replaceWith(image);
  }, true);
  document.addEventListener("error", event => {
    const image = event.target;
    if (!(image instanceof HTMLImageElement)) return;
    if (image.closest("#drawerHeadshot")) {
      image.closest("#drawerHeadshot").replaceChildren();
      return;
    }
    const portrait = image.closest(".portrait-frame");
    if (portrait) {
      resetPortrait(image, portrait);
      image.remove();
      return;
    }
    if (!image.hasAttribute("data-art-name")) return;
    const frame = image.closest(".visual-art-frame") || image;
    const placeholder = document.createElement("span");
    placeholder.className = `${frame.className.replace(" visual-art-frame", "")} visual-art-placeholder`;
    placeholder.setAttribute("role", "img");
    placeholder.setAttribute("aria-label", `${image.dataset.artName}（圖片無法載入）`);
    placeholder.textContent = image.dataset.artName.slice(0, 1) || "◇";
    frame.replaceWith(placeholder);
  }, true);
}

function getPoolCategory(poolName) {
  return Object.entries(recruitmentPoolGroups).find(([, pools]) => pools.includes(poolName))?.[0] || "limited";
}

function syncRecruitmentSelectors() {
  document.querySelectorAll("[data-analysis-category]").forEach(button => {
    button.classList.toggle("active", button.dataset.analysisCategory === recruitmentAnalysisState.category);
  });
  const tabs = document.getElementById("analysisPoolTabs");
  const category = recruitmentAnalysisState.category;
  const poolOptions = recruitmentPoolGroups[category] || recruitmentPoolGroups.limited;
  if (!poolOptions.includes(recruitmentAnalysisState.poolName)) recruitmentAnalysisState.poolName = poolOptions[0];
  if (tabs.dataset.category !== category) {
    tabs.dataset.category = category;
    tabs.innerHTML = poolOptions.map(pool => `<button type="button" data-analysis-pool="${escapeHtml(pool)}">${escapeHtml(pool)}</button>`).join("");
  }
  tabs.querySelectorAll("[data-analysis-pool]").forEach(button => {
    button.classList.toggle("active", button.dataset.analysisPool === recruitmentAnalysisState.poolName);
  });
  refreshTabGroups();
}

function getCompletedUpDetails(poolName) {
  if (["常規採購", "新手採購"].includes(poolName)) return [];
  const stats = poolName.startsWith("自選") ? getSelectedPoolStats(poolName) : getLimitedPoolStats(poolName);
  return stats.flatMap(stat => stat.upPullDetails.filter(detail => detail.count !== null).map(detail => ({ ...detail, name: stat.name })));
}

function renderEliteEventDetail(event) {
  const detail = document.getElementById("eliteEventDetail");
  if (!event) {
    detail.classList.add("hidden");
    detail.innerHTML = "";
    return;
  }
  const visual = getRecruitmentEventVisual(event);
  const artPath = visual.path;
  const hasUnitDetail = Boolean(getDetailStatByName(event.name));
  detail.innerHTML = `<button class="elite-detail-close" data-close-event-detail aria-label="關閉事件詳情">×</button><div class="elite-detail-art ${visual.kind === "weapon" ? "is-weapon" : "is-character"} asset-${visual.assetKind}">${renderVisualArt(artPath, "event-art", event.name)}</div><div class="elite-detail-copy"><span>SELECTED ELITE</span><h4>${escapeHtml(event.name)}</h4><p>${escapeHtml(event.time || "日期未知")}｜${escapeHtml(event.poolName || event.source || recruitmentAnalysisState.poolName)}</p><div><b>${event.count} 抽</b><em>${upStatusLabel(event)}</em>${event.summaryOnly ? `<small>摘要紀錄</small>` : event.manual ? `<small>手動紀錄</small>` : ""}</div></div><div class="elite-detail-actions"><button data-open-record="${escapeHtml(event.eventId)}">定位原始紀錄</button><button type="button" data-open-elite-period="${escapeHtml(event.eventId)}">查看該期履歷</button>${hasUnitDetail ? `<button data-open-unit="${escapeHtml(event.name)}">查看人形／軍備詳情</button>` : ""}</div>`;
  detail.classList.remove("hidden");
}

function selectEliteEvent(event) {
  recruitmentAnalysisState.selectedEventId = event?.eventId ?? null;
  document.querySelectorAll(".elite-history-shell [data-analysis-event]").forEach(button => {
    const selected = button.dataset.analysisEvent === recruitmentAnalysisState.selectedEventId;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-expanded", String(selected));
  });
  renderEliteEventDetail(event);
}

function revealRecruitmentElement(element) {
  const header = document.querySelector(".app-header");
  const topLimit = (getComputedStyle(header).position === "sticky" ? header.offsetHeight : 0) + 12;
  const bottomLimit = window.innerHeight - 12;
  const {top, bottom, height} = element.getBoundingClientRect();
  const distance = top < topLimit || height > bottomLimit - topLimit
    ? top - topLimit
    : Math.max(0, bottom - bottomLimit);
  if (distance) {
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
    window.scrollBy({top: distance, behavior});
  }
}

function revealPeriodEvent(eventId) {
  const list = document.getElementById("periodHistoryList");
  const row = list.querySelector(`[data-period-event="${CSS.escape(eventId)}"]`);
  if (!row) return;
  const card = row.closest("[data-period-key]");
  list.querySelector(".is-linked")?.classList.remove("is-linked");
  row.classList.add("is-linked");
  card.open = true;
  recruitmentAnalysisState.selectedPeriodKey = card.dataset.periodKey;
  row.tabIndex = -1;
  row.focus({preventScroll:true});
  const viewport = list.getBoundingClientRect();
  const bounds = row.getBoundingClientRect();
  const top = viewport.top + card.querySelector(".period-event-heading").offsetHeight + 4;
  if (bounds.top < top) list.scrollTop += bounds.top - top;
  if (bounds.bottom > viewport.bottom - 4) list.scrollTop += bounds.bottom - viewport.bottom + 4;
  revealRecruitmentElement(list.closest(".period-history-section"));
}

function showPeriodInEliteHistory(periodKey) {
  recruitmentAnalysisState.elitePeriodKey = periodKey;
  recruitmentAnalysisState.selectedPeriodKey = periodKey;
  renderRecruitmentAnalysis();
  const listId = recruitmentAnalysisState.historyView === "timeline" ? "eliteTimelineList" : "recentEliteList";
  document.getElementById(listId).scrollTop = 0;
  document.getElementById("elitePeriodScope").focus({preventScroll:true});
  revealRecruitmentElement(document.querySelector(".elite-history-shell"));
}

function renderPeriodCost(count, crossPeriod, tooltip) {
  if (count == null) return '<span class="period-cost-value is-unknown" title="依目前紀錄無法確認完整成本">未知</span>';
  const description = [tooltip, crossPeriod ? "＊ 含前期累積抽數" : ""].filter(Boolean).join("\n");
  return `<span class="period-cost-value" title="${escapeHtml(description)}">${count} 抽${crossPeriod ? "＊" : ""}</span>`;
}

function renderPeriodEventTable(events, upByEvent, eliteByEvent, hasUp, {compact = false} = {}) {
  if (!events.length) return '<div class="period-event-empty">本期尚無菁英獲取</div>';
  let hasCrossPeriod = false;
  const rows = events.map(event => {
    const journey = hasUp ? upByEvent.get(event.eventId) : null;
    const eliteCost = renderPeriodCost(event.count,event.crossPeriod,
      event.summaryOnly ? `摘要紀錄：${event.count} 抽` : `菁英獲取間隔：${event.count} 抽${event.initialCostUnverified?"（依現有紀錄）":""}`);
    let upCost = "—";
    if (hasUp && event.upStatus === "unknown") {
      upCost = renderPeriodCost(null, false, "");
    } else if (hasUp && event.upStatus === "up") {
      let description = "";
      if (journey?.count != null) {
        const offEvents = journey.offRates.map(item => eliteByEvent.get(item.eventId));
        const completeBreakdown = offEvents.every(Boolean) &&
          offEvents.reduce((sum, item) => sum + item.count, event.count) === journey.count;
        // Only enumerate the actual intervals when their sum accounts for the
        // complete UP cost (legacy summary-only imports may not provide them).
        description = completeBreakdown
          ? [...offEvents.map(item => `${item.name}（歪）：${item.count} 抽`),
              `${event.name}（UP）：${event.count} 抽`, `合計：${journey.count} 抽`].join("\n")
          : `已記錄 UP 獲取成本：${journey.count} 抽`;
      }
      if(journey?.initialCostUnverified && description) description+="\n首次獲取 UP 前的抽數依現有紀錄計算";
      upCost = renderPeriodCost(journey?.count ?? null, journey?.crossPeriod, description);
    }
    hasCrossPeriod ||= Boolean(event.crossPeriod && event.count != null ||
      event.upStatus === "up" && journey?.crossPeriod && journey.count != null);
    const status = event.upStatus === "up" ? "UP" : event.upStatus === "off" ? "歪" : "未知";
    const name = escapeHtml(event.name);
    const time = escapeHtml(event.time || "日期未知");
    const nameCell = compact ? `${name}<small class="period-event-time">${time}</small>` : name;
    return `<tr data-period-event="${escapeHtml(event.eventId)}"><td class="period-event-name" title="${name}">${nameCell}</td>${hasUp ? `<td class="period-event-result ${upStatusClass(event)}" title="${escapeHtml(upStatusTitle(event))}">${status}</td>` : ""}<td>${eliteCost}</td>${hasUp ? `<td>${upCost}</td>` : ""}${compact ? "" : `<td class="period-event-time">${time}</td>`}</tr>`;
  }).join("");
  const resultHeader = hasUp ? '<th scope="col">結果</th>' : "";
  const eliteHeader = compact ? '<th scope="col" title="菁英獲取間隔">菁英間隔</th>' : '<th scope="col">菁英獲取間隔</th>';
  const upHeader = !hasUp ? "" : compact ? '<th scope="col" title="UP 獲取成本">UP 成本</th>' : '<th scope="col">UP 獲取成本</th>';
  const timeHeader = compact ? "" : '<th scope="col">獲取時間</th>';
  return `<div class="period-event-scroll"><table class="period-event-table${hasUp ? "" : " no-up"}${compact ? " is-compact" : ""}"><thead><tr><th scope="col">${compact ? "獲取紀錄" : "獲取物件"}</th>${resultHeader}${eliteHeader}${upHeader}${timeHeader}</tr></thead><tbody>${rows}</tbody></table></div>${hasCrossPeriod ? '<p class="period-cost-note">＊ 含前期累積抽數</p>' : ""}`;
}

function renderRecordedPeriodEvents(source, periodId, options) {
  if (!source) return renderPeriodEventTable([], null, null, true, options);
  const index = cachedValue(getStatsCache().periodEvents, source, () => {
    const byPeriod = new Map();
    const eliteByEvent = new Map();
    for (const event of getOrangeHistory(source).history) {
      if (!byPeriod.has(event.periodId)) byPeriod.set(event.periodId, []);
      byPeriod.get(event.periodId).push(event);
      eliteByEvent.set(event.eventId, event);
    }
    const upByEvent = new Map(getUpJourneys(source).map(event => [event.eventId, event]));
    return {byPeriod, eliteByEvent, upByEvent};
  });
  const hasUp = !["常規採購", "新手採購"].includes(source);
  return renderPeriodEventTable(index.byPeriod.get(periodId) ?? [], index.upByEvent, index.eliteByEvent, hasUp, options);
}

function getCatalogRecordPeriod(entry) {
  if (entry.server !== "intl") return null;
  const resolver = window.gf2PoolResolver;
  const catalog = window.gf2PoolCatalog;
  const source = catalog.poolLabels[entry.type];
  if (!source) return null;
  const periods = cachedValue(getStatsCache().catalogPeriods, source, () => {
    const groups = new Map(), seen = new Set();
    const activeServer = resolver.serverKey(poolMap.serverKey) || resolver.serverKey(poolMap.server);
    for (const record of getGameRecords(source)) {
      const server = resolver.recordServer(poolMap, record, poolMap.server);
      if (activeServer && server !== activeServer) continue;
      const periodKey = getPeriodKey(record);
      if (seen.has(periodKey)) continue;
      seen.add(periodKey);
      const identity = catalog.recordIdentity(resolvePoolPeriod(record), server);
      if (identity) groups.set(identity, groups.has(identity) ? null : periodKey);
    }
    return groups;
  });
  const periodKey = periods.get(catalog.itemKey(entry));
  return periodKey ? {source, periodKey} : null;
}

function getCatalogPeriodDetails(entry) {
  const match = getCatalogRecordPeriod(entry);
  if (!match) return null;
  const {source, periodKey} = match;
  const periodRecords = getRecordsByPeriod(source, periodKey);
  const eliteRecords = periodRecords.filter(record => record.rarity === "橙色");
  const outcomes = window.gf2OverviewStats.summarizeUpOutcomes(eliteRecords, getUpClassification);
  return {
    pulls: periodRecords.reduce((sum, record) => sum + getRecordPullCount(record), 0),
    elites: eliteRecords.length,
    up: outcomes.upCount,
    off: outcomes.offRateCount,
    unknown: outcomes.unknownCount,
    firstPull: getDateOnly(periodRecords[0]?.time),
    lastPull: getDateOnly(periodRecords.at(-1)?.time),
    eventsHtml: renderRecordedPeriodEvents(source, periodKey)
  };
}

function refreshCatalogModel() {
  const catalog = window.gf2PoolCatalog;
  if (!catalog?.validateData(poolCatalogData)) return;
  const data = catalog.overlayPoolTable(poolCatalogData, poolMap, itemMap, signatureMap, window.gf2PoolResolver);
  poolCatalogController?.replaceData(data);
}

function initPoolCatalog() {
  poolCatalogController = window.gf2PoolCatalog.mount({
    page: document.getElementById("catalogPage"),
    escape: escapeHtml,
    art(name, type, className, small = false) {
      const role = characterArtMap.roles?.[name];
      const artwork = type === 4 ? weaponArtMap.weapons?.[name]
        : small ? role?.head || role?.display || role?.illustration
        : role?.display || role?.illustration || role?.head;
      const preview = (type === 4 ? weaponArtMap : characterArtMap).catalogPreviews?.[name]?.path;
      return renderVisualArt(artwork || preview, className, name, "", true);
    },
    hasRecords: entry => Boolean(getCatalogRecordPeriod(entry)),
    periodDetails: getCatalogPeriodDetails,
    signatureFor: name => signatureMap[name],
    openPlan: entry => recruitmentPlanUI.open(entry),
    isPlanned: entry => recruitmentPlanUI.isPlanned(entry)
  });
}

function renderRecruitmentPeriods(poolName, events) {
  const list = document.getElementById("periodHistoryList");
  const poolRecords = getGameRecords(poolName, "oldToNew");
  const hasUp = !["常規採購", "新手採購"].includes(poolName);
  const groups = new Map();
  poolRecords.forEach(record => {
    const key = getPeriodKey(record);
    if (!groups.has(key)) groups.set(key, {key, records: [], events: []});
    groups.get(key).records.push(record);
  });
  for (const event of events) groups.get(event.periodId)?.events.push(event);
  const eliteByEvent = new Map(events.map(event => [event.eventId, event]));
  const upByEvent = new Map((hasUp ? getUpJourneys(poolName) : []).map(journey => [journey.eventId, journey]));
  if (recruitmentAnalysisState.selectedPeriodKey && !groups.has(recruitmentAnalysisState.selectedPeriodKey)) {
    recruitmentAnalysisState.selectedPeriodKey = null;
  }
  const cards = [...groups.values()].reverse().map(group => {
    const totalPulls = group.records.reduce((sum, record) => sum + getRecordPullCount(record), 0);
    const elites = group.records.filter(record => record.rarity === "橙色");
    const outcomes = window.gf2OverviewStats.summarizeUpOutcomes(elites, getUpClassification);
    const start = group.records[0]?.time || "";
    const end = group.records.at(-1)?.time || "";
    const definition = resolvePoolPeriod(group.records[0]);
    const periodName = getRecordPoolName(group.records[0]);
    const opening = formatPoolOpening(definition);
    const candidateWindow = formatCandidateWindow(definition);
    const selected = recruitmentAnalysisState.selectedPeriodKey === group.key;
    return `<details class="period-card" data-period-key="${escapeHtml(group.key)}"${selected ? " open" : ""}><summary><div><span>卡池開放期間</span><strong>${escapeHtml(periodName)}</strong><small>${escapeHtml(opening)}</small>${candidateWindow ? `<small>${escapeHtml(candidateWindow)}</small>` : ""}<small>實際抽卡 ${escapeHtml(getDateOnly(start))} ～ ${escapeHtml(getDateOnly(end))}</small></div><div class="period-summary-metrics"><span><b>${totalPulls}</b> 抽</span><span><b>${elites.length}</b> 菁英</span><span><b>${hasUp ? `${outcomes.upCount}／${outcomes.offRateCount}` : "—"}</b> UP／歪${escapeHtml(upOutcomeNote(outcomes))}</span></div></summary><div class="period-card-body"><div class="period-event-heading"><h4>本期獲取明細</h4><div class="period-event-actions"><button type="button" class="period-cost-help" data-show-elite-period>查看本期菁英</button><button type="button" class="period-cost-help" popovertarget="periodCostHelp">抽數說明 ⓘ</button></div></div>${renderPeriodEventTable(group.events, upByEvent, eliteByEvent, hasUp)}</div></details>`;
  }).join("");
  list.innerHTML = cards || '<div class="analysis-empty-state">此卡池尚無可分組紀錄</div>';
}

function renderRecruitmentAnalysis() {
  syncRecruitmentSelectors();
  const poolName = recruitmentAnalysisState.poolName;
  const isSpecial = recruitmentAnalysisState.category === "special";
  document.getElementById("recruitmentGeneralAnalysis").classList.toggle("hidden", isSpecial);
  document.getElementById("recruitmentSpecialAnalysis").classList.toggle("hidden", !isSpecial);

  if (isSpecial) {
    document.querySelectorAll("[data-appearance-target]").forEach(button => button.classList.toggle("active", button.dataset.appearanceTarget === (poolName === "新裝採購" ? "outfitAnalysisPanel" : "mysteryAnalysisPanel")));
    document.querySelectorAll(".appearance-panel").forEach(panel => panel.classList.toggle("active", panel.id === (poolName === "新裝採購" ? "outfitAnalysisPanel" : "mysteryAnalysisPanel")));
    saveRecruitmentAnalysisPreference();
    return;
  }

  const poolStats = getPoolStats(poolName);
  const result = getOrangeHistory(poolName);
  const history = result.history;
  const noUpMechanic = ["常規採購", "新手採購"].includes(poolName);
  if (noUpMechanic && recruitmentAnalysisState.eliteFilter !== "all") recruitmentAnalysisState.eliteFilter = "all";
  const upStats = getUpRateStats(poolName);
  const eliteAverage = history.length ? history.reduce((sum, item) => sum + item.count, 0) / history.length : null;
  const upCost = getPoolUpCost(poolName);
  const rate = poolStats.total ? poolStats.elite / poolStats.total * 100 : null;
  const upRate = upStats.upRate;
  document.getElementById("analysisKpis").innerHTML = `<article class="pity-kpi"><span>目前墊抽</span><strong>${result.currentPity}<small> 抽</small></strong></article><article><span>總抽數</span><strong>${poolStats.total.toLocaleString()}</strong><small>${poolName}</small></article><article><span>菁英機率</span><strong>${rate === null ? "—" : `${rate.toFixed(1)}%`}</strong><small>${poolStats.elite} 位菁英</small></article><article class="cost-kpi"><span>平均獲取抽數</span><div class="cost-kpi-values"><b>${eliteAverage === null ? "—" : `${eliteAverage.toFixed(1)} 抽`}<small>平均菁英抽數</small></b><b>${noUpMechanic ? "不適用" : upCost.average === "-" ? "—" : `${upCost.average} 抽`}<small>平均 UP 抽數</small></b></div><small>${noUpMechanic ? "此卡池沒有 UP 機制" : `已計入 ${upCost.upCount} 次 UP ${["軍備提升","自選武器"].includes(poolName) ? "武器" : "人形"}${upCost.knownUpCount > upCost.upCount ? `｜${upCost.knownUpCount - upCost.upCount} 次抽數未知` : ""}`}</small></article><article><span>UP 命中率</span><strong>${noUpMechanic ? "不適用" : upRate}</strong><small>${noUpMechanic ? "此卡池沒有 UP 機制" : `${upStats.upCount} UP / ${upStats.offRateCount} 歪${upOutcomeNote(upStats)}`}</small></article>`;
  const supplemental = document.getElementById("analysisSupplemental");
  supplemental.innerHTML = poolName.startsWith("自選")
    ? '<span class="mechanic-note">首次菁英保底也會計入 UP 命中率</span>' : "";
  supplemental.classList.toggle("hidden", !supplemental.innerHTML);

  const scope = document.getElementById("elitePeriodScope");
  const requestedPeriod = recruitmentAnalysisState.elitePeriodKey;
  const scopeRecord = requestedPeriod && getRecordsByPeriod(poolName, requestedPeriod)[0];
  if (!scopeRecord) recruitmentAnalysisState.elitePeriodKey = null;
  scope.classList.toggle("hidden", !scopeRecord);
  document.getElementById("elitePeriodScopeLabel").textContent = scopeRecord
    ? `期別篩選｜${getRecordPoolName(scopeRecord)}・${formatPoolOpening(resolvePoolPeriod(scopeRecord))}`
    : "";
  const filteredHistory = history.filter(event =>
    (!scopeRecord || event.periodId === requestedPeriod) &&
    (recruitmentAnalysisState.eliteFilter === "all" || event.upStatus === recruitmentAnalysisState.eliteFilter));
  const selectedEvent = filteredHistory.find(event => event.eventId === recruitmentAnalysisState.selectedEventId);
  if (!selectedEvent) recruitmentAnalysisState.selectedEventId = null;
  const displayEvents = filteredHistory.slice().reverse();
  const portraitButton = event => {
    const visual = getRecruitmentEventVisual(event);
    const artPath = visual.path;
    const selected = event.eventId === recruitmentAnalysisState.selectedEventId;
    const status = upStatusLabel(event);
    return `<button class="elite-portrait-item ${visual.kind === "weapon" ? "is-weapon" : "is-character"} asset-${visual.assetKind}${selected ? " selected" : ""}" aria-controls="eliteEventDetail" aria-expanded="${selected}" data-up-status="${event.upStatus}" data-analysis-event="${escapeHtml(event.eventId)}" title="${escapeHtml(event.name)}｜${escapeHtml(event.time || "日期未知")}｜${event.count} 抽｜${status}"><span class="elite-avatar">${renderVisualArt(artPath, "event-art", event.name)}</span><b class="elite-pull-badge">${event.count}</b><em class="elite-state-mark ${upStatusClass(event)}" title="${escapeHtml(upStatusTitle(event))}">${status}</em><span class="elite-portrait-name">${escapeHtml(event.name)}</span></button>`;
  };
  // Keep the same scale when the user changes the UP/歪 filter.
  const largestInterval = history.reduce((max, event) => Math.max(max, event.count), 0);
  const barScaleMax = Math.max(80, Math.ceil(largestInterval / 20) * 20);
  const timelineButton = event => {
    const visual = getRecruitmentEventVisual(event);
    const artPath = visual.path;
    const selected = event.eventId === recruitmentAnalysisState.selectedEventId;
    const stateClass = upStatusClass(event);
    const status = upStatusLabel(event);
    const width = Math.max(0, Math.min(100, event.count / barScaleMax * 100));
    return `<button class="elite-bar-event ${visual.kind === "weapon" ? "is-weapon" : "is-character"} ${stateClass}${selected ? " selected" : ""}" aria-controls="eliteEventDetail" aria-expanded="${selected}" data-up-status="${event.upStatus}" data-analysis-event="${escapeHtml(event.eventId)}" title="${escapeHtml(event.name)}｜${escapeHtml(event.time || "日期未知")}｜${event.count} 抽｜${status}" aria-label="${escapeHtml(event.name)}，${event.count} 抽，${status}"><span class="elite-bar-avatar">${renderVisualArt(artPath, "event-art", event.name)}</span><span class="elite-bar-copy"><strong>${escapeHtml(event.name)}</strong><small>${escapeHtml(event.time || "日期未知")}</small></span><span class="elite-bar-track" aria-hidden="true"><span class="elite-bar-rail"><i style="width:${width.toFixed(3)}%"></i></span><b>${event.count}<small>抽</small></b></span><em>${status}</em></button>`;
  };
  const timelineScale = document.getElementById("eliteTimelineScale");
  timelineScale.innerHTML = `<span class="elite-scale-name">抽數刻度</span><span class="elite-scale-ticks">${[0, 1, 2, 3, 4].map(index => `<span>${index * barScaleMax / 4}</span>`).join("")}</span><span class="elite-scale-unit">抽</span>`;
  timelineScale.classList.toggle("hidden", recruitmentAnalysisState.historyView !== "timeline" || !displayEvents.length);
  const emptyText = !poolStats.total ? "此卡池尚無抽卡紀錄" : recruitmentAnalysisState.eliteFilter === "all" ? (scopeRecord ? "本期尚無菁英獲取紀錄" : "尚無菁英獲取紀錄") : `目前篩選沒有${recruitmentAnalysisState.eliteFilter === "up" ? " UP" : "抽歪"}紀錄，可切換為全部。`;
  const emptyMarkup = `<div class="analysis-empty-state"><span>${emptyText}</span>${!poolStats.total ? '<button class="primary-btn" data-empty-action="sync">更新資料</button>' : ""}</div>`;
  document.getElementById("recentEliteList").innerHTML = displayEvents.map(portraitButton).join("") || emptyMarkup;
  document.getElementById("eliteTimelineList").innerHTML = displayEvents.map(timelineButton).join("") || emptyMarkup;
  document.getElementById("recentEliteList").classList.toggle("hidden", recruitmentAnalysisState.historyView !== "portrait");
  document.getElementById("eliteTimelineList").classList.toggle("hidden", recruitmentAnalysisState.historyView !== "timeline");
  document.querySelectorAll("[data-elite-view]").forEach(button => button.classList.toggle("active", button.dataset.eliteView === recruitmentAnalysisState.historyView));
  document.querySelectorAll("[data-elite-filter]").forEach(button => {
    button.classList.toggle("active", button.dataset.eliteFilter === recruitmentAnalysisState.eliteFilter);
    button.disabled = noUpMechanic && button.dataset.eliteFilter !== "all";
  });
  refreshTabGroups();
  renderEliteEventDetail(selectedEvent);

  const poolRecords = getGameRecords(poolName, "oldToNew");
  const compositionDefinitions = [
    { label: "菁英人形", color: "#C99745", rarity: "橙色", kind: "character" },
    { label: "菁英武器", color: "#AF7841", rarity: "橙色", kind: "weapon" },
    { label: "紫色人形", color: "#7563AE", rarity: "紫色", kind: "character" },
    { label: "紫色武器", color: "#AC9BCF", rarity: "紫色", kind: "weapon" },
    { label: "類型未知", color: "#7F909E", rarity: null, kind: "unknown" }
  ];
  const composition = compositionDefinitions.map((definition, index) => ({ ...definition, index, count: poolRecords.filter(record => (definition.rarity ? record.rarity === definition.rarity : ["橙色","紫色"].includes(record.rarity)) && getRecruitmentItemKind(record) === definition.kind).length }));
  const compositionTotal = composition.reduce((sum, item) => sum + item.count, 0);
  const compositionRows = composition.filter(item => item.kind !== "unknown" || item.count).map(item => {
    const percent = compositionTotal ? item.count / compositionTotal * 100 : 0;
    return `<button type="button" class="composition-row" data-series-index="${item.index}" data-label="${escapeHtml(item.label)}" data-count="${item.count}" data-percent="${percent.toFixed(1)}" aria-label="${escapeHtml(item.label)}，${item.count} 筆，占 ${percent.toFixed(1)}%"><span class="composition-row-label"><i style="background:${item.color}"></i><span>${escapeHtml(item.label)}</span><b>${item.count.toLocaleString()}</b><small>${percent.toFixed(1)}%</small></span><span class="composition-bar-track" aria-hidden="true"><i style="width:${percent.toFixed(4)}%;background:${item.color}"></i></span></button>`;
  }).join("");
  const compositionChart = document.getElementById("recruitmentCompositionChart");
  compositionChart.innerHTML = compositionTotal
    ? `<div class="composition-total"><strong>${compositionTotal.toLocaleString()}</strong><small>筆菁英與紫色紀錄</small></div><div class="composition-rows">${compositionRows}</div><div class="composition-tooltip chart-tooltip" role="tooltip" hidden></div>`
    : '<div class="analysis-empty-state">尚無可分類的招募紀錄</div>';

  const upDetails = getCompletedUpDetails(poolName);
  const distributionValues = recruitmentAnalysisState.distributionView === "up" ? upDetails.map(item => item.count) : history.map(item => item.count);
  const eliteDistributionRanges = Array.from({ length: 8 }, (_, index) => ({ label: `${index * 10 + 1}–${(index + 1) * 10}`, min: index * 10 + 1, max: (index + 1) * 10 }));
  const upDistributionRanges = Array.from({ length: 8 }, (_, index) => ({ label: `${index * 20 + 1}–${(index + 1) * 20}`, min: index * 20 + 1, max: (index + 1) * 20 }));
  const distributionRanges = (recruitmentAnalysisState.distributionView === "up" ? upDistributionRanges : eliteDistributionRanges).map(range => ({ ...range, count: distributionValues.filter(value => value >= range.min && value <= range.max).length }));
  const overflowCount = recruitmentAnalysisState.distributionView === "up" ? distributionValues.filter(value => value > 160).length : distributionValues.filter(value => value > 80).length;
  const isUpDistribution = recruitmentAnalysisState.distributionView === "up";
  const maxBucket = Math.max(0, ...distributionRanges.map(item => item.count));
  const minimumStep = Math.max(1, Math.ceil(maxBucket / 4));
  const magnitude = 10 ** Math.floor(Math.log10(minimumStep));
  const step = Math.ceil([1, 2, 2.5, 3, 4, 5, 10].find(factor => factor * magnitude >= minimumStep) * magnitude);
  const axisMax = step * 4;
  const peakRanges = maxBucket ? distributionRanges.filter(item => item.count === maxBucket) : [];
  const peakLabel = peakRanges.length === 1 ? peakRanges[0].label : peakRanges.length ? `${peakRanges.length} 組並列` : "—";
  const peakNames = peakRanges.map(item => item.label).join("、");
  const average = distributionValues.length ? distributionValues.reduce((sum, count) => sum + count, 0) / distributionValues.length : null;
  const distributionChart = document.getElementById("pullDistributionChart");
  distributionChart.classList.toggle("is-up-distribution", isUpDistribution);
  const columns = distributionRanges.map(item => {
    const height = item.count / axisMax * 100;
    const percent = distributionValues.length ? (item.count / distributionValues.length * 100).toFixed(1) : "0.0";
    return `<button class="distribution-column${maxBucket && item.count === maxBucket ? " is-peak" : ""}" type="button" data-range="${item.label}" data-count="${item.count}" data-percent="${percent}" aria-label="${item.label} 抽，${item.count} 次，占 ${percent}%"><span class="distribution-track"><i style="height:${height.toFixed(3)}%"></i>${item.count ? `<b class="distribution-count" style="bottom:calc(${height.toFixed(3)}% + 4px)">${item.count}</b>` : ""}</span><small><span>${item.min}–</span><span>${item.max}</span></small></button>`;
  }).join("");
  const ticks = [4, 3, 2, 1, 0].map(index => `<span>${(index * step).toLocaleString()}</span>`).join("");
  const distributionSummary = `<div class="distribution-summary"><div${isUpDistribution ? ' title="已知成本的 UP 獲取次數"' : ""}><span>${isUpDistribution ? "UP 獲取次數" : "菁英獲取次數"}</span><b>${distributionValues.length.toLocaleString()} <small>次</small></b></div><div><span>${isUpDistribution ? "平均 UP 抽數" : "平均菁英抽數"}</span><b>${average === null ? "—" : `${average.toFixed(1)} <small>抽</small>`}</b></div><div title="${escapeHtml(peakNames)}"><span>最常見抽數</span><b>${peakLabel}${peakRanges.length === 1 ? " <small>抽</small>" : ""}</b></div></div>`;
  const insight = peakRanges.length ? `<p class="distribution-insight">${peakRanges.length === 1 ? `<strong>${(maxBucket / distributionValues.length * 100).toFixed(1)}%</strong> 的${isUpDistribution ? "UP" : "菁英"}獲取紀錄集中在 <strong>${peakLabel} 抽</strong>，共 ${maxBucket} 次。` : `<strong>${escapeHtml(peakNames)} 抽</strong> 並列最多，各 ${maxBucket} 次。`}</p>` : "";
  distributionChart.innerHTML = distributionValues.length
    ? `${distributionSummary}<div class="distribution-plot"><span class="distribution-axis-unit">次</span><div class="distribution-y-axis" aria-hidden="true">${ticks}</div><div class="distribution-columns">${columns}</div><span class="distribution-x-unit">抽數</span></div><div class="distribution-tooltip chart-tooltip" role="tooltip" hidden></div>${insight}${overflowCount ? `<p class="distribution-data-warning">有 ${overflowCount} 筆超出${isUpDistribution ? " 160 抽" : "菁英 80 抽保底"}，請檢查資料完整性或跨期歸屬。</p>` : ""}`
    : `<div class="analysis-empty-state">${isUpDistribution ? (noUpMechanic ? "此卡池沒有 UP 機制" : "尚未獲取 UP") : "尚無菁英獲取紀錄"}</div>`;
  document.getElementById("distributionChartDescription").textContent = isUpDistribution ? "每 20 抽一組，至 160 抽（已知 UP 成本，含歪）" : "每 10 抽一組，菁英保底上限 80 抽";
  document.querySelectorAll("[data-distribution-view]").forEach(button => button.classList.toggle("active", button.dataset.distributionView === recruitmentAnalysisState.distributionView));
  const details = document.getElementById("advancedAnalysisDetails");
  details.open = recruitmentAnalysisState.advancedExpanded;
  details.querySelector("summary b").textContent = details.open ? "收合" : "展開";
  renderRecruitmentPeriods(poolName, history);
  saveRecruitmentAnalysisPreference();
}

function formatPullWithName(count, name) {
  if (count === "-") {
    return "-";
  }

  return `${name}(${count} 抽)`;
}

function getUpRateStats(poolName) {
  const eliteRecords = getGameRecords(poolName, "oldToNew").filter(record => {
    return record.rarity === "橙色";
  });

  const summary = window.gf2OverviewStats.summarizeUpOutcomes(eliteRecords, getUpClassification);
  return {
    eliteCount: eliteRecords.length,
    ...summary,
    upRate: summary.upRate === null ? "-" : `${(summary.upRate * 100).toFixed(1)}%`
  };
}

function upOutcomeNote(stats) {
  const notes = [];
  if (stats.unknownCount) notes.push(`${stats.unknownCount} 未判定`);
  return notes.length ? `｜${notes.join("／")}` : "";
}

function getUpSummaryText(upStats) {
  if (upStats.eliteCount === 0) {
    return "-";
  }

  return `${upStats.upCount} UP / ${upStats.offRateCount} 歪${upOutcomeNote(upStats)}｜${upStats.upRate}`;
}

function formatAverageValue(value) {
  return value === "-" || value === null || value === undefined ? "—" : `${Number(value).toFixed(1)} 抽`;
}

function applyOverviewMetricColors() {
  [
    "overallAverage", "overallUpAverage", "overallUpRate", "targetAverage", "targetUpAverage",
    "weaponAverage", "weaponUpAverage", "standardAverage", "selectCharAverage", "selectCharUpAverage",
    "selectWeaponAverage", "selectWeaponUpAverage"
  ].forEach(id => document.getElementById(id)?.classList.add("luck-neutral"));
}

function getWorstWithOffRate(poolName) {
  const completed = getCompletedUpDetails(poolName);
  const worst = completed.reduce((highest, current) =>
    !highest || current.count > highest.count ? current : highest, null);
  return {count: worst?.count ?? "-", name: worst?.name || ""};
}

function getStandardEliteTypeStats() {
  const standardRecords = getGameRecords("常規採購", "oldToNew");

  const eliteRecords = standardRecords.filter(record => {
    return record.rarity === "橙色";
  });

  const characterCount = eliteRecords.filter(record => {
    return record.type === "人形" || record.type === "角色";
  }).length;

  const weaponCount = eliteRecords.filter(record => {
    return record.type && record.type.includes("武器");
  }).length;

  return {
    characterCount,
    weaponCount
  };
}

let overviewActivityMetric = "pulls";
let overviewActivityMonth = null;

function renderOverviewMonthlyActivity() {
  const container = document.getElementById("overviewMonthlyActivity");
  const breakdown = document.getElementById("overviewActivityBreakdown");
  if (!container || !breakdown) return;
  const stats = window.gf2OverviewStats;
  const metric = overviewActivityMetric;
  const {months,excludedPulls} = stats.computeMonthlyActivity(records, getRecordPullCount);
  const unit = metric === "pulls" ? "抽" : "次";
  const formatValue = value => `${value.toLocaleString()} ${unit}`;
  document.querySelectorAll("[data-activity-metric]").forEach(button => {
    const active = button.dataset.activityMetric === metric;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  document.getElementById("overviewActivityRange").textContent = months.length
    ? `${months[0].month} ～ ${months.at(-1).month}｜一般招募` : "依逐筆招募紀錄整理";
  document.getElementById("overviewActivityNote").textContent = excludedPulls
    ? `另有 ${excludedPulls.toLocaleString()} 抽摘要或無日期紀錄，仍計入帳號總覽。`
    : "";
  breakdown.hidden = !months.length;
  if (!months.length) {
    container.innerHTML = '<div class="activity-empty">尚無含日期的逐筆招募紀錄</div>';
    return;
  }
  const max = Math.max(1, ...months.map(month => month[metric]));
  const minimumStep = Math.max(1, Math.ceil(max / 4));
  const magnitude = 10 ** Math.floor(Math.log10(minimumStep));
  const step = Math.ceil([1,2,2.5,4,5,10].find(factor => factor * magnitude >= minimumStep) * magnitude);
  const axisMax = step * 4;
  const ticks = [4,3,2,1,0].map(index => `<span>${(index * step).toLocaleString()}</span>`).join("");
  const coloredMonths = months.map(month => ({
    ...month,
    groups:stats.MONTHLY_ACTIVITY_GROUPS.map(group => {
      const values = group.sources.map(source => month.pools[source]?.[metric] || 0);
      return {...group, values, total:values.reduce((sum,value)=>sum+value,0)};
    })
  }));
  container.innerHTML = `<div class="activity-axis-unit">${unit}</div><div class="activity-plot"><div class="activity-y-axis" aria-hidden="true">${ticks}</div>
    <div class="activity-bars" style="--month-count:${months.length}">${coloredMonths.map(month => {
      const total = month[metric];
      const height = (total / axisMax * 100).toFixed(3);
      const segments = month.groups.filter(group => group.total > 0).map(group =>
        `<i class="activity-pool-${group.key}" style="height:${group.total / total * 100}%" data-pool-count="${group.total}"></i>`).join("");
      const label = [month.month, `合計 ${formatValue(total)}`,
        ...month.groups.map(group=>`${group.label} ${formatValue(group.total)}`)].join("｜");
      return `<button type="button" class="activity-month" aria-label="${label}" title="${label}" aria-pressed="false"><span class="activity-track" aria-hidden="true"><span class="activity-stack" style="height:${height}%">${segments}</span>${total ? `<b style="bottom:calc(${height}% + 4px)">${total.toLocaleString()}</b>` : ""}</span><small>${month.month.slice(2).replace("-","/")}</small></button>`;
    }).join("")}</div></div>`;
  const buttons = [...container.querySelectorAll(".activity-month")];
  function showMonth(index) {
    const month = coloredMonths[index];
    overviewActivityMonth = month.month;
    buttons.forEach((button,i)=>button.setAttribute("aria-pressed", String(index === i)));
    breakdown.innerHTML = `<strong>${month.month}｜合計 ${formatValue(month[metric])}</strong>
      <div class="activity-pool-legend">${month.groups.map(group => {
        const detail = group.sources.map((source,i)=>`${source} ${formatValue(group.values[i])}`).join("、");
        return `<div title="${detail}"><i class="activity-pool-${group.key}" aria-hidden="true"></i><span>${group.label}</span><b>${formatValue(group.total)}</b></div>`;
      }).join("")}</div>`;
  }
  buttons.forEach((button,index)=>{
    button.addEventListener("click",()=>showMonth(index));
    button.addEventListener("focus",()=>showMonth(index));
    button.addEventListener("pointerenter",()=>showMonth(index));
  });
  const selected = coloredMonths.findIndex(month => month.month === overviewActivityMonth);
  showMonth(selected < 0 ? coloredMonths.length - 1 : selected);
}

function renderOverviewRecentElites() {
  const container = document.getElementById("overviewRecentElites");
  if (!container) return;
  const stats = window.gf2OverviewStats;
  const latest = getGameRecords(null, "newToOld").filter(record => !record.summaryOnly && record.rarity === "橙色" &&
    stats.GENERAL_RECRUITMENT_POOLS.has(record.source) && stats.recruitmentMonth(record.time) !== null).slice(0,6);
  if (!latest.length) {
    container.innerHTML = '<div class="activity-empty">尚無含日期的菁英獲取紀錄</div>';
    return;
  }
  const events = new Map([...new Set(latest.map(record => record.source))].flatMap(source =>
    getOrangeHistory(source).history.map(event => [event.eventId,event])));
  container.innerHTML = latest.map(record => {
    const event = events.get(createRecordId(record));
    if (!event) return "";
    const visual = getRecruitmentEventVisual(event);
    const status = upStatusLabel(event);
    const statusClass = upStatusClass(event);
    return `<button type="button" class="overview-recent-event" data-overview-pool="${escapeHtml(record.source)}" data-overview-event="${escapeHtml(event.eventId)}" aria-label="查看 ${escapeHtml(event.name)} ${escapeHtml(event.time)} 獲取詳情">
      <span class="overview-recent-art ${visual.kind === "weapon" ? "is-weapon" : "is-character"}">${renderVisualArt(visual.path, "event-art", event.name)}</span>
      <span class="overview-recent-copy"><strong>${escapeHtml(event.name)}</strong><small>${escapeHtml(record.source)} · ${escapeHtml(event.time)}</small></span>
      <span class="overview-recent-cost"><b title="菁英獲取間隔${event.initialCostUnverified ? "（依現有紀錄）" : ""}">${event.count} 抽</b><small class="${statusClass}" title="${escapeHtml(status)}">${escapeHtml(status)}</small></span>
    </button>`;
  }).join("");
}

function renderStats() {
  const target = getPoolStats("定向採購");
  const weapon = getPoolStats("軍備提升");
  const standard = getPoolStats("常規採購");
  const selectChar = getPoolStats("自選人形");
  const selectWeapon = getPoolStats("自選武器");

  const targetUpStats = getUpRateStats("定向採購");
  const weaponUpStats = getUpRateStats("軍備提升");
  const selectCharUpStats = getUpRateStats("自選人形");
  const selectWeaponUpStats = getUpRateStats("自選武器");

  const targetAdvanced = getAdvancedStats("定向採購");
  const weaponAdvanced = getAdvancedStats("軍備提升");
  const standardAdvanced = getAdvancedStats("常規採購");
  const selectCharAdvanced = getAdvancedStats("自選人形");
  const selectWeaponAdvanced = getAdvancedStats("自選武器");

  const targetWorstWithOffRate = getWorstWithOffRate("定向採購");
  const weaponWorstWithOffRate = getWorstWithOffRate("軍備提升");
  const selectCharWorstWithOffRate = getWorstWithOffRate("自選人形");
  const selectWeaponWorstWithOffRate = getWorstWithOffRate("自選武器");
  const upCosts = {
    target: getPoolUpCost("定向採購"), weapon: getPoolUpCost("軍備提升"),
    selectChar: getPoolUpCost("自選人形"), selectWeapon: getPoolUpCost("自選武器")
  };


  const standardEliteTypeStats = getStandardEliteTypeStats();
  const overviewStats = window.gf2OverviewStats;
  const summary = overviewStats.computeOverviewSummary(records, getRecordPullCount, getUpClassification);
  document.getElementById("overviewEmptyState")?.classList.toggle("hidden", summary.totalPulls > 0);
  const overallUpCost = overviewStats.combineCompletedUpCosts(Object.values(upCosts));

  document.getElementById("overallTotal").textContent = summary.totalPulls.toLocaleString();
  document.getElementById("overallOrange").textContent = summary.eliteCount.toLocaleString();
  document.getElementById("overallAverage").textContent = summary.eliteAverage === null
    ? "—" : `${summary.eliteAverage.toFixed(1)} 抽`;
  document.getElementById("overallUpAverage").textContent = overallUpCost.average === null
    ? "—" : `${overallUpCost.average.toFixed(1)} 抽`;
  document.getElementById("overallAverageDetail").textContent = overallUpCost.knownUpCount
    ? `已計入 ${overallUpCost.upCount} 次 UP 人形及武器${overallUpCost.knownUpCount > overallUpCost.upCount ? `｜${overallUpCost.knownUpCount - overallUpCost.upCount} 次抽數未知` : ""}`
    : "尚無可計算的 UP 抽數";
  document.getElementById("overallUpRate").textContent = summary.upRate === null
    ? "—" : `${(summary.upRate * 100).toFixed(1)}%`;
  document.getElementById("overallUpDetail").textContent = summary.upRate === null && !summary.unknownCount
    ? "尚無資料" : `${summary.upCount} UP / ${summary.offRateCount} 歪${upOutcomeNote(summary)}`;

  document.getElementById("targetTotal").textContent = `${target.total} 抽`;
  document.getElementById("targetOrange").textContent = getEliteRateText(target);
  document.getElementById("targetAverage").textContent = formatAverageValue(targetAdvanced.average);
  document.getElementById("targetUpAverage").textContent = formatAverageValue(upCosts.target.average);
  document.getElementById("targetUpRate").textContent = targetUpStats.eliteCount ? targetUpStats.upRate : "-";
  document.getElementById("targetUpSummary").textContent = targetUpStats.eliteCount ? `${targetUpStats.upCount}／${targetUpStats.offRateCount}${upOutcomeNote(targetUpStats)}` : "-";
  document.getElementById("targetBest").textContent =
    formatPullWithName(targetAdvanced.best, targetAdvanced.bestName);
  document.getElementById("targetWorst").textContent =
    formatPullWithName(targetAdvanced.worst, targetAdvanced.worstName);
  document.getElementById("targetWorstWithOffRate").textContent =
    formatPullWithName(
      targetWorstWithOffRate.count,
      targetWorstWithOffRate.name
    );

  document.getElementById("weaponTotal").textContent = `${weapon.total} 抽`;
  document.getElementById("weaponOrange").textContent = getEliteRateText(weapon);
  document.getElementById("weaponAverage").textContent = formatAverageValue(weaponAdvanced.average);
  document.getElementById("weaponUpAverage").textContent = formatAverageValue(upCosts.weapon.average);
  document.getElementById("weaponUpRate").textContent = weaponUpStats.eliteCount ? weaponUpStats.upRate : "-";
  document.getElementById("weaponUpSummary").textContent = weaponUpStats.eliteCount ? `${weaponUpStats.upCount}／${weaponUpStats.offRateCount}${upOutcomeNote(weaponUpStats)}` : "-";
  document.getElementById("weaponBest").textContent =
    formatPullWithName(weaponAdvanced.best, weaponAdvanced.bestName);
  document.getElementById("weaponWorst").textContent =
    formatPullWithName(weaponAdvanced.worst, weaponAdvanced.worstName);
  document.getElementById("weaponWorstWithOffRate").textContent =
    formatPullWithName(
      weaponWorstWithOffRate.count,
      weaponWorstWithOffRate.name
    );

  document.getElementById("standardTotal").textContent = `${standard.total} 抽`;
  document.getElementById("standardOrange").textContent =
    getEliteRateText(standard);
  document.getElementById("standardEliteCharacter").textContent =
    standardEliteTypeStats.characterCount;
  document.getElementById("standardEliteWeapon").textContent =
    standardEliteTypeStats.weaponCount;
  document.getElementById("standardAverage").textContent = formatAverageValue(standardAdvanced.average);
  document.getElementById("standardBest").textContent =
    formatPullWithName(standardAdvanced.best, standardAdvanced.bestName);
  document.getElementById("standardWorst").textContent =
    formatPullWithName(standardAdvanced.worst, standardAdvanced.worstName);

  document.getElementById("selectCharTotal").textContent = `${selectChar.total} 抽`;
  document.getElementById("selectCharOrange").textContent = getEliteRateText(selectChar);
  document.getElementById("selectCharAverage").textContent = formatAverageValue(selectCharAdvanced.average);
  document.getElementById("selectCharUpAverage").textContent = formatAverageValue(upCosts.selectChar.average);
  document.getElementById("selectCharUpRate").textContent = selectCharUpStats.eliteCount ? selectCharUpStats.upRate : "-";
  document.getElementById("selectCharUpSummary").textContent = selectCharUpStats.eliteCount ? `${selectCharUpStats.upCount}／${selectCharUpStats.offRateCount}${upOutcomeNote(selectCharUpStats)}` : "-";
  document.getElementById("selectCharBest").textContent =
    formatPullWithName(selectCharAdvanced.best, selectCharAdvanced.bestName);
  document.getElementById("selectCharWorst").textContent =
    formatPullWithName(selectCharAdvanced.worst, selectCharAdvanced.worstName);
  document.getElementById("selectCharWorstWithOffRate").textContent =
    formatPullWithName(
      selectCharWorstWithOffRate.count,
      selectCharWorstWithOffRate.name
    );

  document.getElementById("selectWeaponTotal").textContent = `${selectWeapon.total} 抽`;
  document.getElementById("selectWeaponOrange").textContent = getEliteRateText(selectWeapon);
  document.getElementById("selectWeaponAverage").textContent = formatAverageValue(selectWeaponAdvanced.average);
  document.getElementById("selectWeaponUpAverage").textContent = formatAverageValue(upCosts.selectWeapon.average);
  document.getElementById("selectWeaponUpRate").textContent = selectWeaponUpStats.eliteCount ? selectWeaponUpStats.upRate : "-";
  document.getElementById("selectWeaponUpSummary").textContent = selectWeaponUpStats.eliteCount ? `${selectWeaponUpStats.upCount}／${selectWeaponUpStats.offRateCount}${upOutcomeNote(selectWeaponUpStats)}` : "-";
  document.getElementById("selectWeaponBest").textContent =
    formatPullWithName(selectWeaponAdvanced.best, selectWeaponAdvanced.bestName);
  document.getElementById("selectWeaponWorst").textContent =
    formatPullWithName(selectWeaponAdvanced.worst, selectWeaponAdvanced.worstName);
  document.getElementById("selectWeaponWorstWithOffRate").textContent =
    formatPullWithName(
      selectWeaponWorstWithOffRate.count,
      selectWeaponWorstWithOffRate.name
    );
  applyOverviewMetricColors();
  renderOverviewMonthlyActivity();
  renderOverviewRecentElites();
}

function renderOrangeHistoryBlock(elementId, poolName) {
  const container = document.getElementById(elementId);
  if (!container) return;
  const result = getOrangeHistory(poolName);
  const poolStats = getPoolStats(poolName);
  const advancedStats = getAdvancedStats(poolName);
  const upStats = getUpRateStats(poolName);
  const isStandardPool = poolName === "常規採購";

  container.innerHTML = "";

  const summary = document.createElement("div");
  summary.className = "history-summary";
  summary.innerHTML = `
    <div class="history-summary-primary">
      <span>目前墊抽</span>
      <strong>${result.currentPity}<small> 抽</small></strong>
    </div>
    <div class="history-summary-metrics">
      <div><span>總抽數</span><strong>${poolStats.total.toLocaleString()}</strong></div>
      <div><span>菁英機率</span><strong>${poolStats.total ? ((poolStats.elite / poolStats.total) * 100).toFixed(1) + "%" : "-"}</strong><small>${poolStats.elite} 位菁英</small></div>
      <div><span>平均菁英抽數</span><strong>${advancedStats.average === "-" ? "-" : advancedStats.average + " 抽"}</strong><small>不含目前墊抽</small></div>
      <div><span>UP 率</span><strong>${isStandardPool ? "不適用" : upStats.upRate}</strong><small>${isStandardPool ? "常駐池無 UP" : `${upStats.upCount} UP／${upStats.offRateCount} 歪${upOutcomeNote(upStats)}`}</small></div>
    </div>
  `;
  container.appendChild(summary);

  const timeline = document.createElement("div");
  timeline.className = "orange-timeline";

  const current = document.createElement("div");
  current.className = "timeline-item timeline-current";
  current.innerHTML = `
    <span class="timeline-pulls">${result.currentPity} 抽</span>
    <span class="timeline-name">目前墊池</span>
  `;
  timeline.appendChild(current);

  if (result.history.length === 0) {
    container.appendChild(timeline);
    return;
  }

  const displayHistory = [...result.history].reverse();

  displayHistory.forEach((item, index) => {
    const div = document.createElement("div");
    div.className = "timeline-item";

    if (index === 0) {
      div.classList.add("timeline-latest");
    }

    if (index === 0 && result.currentPity === 0) {
      div.classList.add("timeline-current");
    }

    const offRateText = item.upStatus === "not-applicable" ? "" :
      `<span class="off-rate-label">${escapeHtml(upStatusLabel(item))}</span>`;

    div.innerHTML = `
      <span class="timeline-pulls">${item.count} 抽</span>
      <span class="timeline-name">${escapeHtml(item.name)}</span>
      ${offRateText}
      <span class="timeline-time">${escapeHtml(item.time)}</span>
    `;

    timeline.appendChild(div);
  });

  container.appendChild(timeline);
}

function renderOrangeHistory() {
  renderOrangeHistoryBlock("targetOrangeHistory", "定向採購");
  renderOrangeHistoryBlock("weaponOrangeHistory", "軍備提升");
  renderOrangeHistoryBlock("standardOrangeHistory", "常規採購");
  const selectCharBlock = document.getElementById("selectCharOrangeHistory");
  if (selectCharBlock) {
    renderOrangeHistoryBlock("selectCharOrangeHistory", "自選人形");
  }

  const selectWeaponBlock = document.getElementById("selectWeaponOrangeHistory");
  if (selectWeaponBlock) {
    renderOrangeHistoryBlock("selectWeaponOrangeHistory", "自選武器");
  }
  renderRecruitmentAnalysis();
}

function getMaxConsecutiveUp(poolName) {
  let max = 0;
  for (const group of getPityGroups(poolName)) {
    let current = 0;
    for (const record of group) {
      if (record.rarity !== "橙色") continue;
      if (getUpClassification(record).status !== "up") current = 0;
      else max = Math.max(max, ++current);
    }
  }
  return max;
}

function getMaxConsecutiveOffRate(poolName) {
  let max = 0;
  for (const group of getPityGroups(poolName)) {
    let current = 0;
    let guaranteed = false;
    for (const record of group) {
      if (record.rarity !== "橙色") continue;
      const {status} = getUpClassification(record);
      if (status === "unknown") {
        current = 0;
        guaranteed = false;
      } else if (status === "off") {
        max = Math.max(max, ++current);
        guaranteed = true;
      } else if (status === "up") {
        if (guaranteed) guaranteed = false;
        else current = 0;
      }
    }
  }
  return max;
}

function getEggText(count) {
  switch (count) {
    case 0: return "0";
    case 1: return "單菁英";
    case 2: return "初入歐洲 雙菁英";
    case 3: return "歐氣爆發 三菁英";
    case 4: return "歐皇降臨 四菁英";
    case 5: return "歐洲之神 五菁英";
    case 6: return "命運之子 六菁英";
    default: return `工程師別裝了 ${count} 菁英`;
  }
}

function confirmedTenPulls(source) {
  const groups = new Map();
  for (const row of getGameRecords(source)) {
    const time = window.gf2PoolResolver.timestamp(row);
    if (row.summaryOnly || row.manual || time == null) continue;
    const key = JSON.stringify([getPeriodKey(row), row.poolId, time]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.values()].filter(group => group.length === 10);
}

function getMaxEliteInBatch(poolName) {
  const batches = confirmedTenPulls(poolName);
  let maxElite = 0;
  let maxNames = [];

  for (const group of batches) {
    const eliteRecords = group.filter(record => {
      return record.rarity === "橙色";
    });

    if (eliteRecords.length > maxElite) {
      maxElite = eliteRecords.length;
      maxNames = eliteRecords.map(record => record.name);
    }
  }

  return {
    count: maxElite,
    text: getEggText(maxElite),
    names: maxNames
  };
}

function formatEliteBatch(record) {
  if (record.count <= 1) {
    return "時機未到";
  }

  return `
    <div class="elite-title">${record.text}</div>
    <div class="elite-names">${escapeHtml(record.names.join("、"))}</div>
  `;
}

function renderSpecialRecords() {
  const targetMaxUpStreak = getMaxConsecutiveUp("定向採購");
  const weaponMaxUpStreak = getMaxConsecutiveUp("軍備提升");
  const selectCharMaxUpStreak = getMaxConsecutiveUp("自選人形");
  const selectWeaponMaxUpStreak = getMaxConsecutiveUp("自選武器");
  const targetMaxOffStreak = getMaxConsecutiveOffRate("定向採購");
  const weaponMaxOffStreak = getMaxConsecutiveOffRate("軍備提升");
  const selectCharMaxOffStreak = getMaxConsecutiveOffRate("自選人形");
  const selectWeaponMaxOffStreak = getMaxConsecutiveOffRate("自選武器");

  const targetMaxEliteBatch = getMaxEliteInBatch("定向採購");
  const weaponMaxEliteBatch = getMaxEliteInBatch("軍備提升");
  const standardMaxEliteBatch = getMaxEliteInBatch("常規採購");
  const selectCharMaxEliteBatch = getMaxEliteInBatch("自選人形");
  const selectWeaponMaxEliteBatch = getMaxEliteInBatch("自選武器");

  document.getElementById("targetMaxUpStreak").textContent =
    targetMaxUpStreak > 0 ? `${targetMaxUpStreak} 次` : "-";

  document.getElementById("weaponMaxUpStreak").textContent =
    weaponMaxUpStreak > 0 ? `${weaponMaxUpStreak} 次` : "-";

  document.getElementById("targetMaxOffStreak").textContent =
    targetMaxOffStreak > 0 ? `${targetMaxOffStreak} 次` : "-";

  document.getElementById("weaponMaxOffStreak").textContent =
    weaponMaxOffStreak > 0 ? `${weaponMaxOffStreak} 次` : "-";

  document.getElementById("targetMaxEliteBatch").innerHTML =
    formatEliteBatch(targetMaxEliteBatch);

  document.getElementById("weaponMaxEliteBatch").innerHTML =
    formatEliteBatch(weaponMaxEliteBatch);

  document.getElementById("standardMaxEliteBatch").innerHTML =
    formatEliteBatch(standardMaxEliteBatch);

  document.getElementById("selectCharMaxUpStreak").textContent =
    selectCharMaxUpStreak > 0 ? `${selectCharMaxUpStreak} 次` : "-";

  document.getElementById("selectWeaponMaxUpStreak").textContent =
    selectWeaponMaxUpStreak > 0 ? `${selectWeaponMaxUpStreak} 次` : "-";

  document.getElementById("selectCharMaxOffStreak").textContent =
    selectCharMaxOffStreak > 0 ? `${selectCharMaxOffStreak} 次` : "-";

  document.getElementById("selectWeaponMaxOffStreak").textContent =
    selectWeaponMaxOffStreak > 0 ? `${selectWeaponMaxOffStreak} 次` : "-";

  document.getElementById("selectCharMaxEliteBatch").innerHTML =
    formatEliteBatch(selectCharMaxEliteBatch);

  document.getElementById("selectWeaponMaxEliteBatch").innerHTML =
    formatEliteBatch(selectWeaponMaxEliteBatch);

  renderSpecialHighlights();
  renderMilestoneRecords();
  renderSpecialRankings();
  window.specialRecords?.render();
}

function renderSpecialHighlights() {
  const container = document.getElementById("specialHighlights");
  if (!container) return;

  const poolNames = ["定向採購", "軍備提升", "常規採購", "自選人形", "自選武器"];
  const eliteResults = poolNames.flatMap(poolName =>
    getOrangeHistory(poolName).history.map(item => ({ ...item, poolName }))
  );
  const instantCount = eliteResults.filter(item => item.count === 1).length;
  const miracleCount = eliteResults.filter(item => item.count <= 10).length;
  const clutchCount = eliteResults.filter(item => item.count >= 60).length;
  const visitorCounts = new Map();
  eliteResults.forEach(item => visitorCounts.set(item.name, (visitorCounts.get(item.name) || 0) + 1));
  const favoriteVisitor = [...visitorCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-Hant"))[0];

  const cards = [
    ["一發入魂", `${instantCount} 次`, "第 1 抽直接出現", "01", "luck"],
    ["十抽奇蹟", `${miracleCount} 次`, "10 抽內迎來菁英", "10", "luck"],
    ["驚險壓線", `${clutchCount} 次`, "第 60 抽後才報到", "60+", "pity"],
    ["最常來訪", favoriteVisitor ? favoriteVisitor[0] : "尚無紀錄", favoriteVisitor ? `共相遇 ${favoriteVisitor[1]} 次` : "等待第一次相遇", "VIP", "visitor"]
  ];

  container.innerHTML = cards.map(([title, value, note, code, tone]) => `
    <article class="highlight-card highlight-${tone}">
      <span class="highlight-code">${code}</span>
      <small>${title}</small>
      <strong>${escapeHtml(value)}</strong>
      <p>${note}</p>
    </article>
  `).join("");
}

function renderRankingCard(title, subtitle, rows, valueFormatter, tone) {
  const body = rows.length > 0
    ? rows.map((row, index) => `
      <li>
        <span class="ranking-position">${index + 1}</span>
        <div><strong>${escapeHtml(row.name)}</strong><small>${escapeHtml(row.detail || "")}</small></div>
        <b>${escapeHtml(valueFormatter(row))}</b>
      </li>`).join("")
    : `<li class="ranking-empty">尚無足夠紀錄</li>`;

  return `<article class="ranking-card ranking-${tone}">
    <header><div><h3>${title}</h3><small>${subtitle}</small></div><span>TOP 5</span></header>
    <ol>${body}</ol>
  </article>`;
}

function getUpJourneyHistory(poolName) {
  return getUpJourneys(poolName).filter(journey => journey.count !== null).map(journey => ({
    ...journey,
    detail: `${poolName}｜${journey.offRateCount > 0 ? `含 ${journey.offRateCount} 次抽歪` : "未抽歪"}`
  }));
}

function renderSpecialRankings() {
  const container = document.getElementById("specialRankings");
  if (!container) return;

  const offRateCounts = new Map();
  ["定向採購", "軍備提升", "自選人形", "自選武器"].forEach(poolName => {
    getGameRecords(poolName, "oldToNew")
      .filter(record => !record.summaryOnly && isOffRateRecord(record) === true)
      .forEach(record => {
        const key = `${poolName}\u0000${record.name}`;
        const current = offRateCounts.get(key) || { name: record.name, detail: poolName, count: 0 };
        current.count++;
        offRateCounts.set(key, current);
      });
  });
  const offRateRanking = [...offRateCounts.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-Hant"))
    .slice(0, 5);

  const investmentRanking = getCombinedLoadoutStats()
    .filter(item => item.currentTotalPulls > 0 && !item.character.unknownCostCount && !item.signature?.unknownCostCount)
    .map(item => {
      const vertebra = Math.max(0, Math.min(6, item.character.upCount - 1));
      const tuning = Math.max(0, Math.min(6, item.signature?.upCount || 0));
      return {
        name: item.character.name,
        detail: `${vertebra} 椎＋專武調校 ${tuning} 等`,
        count: item.currentTotalPulls
      };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  container.innerHTML = [
    renderRankingCard("常駐之緣", "含定向、軍備與自選池的常駐來訪", offRateRanking, row => `${row.count} 次`, "off"),
    renderRankingCard("真愛投入榜", "人形與專武已獲取 UP 的已知成本", investmentRanking, row => `${row.count} 抽`, "visitor")
  ].join("");
}

function formatMilestoneRecord(item, pullKey) {
  if (!item) return "尚無完成紀錄";
  return `${item.character.name}＋${item.signatureName}　${item[pullKey]} 抽`;
}

function renderMilestoneRecords() {
  const combinedStats = getCombinedLoadoutStats();
  const sixPlusOne = combinedStats
    .filter(item => item.completed && Number.isFinite(item.sixPlusOnePulls))
    .sort((a, b) => a.sixPlusOnePulls - b.sixPlusOnePulls);
  const sixPlusSix = combinedStats
    .filter(item => item.sixPlusSixCompleted && Number.isFinite(item.sixPlusSixPulls))
    .sort((a, b) => a.sixPlusSixPulls - b.sixPlusSixPulls);

  for (const [suffix, items, costKey] of [["SixPlusOne",sixPlusOne,"sixPlusOnePulls"],["SixPlusSix",sixPlusSix,"sixPlusSixPulls"]]) {
    const single = items.length === 1;
    document.getElementById(`best${suffix}Label`).textContent = single ? "完成紀錄" : "最歐";
    document.getElementById(`worst${suffix}Label`).textContent = single ? "比較" : "最非";
    document.getElementById(`best${suffix}`).textContent = formatMilestoneRecord(items[0], costKey);
    document.getElementById(`worst${suffix}`).textContent = single ? "僅 1 筆完成紀錄" : formatMilestoneRecord(items.at(-1), costKey);
  }
}
async function loadRecords() {
  const snapshotPromise=window.gf2API.loadAccountSnapshot?.();
  const calendarPromise = window.gf2API.loadPoolCatalog?.().catch(error => {
    console.error("讀取卡池一覽失敗：", error);
    return poolCatalogData;
  });
  const itemMapPromise = typeof window.gf2API.loadItemMap === "function"
    ? window.gf2API.loadItemMap().catch(error => {
        console.error("讀取道具資料表失敗：", error);
        return {};
      })
    : Promise.resolve({});
  const signatureMapPromise = typeof window.gf2API.loadSignatureMap === "function"
    ? window.gf2API.loadSignatureMap().catch(error => {
        console.error("讀取專武對照表失敗：", error);
        return {};
      })
    : Promise.resolve({});
  const characterArtMapPromise = typeof window.gf2API.loadCharacterArtMap === "function"
    ? window.gf2API.loadCharacterArtMap().catch(error => {
        console.error("讀取角色美術對照表失敗：", error);
        return { roles: {}, wallpapers: {} };
      })
    : Promise.resolve({ roles: {}, wallpapers: {} });
  const weaponArtMapPromise = typeof window.gf2API.loadWeaponArtMap === "function"
    ? window.gf2API.loadWeaponArtMap().catch(error => {
        console.error("讀取專武美術對照表失敗：", error);
        return { weapons: {} };
      })
    : Promise.resolve({ weapons: {} });
  const outfitPoolMapPromise = typeof window.gf2API.loadOutfitPoolMap === "function"
    ? window.gf2API.loadOutfitPoolMap().catch(error => {
        console.error("讀取服裝池對照表失敗：", error);
        return { pools: {} };
      })
    : Promise.resolve({ pools: {} });
  const poolMapPromise = snapshotPromise ? snapshotPromise.then(snapshot=>snapshot.poolMap) : typeof window.gf2API.loadPoolMap === "function"
    ? window.gf2API.loadPoolMap().catch(error => {
        console.error("讀取卡池對照表失敗：", error);
        return { pools: [] };
      })
    : Promise.resolve({ pools: [] });

  [rawRecords, externalAcquisitions, itemMap, signatureMap, characterArtMap, weaponArtMap, outfitPoolMap, poolMap, poolCatalogData] = await Promise.all([
    snapshotPromise ? snapshotPromise.then(snapshot=>snapshot.records) : window.gf2API.loadRecords(),
    snapshotPromise ? snapshotPromise.then(snapshot=>snapshot.externalAcquisitions) : window.gf2API.loadExternalAcquisitions(),
    itemMapPromise,
    signatureMapPromise,
    characterArtMapPromise,
    weaponArtMapPromise,
    outfitPoolMapPromise,
    poolMapPromise,
    calendarPromise
  ]);
  if(snapshotPromise){
    const snapshot=await snapshotPromise;
    if(accountContext?.accountId!==snapshot.accountId || accountContext?.revision!==snapshot.revision) hideSyncIdentityActions();
    if(accountContext?.accountId!==snapshot.accountId){
      pendingRecordFocusId=null;
      overviewActivityMonth=null;
      recruitmentAnalysisState.selectedEventId=null;
      recruitmentAnalysisState.selectedPeriodKey=null;
      recruitmentAnalysisState.elitePeriodKey=null;
      clearSyncProgressHideTimer();
      document.getElementById("syncProgress").classList.add("hidden");
    }
    closeDetailDrawer();
    accountContext={accountId:snapshot.accountId,revision:snapshot.revision};
    accountInfo=snapshot.account;
  }
  if (!Array.isArray(externalAcquisitions)) externalAcquisitions = [];
  if (!Array.isArray(rawRecords)) rawRecords = [];
  poolMap = window.gf2PoolResolver.withMainlandFallback(poolMap, poolCatalogData, itemMap);
  rebuildRecordViews();

  refreshCatalogModel();
  refreshRecordPages();
}

async function loadConfigToUI() {
  const config = await window.gf2API.loadConfig();

  const gachaUrlInput = document.getElementById("gachaUrlInput");
  const accessTokenInput = document.getElementById("accessTokenInput");
  const configStatus = document.getElementById("configStatus");

  gachaUrlInput.value = "";
  accessTokenInput.value = "";
  accessTokenInput.type = "password";
  accessTokenInput.placeholder = "Authorization / AccessToken";

  if (config.gachaUrl) {
    gachaUrlInput.value = config.gachaUrl;
  }

  if (config.hasAccessToken) {
    accessTokenInput.value = "";
    accessTokenInput.type = "password";
    accessTokenInput.placeholder = "已儲存 Authorization；需更新時重新貼上";
  }

  if (config.gachaUrl && config.hasAccessToken) {
    configStatus.textContent = config.verificationRequired?"同步資訊已更新，下次同步將核對帳號。":"已儲存同步資訊，可直接更新資料。";
  } else if (config.gachaUrl) {
    configStatus.textContent = "已儲存 gachaUrl，尚未儲存 Authorization。";
  } else {
    configStatus.textContent = "尚未設定同步資訊。";
  }
}

const accountPreferenceKeys = {
  plan: id => "gf2.recruitment-plan.v1." + id,
  special: id => "gf2.special.v1." + id
};

function updateAccountPreferences(oldId, nextId) {
  if (oldId === nextId) return;
  try {
    for (const key of Object.values(accountPreferenceKeys)) {
      const value = localStorage.getItem(key(oldId));
      if (nextId) {
        if (value === null) localStorage.removeItem(key(nextId));
        else localStorage.setItem(key(nextId), value);
      }
      localStorage.removeItem(key(oldId));
    }
  } catch {
    showToast("帳號已更新，請確認抽卡計畫並檢查本機儲存空間。", "error", 5000);
  }
}

async function refreshAccountSwitcher() {
  const state = await window.gf2API.listAccounts();
  const active = state.accounts.find(account => account.id === state.activeAccountId) || state.accounts[0];
  const label = document.getElementById("activeAccountLabel");
  const meta = document.getElementById("activeAccountMeta");
  if (active) {
    label.textContent = active.name || active.uid;
    label.title = label.textContent;
    meta.textContent = `${active.server} · ${active.uid}`;
    meta.title = meta.textContent;
  }

  const list = document.getElementById("accountList");
  list.innerHTML = "";
  state.accounts.forEach(account => {
    const item = document.createElement("article");
    item.className = `account-list-item${account.id === state.activeAccountId ? " active" : ""}`;
    item.innerHTML = `<button class="account-select-action"><span><strong>${escapeHtml(account.name || account.uid)}</strong><small>${escapeHtml(account.server)} · UID ${escapeHtml(account.uid)} · ${account.recordCount.toLocaleString()} 筆</small></span><b>${account.id === state.activeAccountId ? "使用中" : "切換 ›"}</b></button><div class="account-item-actions"><button class="account-edit-btn">編輯</button><button class="account-delete-btn">移除</button></div>`;
    item.querySelector(".account-select-action").addEventListener("click", () => runAccountOperation(async () => {
      if (account.id === state.activeAccountId) return;
      await window.gf2API.switchAccount(account.id);
      currentRecordPage = 1;
      currentPoolFilter = "全部";
      document.getElementById("recordPoolFilter").value = "全部";
      await loadRecords();
      await loadConfigToUI();
      await refreshAccountSwitcher();
      closeAccountModal();
    }));
    item.querySelector(".account-edit-btn").addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      openAccountEditModal(account);
    });
    item.querySelector(".account-delete-btn").addEventListener("click", () => runAccountOperation(async () => {
      if (state.accounts.length <= 1) {
        alert("至少需要保留一個帳號。");
        return;
      }
      const confirmed = confirm(`確定要移除帳號「${account.name || account.uid}」嗎？\n\n將刪除該帳號的 ${account.recordCount.toLocaleString()} 筆紀錄與同步設定。\n\n若要保留資料，請先取消、切換至此帳號，再使用「匯出 JSON」。`);
      if (!confirmed || !await confirmAccountRemoval(account)) return;
      try {
        const result = await window.gf2API.deleteAccount(account.id);
        updateAccountPreferences(account.id);
        if (result.activeChanged) {
          currentRecordPage = 1;
          currentPoolFilter = "全部";
          document.getElementById("recordPoolFilter").value = "全部";
          await loadRecords();
          await loadConfigToUI();
        }
        await refreshAccountSwitcher();
        resetAccountEditor();
        document.getElementById("accountEditorStatus").textContent = "帳號已移除。";
      } catch (error) {
        alert(`移除帳號失敗：${error.message}`);
      }
    }));
    list.appendChild(item);
  });
}

function confirmAccountRemoval(account) {
  const dialog = document.getElementById("accountRemovalDialog");
  document.getElementById("accountRemovalName").textContent =
    `${account.name || account.uid}｜${account.server} · UID ${account.uid}`;
  dialog.returnValue = "cancel";
  return new Promise(resolve => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "remove"), {once:true});
    dialog.showModal();
    document.getElementById("cancelAccountRemovalBtn").focus();
  });
}

function openAccountModal(trigger) {
  openAppOverlay("accountModal", trigger);
  resetAccountEditor(false, false);
  (document.querySelector(".account-list-item.active .account-select-action") || document.getElementById("accountUidInput")).focus({preventScroll:true});
}

function openAccountEditModal(account) {
  editingAccountId = account.id;
  const serverInput = document.getElementById("editAccountServerInput");
  const hasServer = [...serverInput.options].some(option => option.value === account.server);
  if (!hasServer) serverInput.add(new Option(account.server, account.server));
  serverInput.value = account.server;
  document.getElementById("editAccountUidInput").value = account.uid;
  document.getElementById("editAccountNameInput").value = account.name || "";
  openAppOverlay("accountEditModal");
  setTimeout(() => {
    if (overlayStack.at(-1)?.shell.id !== "accountEditModal") return;
    const input = document.getElementById("editAccountUidInput");
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, 30);
}

function closeAccountEditModal() {
  editingAccountId = null;
  closeAppOverlay("accountEditModal");
}

function resetAccountEditor(clearValues = true, focusInput = true) {
  ["accountServerInput", "accountUidInput", "accountNameInput"].forEach(id => {
    const field = document.getElementById(id);
    field.disabled = false;
    field.readOnly = false;
    field.tabIndex = 0;
    field.style.pointerEvents = "auto";
    if (clearValues && id !== "accountServerInput") field.value = "";
  });
  document.getElementById("createAccountBtn").disabled = false;
  if (focusInput) setTimeout(() => {
    if (overlayStack.at(-1)?.shell.id !== "accountModal") return;
    const uidInput = document.getElementById("accountUidInput");
    uidInput.focus();
    uidInput.click();
  }, 30);
}

function closeAccountModal() {
  closeAppOverlay("accountModal");
}

const externalSourceLabels = {
  anniversary_select: "周年／活動自選",
  package: "禮包購買",
  event_gift: "活動贈送",
  shop_exchange: "商店兌換",
  compensation: "補償",
  other: "其他"
};

const BRAND_LOGO_PREF_KEY = "gf2gt.ui.brandLogo";
const brandLogoOptions = [
  { id: "02", label: "OTs-14", src: "../assets/logos/GF2GT_02_Ash_Hood.png" },
  { id: "03", label: "芙鈴", src: "../assets/logos/GF2GT_03_Fox_Ears.png" },
  { id: "04", label: "克萊妲", src: "../assets/logos/GF2GT_04_Lavender_Hair.png" },
  { id: "05", label: "阿斯緹亞", src: "../assets/logos/GF2GT_05_Pink_Hair_Gear.png" },
  { id: "06", label: "伊格蕾塔", src: "../assets/logos/GF2GT_06_Owl_Charm.png" },
  { id: "07", label: "希麗雅", src: "../assets/logos/GF2GT_07_Maroon_Beret.png" },
  { id: "08", label: "代理人", src: "../assets/logos/GF2GT_08_Black_Hair_Maid.png" },
  { id: "09", label: "針", src: "../assets/logos/GF2GT_09_Blonde_Red_Jacket.png" },
  { id: "10", label: "破壞者", src: "../assets/logos/GF2GT_10_Twin_Cannons.png" }
];

function getSelectedBrandLogoId() {
  try {
    const saved = localStorage.getItem(BRAND_LOGO_PREF_KEY);
    return brandLogoOptions.some(option => option.id === saved) ? saved : "02";
  } catch (_) {
    return "02";
  }
}

function applyBrandLogo(id) {
  const option = brandLogoOptions.find(item => item.id === id) || brandLogoOptions[0];
  const image = document.getElementById("activeBrandLogo");
  image.src = option.src;
  image.alt = `GF2GT ${option.label}`;
  document.querySelectorAll("[data-brand-logo]").forEach(button => {
    const active = button.dataset.brandLogo === option.id;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function closeBrandLogoModal() {
  closeAppOverlay("brandLogoModal");
}

function openBrandLogoModal() {
  applyBrandLogo(getSelectedBrandLogoId());
  openAppOverlay("brandLogoModal");
  requestAnimationFrame(() => document.querySelector("[data-brand-logo].active")?.focus());
}

function initBrandLogoSelector() {
  const grid = document.getElementById("brandLogoGrid");
  grid.innerHTML = brandLogoOptions.map(option => `<button class="brand-logo-option" type="button" data-brand-logo="${option.id}" aria-pressed="false"><img src="${option.src}" alt=""><span>${escapeHtml(option.label)}</span></button>`).join("");
  applyBrandLogo(getSelectedBrandLogoId());
  document.getElementById("brandLogoButton").addEventListener("click", openBrandLogoModal);
  document.getElementById("closeBrandLogoBtn").addEventListener("click", closeBrandLogoModal);
  document.querySelector("[data-close-brand-logo]").addEventListener("click", closeBrandLogoModal);
  grid.addEventListener("click", event => {
    const button = event.target.closest("[data-brand-logo]");
    if (!button) return;
    try { localStorage.setItem(BRAND_LOGO_PREF_KEY, button.dataset.brandLogo); } catch (_) {}
    applyBrandLogo(button.dataset.brandLogo);
    closeBrandLogoModal();
    showToast("已更換 GF2GT Logo", "success", 1800);
  });
}

function getExternalItemNames(itemType, additionalRecords=[]) {
  const expectedType = itemType === "weapon" ? "武器" : "人形";
  const names = itemType === "weapon"
    ? Object.values(signatureMap || {})
    : Object.keys(signatureMap || {});
  const eliteNames = new Set(Object.values(itemMap).filter(item => item?.type === expectedType && item.rarity === "橙色").map(item => item.name));
  const artNames = itemType === "weapon" ? Object.keys(weaponArtMap.weapons || {}) : Object.keys(characterArtMap.roles || {});
  names.push(...artNames.filter(name => eliteNames.has(name)));
  const generalSources = new Set(["定向採購", "軍備提升", "常規採購", "新手採購", "自選人形", "自選武器"]);
  [...records,...additionalRecords].forEach(record => {
    const mappedItem = itemMap[String(record.itemId)] || itemMap[record.itemId];
    if (generalSources.has(record.source) && record.rarity === "橙色" && mappedItem?.type === expectedType && mappedItem.rarity === "橙色") names.push(mappedItem.name);
  });
  return [...new Set(names.filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh-Hant"));
}

function mergeImportedExternalAcquisitions(entries, importedRecords) {
  const next = [...externalAcquisitions];
  const ids = new Set(next.map(entry => entry.id).filter(Boolean).map(String));
  const fingerprint = entry => JSON.stringify([
    entry.itemType, entry.itemName, Number(entry.quantity), entry.sourceType || "other",
    String(entry.acquiredAt || ""), String(entry.note || "").slice(0,80)
  ]);
  const fingerprints = new Set(next.map(fingerprint));
  const allowed = {
    character: new Set(getExternalItemNames("character", importedRecords)),
    weapon: new Set(getExternalItemNames("weapon", importedRecords))
  };
  let added = 0;
  for (const entry of entries) {
    const itemType = entry?.itemType === "weapon" ? "weapon" : entry?.itemType === "character" ? "character" : null;
    const itemName = String(entry?.itemName || "").trim();
    const quantity = Math.max(1, Math.min(20, Math.trunc(Number(entry?.quantity) || 1)));
    if (!itemType || !allowed[itemType].has(itemName)) continue;
    const normalized = {
      itemType, itemName, quantity,
      sourceType: Object.hasOwn(externalSourceLabels, entry.sourceType) ? entry.sourceType : "other",
      acquiredAt: String(entry.acquiredAt || ""),
      note: String(entry.note || "").slice(0,80)
    };
    const key = fingerprint(normalized);
    const existingId = entry.id ? String(entry.id) : null;
    if (existingId ? ids.has(existingId) : fingerprints.has(key)) continue;
    normalized.id = existingId || `external_import_${key}`;
    if (ids.has(normalized.id)) continue;
    normalized.createdAt = String(entry.createdAt || new Date().toISOString());
    ids.add(normalized.id);
    fingerprints.add(key);
    next.push(normalized);
    added++;
  }
  return {entries:added ? next : externalAcquisitions, added};
}

function refreshExternalItemOptions() {
  const type = document.getElementById("externalItemType").value;
  const select = document.getElementById("externalItemName");
  select.innerHTML = `<option value="" disabled selected>請選擇${type === "weapon" ? "菁英武器" : "菁英人形"}</option>` + getExternalItemNames(type)
    .map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("");
}

function renderExternalAcquisitions() {
  const list = document.getElementById("externalAcquisitionList");
  document.getElementById("externalAcquisitionCount").textContent = `${externalAcquisitions.length} 筆`;
  if (!externalAcquisitions.length) {
    list.innerHTML = `<div class="external-acquisition-empty">尚未登記禮包、自選或活動獲取項目</div>`;
    return;
  }
  const sorted = [...externalAcquisitions].sort((a, b) => String(b.acquiredAt || b.createdAt || "").localeCompare(String(a.acquiredAt || a.createdAt || "")));
  list.innerHTML = sorted.map(entry => `<article class="external-acquisition-item"><div><strong>${escapeHtml(entry.itemName)}</strong><span>${entry.itemType === "weapon" ? "武器" : "人形"} · ${escapeHtml(externalSourceLabels[entry.sourceType] || entry.sourceLabel || "其他")}</span><small>${escapeHtml(entry.acquiredAt || "未填日期")}${entry.note ? ` · ${escapeHtml(entry.note)}` : ""}</small></div><b>＋${Number(entry.quantity) || 1}</b><button type="button" data-delete-external="${escapeHtml(entry.id)}">移除</button></article>`).join("");
}

function openExternalAcquisitionModal() {
  refreshExternalItemOptions();
  renderExternalAcquisitions();
  openAppOverlay("externalAcquisitionModal");
  requestAnimationFrame(() => document.getElementById("externalItemName").focus());
}

function closeExternalAcquisitionModal() {
  closeAppOverlay("externalAcquisitionModal");
}

async function saveExternalAcquisitionEntries(entries) {
  const saved=await window.gf2API.saveExternalAcquisitions(entries,accountContext);
  if(saved?.accountId) accountContext=saved;
  externalAcquisitions=entries;
  renderExternalAcquisitions();
  renderTargetCharacterStats();
  window.specialRecords?.render();
  recruitmentPlanUI?.refresh();
  poolCatalogController?.refresh();
}

function initExternalAcquisitionUI() {
  document.getElementById("externalItemType").addEventListener("change", refreshExternalItemOptions);
  document.getElementById("closeExternalAcquisitionBtn").addEventListener("click", closeExternalAcquisitionModal);
  document.querySelector("[data-close-external-acquisition]").addEventListener("click", closeExternalAcquisitionModal);
  document.getElementById("externalAcquisitionForm").addEventListener("submit", event => {
    event.preventDefault();
    return runAccountOperation(async()=>{
    const itemType = document.getElementById("externalItemType").value;
    const itemName = document.getElementById("externalItemName").value.trim();
    const quantity = Math.max(1, Math.min(20, Math.trunc(Number(document.getElementById("externalQuantity").value) || 1)));
    if (!getExternalItemNames(itemType).includes(itemName)) {
      alert("請從已知的人形或武器名稱中選擇，避免名稱錯字造成重複項目。");
      return;
    }
    const entries=[...externalAcquisitions,{
      id: `external_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      itemType,
      itemName,
      quantity,
      sourceType: document.getElementById("externalSourceType").value,
      acquiredAt: document.getElementById("externalAcquiredAt").value,
      note: document.getElementById("externalNote").value.trim(),
      createdAt: new Date().toISOString()
    }];
    await saveExternalAcquisitionEntries(entries);
    document.getElementById("externalAcquisitionForm").reset();
    document.getElementById("externalQuantity").value = "1";
    refreshExternalItemOptions();
    showToast("已新增額外獲取；抽卡統計不受影響", "success", 2600);
    });
  });
  document.getElementById("externalAcquisitionList").addEventListener("click", event => runAccountOperation(async()=>{
    const button = event.target.closest("[data-delete-external]");
    if (!button) return;
    const entry = externalAcquisitions.find(item => item.id === button.dataset.deleteExternal);
    if (!entry || !confirm(`確定移除「${entry.itemName}」的額外獲取紀錄嗎？\n抽卡紀錄不會受到影響。`)) return;
    await saveExternalAcquisitionEntries(externalAcquisitions.filter(item=>item.id!==entry.id));
  }));
}

document.getElementById("accountSwitcherBtn").addEventListener("click", event => {
  const trigger = document.activeElement?.closest('[data-data-action="account"]') || event.currentTarget;
  return runAccountOperation(async () => {
    await refreshAccountSwitcher();
    openAccountModal(trigger);
  });
});
document.getElementById("closeAccountModalBtn").addEventListener("click", closeAccountModal);
document.querySelector("[data-close-account-modal]").addEventListener("click", closeAccountModal);
document.getElementById("closeAccountEditBtn").addEventListener("click", closeAccountEditModal);
document.getElementById("cancelAccountEditBtn").addEventListener("click", closeAccountEditModal);
document.querySelector("[data-close-account-edit]").addEventListener("click", closeAccountEditModal);
bindAccountAction("createAccountBtn", async () => {
  const server = document.getElementById("accountServerInput").value;
  const uid = document.getElementById("accountUidInput").value.trim();
  const name = document.getElementById("accountNameInput").value.trim();
  if (!uid) {
    alert("請輸入 UID");
    return;
  }
  try {
    await window.gf2API.createAccount({ server, uid, name });
    document.getElementById("accountUidInput").value = "";
    document.getElementById("accountNameInput").value = "";
    currentRecordPage = 1;
    currentPoolFilter = "全部";
    document.getElementById("recordPoolFilter").value = "全部";
    await loadRecords();
    await loadConfigToUI();
    await refreshAccountSwitcher();
    resetAccountEditor();
    document.getElementById("accountEditorStatus").textContent = "帳號已建立並切換，可繼續輸入下一組帳號。";
  } catch (error) {
    alert(`建立帳號失敗：${error.message}`);
  }
});
bindAccountAction("saveAccountEditBtn", async () => {
  const server = document.getElementById("editAccountServerInput").value;
  const uid = document.getElementById("editAccountUidInput").value.trim();
  const name = document.getElementById("editAccountNameInput").value.trim();
  if (!editingAccountId) {
    alert("請先在帳號列表按「編輯」");
    return;
  }
  if (!uid) {
    alert("請輸入 UID");
    return;
  }
  if (!confirm("確定要儲存這個帳號的伺服器、UID 與名稱嗎？\n抽卡紀錄與同步設定會完整保留。")) return;
  try {
    const previousId = editingAccountId;
    const nextId = await window.gf2API.updateAccount(previousId, { server, uid, name });
    updateAccountPreferences(previousId, nextId);
    await loadRecords();
    closeAccountEditModal();
    await refreshAccountSwitcher();
    document.getElementById("accountEditorStatus").textContent = "帳號資料已更新。";
  } catch (error) {
    alert(`更新帳號失敗：${error.message}`);
  }
});

bindAccountAction("saveSyncConfigBtn", async () => {
  const oldConfig = await window.gf2API.loadConfig();

  const gachaUrl =
    document.getElementById("gachaUrlInput").value.trim();

  const accessToken =
    document.getElementById("accessTokenInput").value.trim();

  if (!gachaUrl && !oldConfig.gachaUrl) {
    alert("請輸入 gachaUrl");
    return;
  }

  if (!accessToken && !oldConfig.hasAccessToken) {
    alert("請輸入 Authorization / AccessToken");
    return;
  }

  const newConfig = {
    gachaUrl: gachaUrl || oldConfig.gachaUrl,
    ...(accessToken?{accessToken}:{})
  };

  await window.gf2API.saveConfig(newConfig,accountContext);
  await loadRecords();

  document.getElementById("accessTokenInput").value = "";
  hideSyncIdentityActions();
  clearSyncProgressHideTimer();
  document.getElementById("syncProgress").classList.add("hidden");

  alert("同步設定已儲存 / 更新");

  await loadConfigToUI();
  setSyncSettingsOpen(false);
});

bindAccountAction("importBtn", async () => {
  try {
    let parsedData = await window.gf2API.importRecords();
    if (!parsedData) return;

    const backupSources = findAccountBackupSources(parsedData);
    if (backupSources.length) {
      const matchingIndex = backupSources.findIndex(source =>
        String(source.account.uid) === String(accountInfo?.uid) && source.account.server === accountInfo?.server);
      const selected = backupSources.length === 1 ? backupSources[0] : await chooseImportSource(
        backupSources, "選擇備份帳號", "選擇要合併到目前帳號的備份紀錄。", Math.max(0, matchingIndex));
      if (!selected) return;
      const {server, uid, name, records, externalAcquisitions} = selected.account;
      parsedData = {account:{server,uid,name}, records, externalAcquisitions};
    }

    if (parsedData?.account && accountInfo &&
        (String(parsedData.account.uid)!==String(accountInfo.uid) || parsedData.account.server!==accountInfo.server)) {
      if(!confirm("備份的伺服器或 UID 與目前帳號不同。確認要合併到目前帳號？")) return;
    }
    let importedRecords = [];
    let importDescription = "本程式備份";
    let gfl2HelpImport = normalizeGfl2HelpImport(parsedData);
    if (gfl2HelpImport?.requiresSelection) {
      const sources = gfl2HelpImport.servers;
      const region = window.gf2PoolResolver.serverKey(poolMap.serverKey || accountInfo?.server);
      const matchingIndex = sources.findIndex(source => source.serverKey === region);
      const selected = await chooseImportSource(sources, "選擇 gfl2help 資料", "偵測到多組伺服器紀錄，請選擇要匯入的來源。", Math.max(0, matchingIndex));
      if (!selected) return;
      gfl2HelpImport = normalizeGfl2HelpImport(parsedData, selected);
    }

    if (gfl2HelpImport) {
      const region = window.gf2PoolResolver.serverKey(poolMap.serverKey || accountInfo?.server);
      const regions = new Set([gfl2HelpImport.serverKey, ...gfl2HelpImport.records.map(record => window.gf2PoolResolver.serverKey(record.serverKey))].filter(Boolean));
      if (regions.size > 1 || (region && [...regions].some(key => key !== region)) ||
          (accountInfo?.server === "國際服" && !region && [...regions].some(key => !["dw-us","hao-intl"].includes(key)))) {
        throw new Error("匯入檔案伺服器與目前帳號不同，請先切換至對應帳號。");
      }
      importedRecords = gfl2HelpImport.records;
      importDescription = `gfl2help：${gfl2HelpImport.server}`;

      if (importedRecords.length === 0) {
        alert("gfl2help 檔案內沒有可匯入的支援卡池紀錄");
        return;
      }

      const preview = [
        `來源：${importDescription}`,
        `可匯入：${importedRecords.length} 筆`,
        `未知道具：${gfl2HelpImport.unknownItems} 筆`,
        ...(gfl2HelpImport.invalidRecords ? [`格式錯誤跳過：${gfl2HelpImport.invalidRecords} 筆`] : []),
        "",
        "匯入時只會新增不存在的紀錄，不會刪除或覆蓋目前資料。"
      ].join("\n");

      if (!confirm(`${preview}\n\n是否繼續？`)) return;
    } else if (Array.isArray(parsedData)) {
      importedRecords = parsedData;
    } else if (parsedData.records && Array.isArray(parsedData.records)) {
      importedRecords = parsedData.records;
    } else {
      alert("格式錯誤：僅支援本程式備份或 gfl2help 匯出 JSON");
      return;
    }

    validateImportedRecords(importedRecords);
    const looksLikeManualImport = importedRecords.some(record => {
      return (
        record.manual === undefined &&
        record.poolId === undefined &&
        record.itemId === undefined &&
        record.pageOrder === undefined &&
        record.pageIndex === undefined &&
        record.time &&
        record.source &&
        record.type &&
        record.name &&
        record.rarity
      );
    });

    if (looksLikeManualImport) {
      alert(
        "偵測到這可能是手動紀錄模板。\n\n" +
        "請至「匯入與備份」選擇「匯入手動紀錄」。"
      );
      return;
    }

    const {entries:nextExternal, added:importedExternalCount} = Array.isArray(parsedData?.externalAcquisitions)
      ? mergeImportedExternalAcquisitions(parsedData.externalAcquisitions, importedRecords)
      : {entries:externalAcquisitions, added:0};

    if (typeof window.gf2API.backupRecordsBeforeImport === "function") {
      await window.gf2API.backupRecordsBeforeImport();
    }
    const result=await addRecords(importedRecords,nextExternal);
    alert(
      `匯入完成（${importDescription}）\n新增 ${result.addedCount} 筆，跳過重複 ${result.skippedCount} 筆${importedExternalCount ? `\n額外獲取 ${importedExternalCount} 筆` : ""}`
    );
  } catch (error) {
    console.error(error);
    alert(`匯入失敗：${error.message || "請確認 JSON 格式正確"}`);
  }
});



document.getElementById("exportManualTemplateBtn").addEventListener("click", async () => {
  const success = await window.gf2API.exportManualTemplate();

  if (success) {
    alert("手動紀錄模板已下載");
  }
});

bindAccountAction("importManualBtn", async () => {
  try {
    const parsedData = await window.gf2API.importManualRecords();

    if (!parsedData) {
      return;
    }

    if (!Array.isArray(parsedData)) {
      alert("格式錯誤：手動紀錄必須是 JSON 陣列");
      return;
    }

    const {
      validRecords,
      skippedApiRange,
      skippedInvalid
    } = normalizeManualRecords(parsedData);

    if (validRecords.length && typeof window.gf2API.backupRecordsBeforeImport === "function") {
      await window.gf2API.backupRecordsBeforeImport();
    }
    const result = await addRecords(validRecords);

    let message =
      `手動紀錄匯入完成\n\n` +
      `新增：${result.addedCount} 筆\n` +
      `重複：${result.skippedCount} 筆\n` +
      `API 範圍內跳過：${skippedApiRange.length} 筆\n` +
      `格式錯誤跳過：${skippedInvalid.length} 筆`;

    if (skippedApiRange.length > 0) {
      message +=
        `\n\nAPI 範圍內資料不會匯入，避免覆蓋或干擾官方同步資料。`;
    }

    if (skippedInvalid.length > 0) {
      message +=
        `\n\n格式錯誤資料請檢查 time/source/type/name/rarity 欄位。`;
    }

    alert(message);
  } catch (error) {
    console.error(error);
    alert(`匯入手動紀錄失敗：${error.message}`);
  }
});

bindAccountAction("clearBtn", async () => {
  const confirmed = confirm("確定要清除目前帳號的全部抽卡紀錄嗎？\n其他帳號不受影響，這個動作無法復原。");

  if (!confirmed) {
    return;
  }

  const saved=await window.gf2API.saveRecords([],accountContext);
  if(saved?.accountId) accountContext=saved;
  rawRecords=[];
  records=[];
  currentRecordPage=1;
  refreshRecordPages();

  alert("已清除目前帳號的全部紀錄");
});

bindAccountAction("exportBtn", async () => {
  const success = await window.gf2API.exportRecords();

  if (success) {
    alert("匯出成功");
  }
});

bindAccountAction("updateItemMapBtn", async () => {
  const button = document.getElementById("updateItemMapBtn");
  const label = document.getElementById("catalogUpdateLabel");
  button.setAttribute("aria-busy", "true");
  label.textContent = "正在更新資料與美術…";
  try {
    const result = await window.gf2API.updateItemMap();
    await loadRecords();
    document.getElementById("catalogUpdateNotice").classList.add("hidden");
    refreshUtilityUpdateBadge();

    const tableNames = {
      "itemMap.json": "道具", "signatureMap.json": "專武配對", "characterArtMap.json": "角色美術",
      "weaponArtMap.json": "武器美術", "outfitPoolMap.json": "特殊招募", "poolCatalog.json": "卡池時程",
      "poolMap.generated.json": "卡池對照", "poolHistory.json": "卡池歷史"
    };
    const lines = [
      '資料版本 ' + result.version,
      '道具表總計 ' + result.count + ' 筆',
      result.fileCount ? '更新 ' + result.fileCount + ' 個檔案' : '所有檔案皆為最新版'
    ];
    if (result.tables.length) lines.push('更新資料表　' + result.tables.map(file => tableNames[file] || file).join('、'));
    if (result.imageCount) {
      lines.push('圖片新增 ' + result.added + ' 張、替換 ' + result.replaced + ' 張、從內建還原 ' + result.restored + ' 張');
      lines.push('查看圖片　程式與資料更新 → 開啟資料夾 → assets');
    }
    alert(lines.join("\n"));
  } catch (error) {
    console.error(error);
    alert(`資料內容更新失敗：${error.message || "請確認網路連線或稍後再試"}`);
  } finally {
    button.removeAttribute("aria-busy");
    label.textContent = "更新資料表與美術";
  }
});

document.getElementById("openDataFolderBtn").addEventListener("click", async () => {
  try {
    await window.gf2API.openDataFolder();
  } catch (error) {
    alert("無法開啟資料夾　" + error.message);
  }
});

document.getElementById("checkUpdateBtn").addEventListener("click", async () => {
  try {
    const result = await window.gf2API.checkAppUpdate();

    if (!result.latestVersion) {
      alert("無法獲取最新版本資訊。");
      return;
    }

    document.getElementById("appUpdateNotice").classList.toggle("hidden", !result.hasUpdate);
    refreshUtilityUpdateBadge();
    if (result.hasUpdate) {
      const goDownload = confirm(
        `發現新版本 v${result.latestVersion}\n` +
        `目前版本 v${result.currentVersion}\n\n` +
        "是否前往 GitHub 下載？"
      );

      if (goDownload) {
        await window.gf2API.openExternalUrl(result.releaseUrl);
      }
    } else {
      alert(`目前已是最新版本 v${result.currentVersion}`);
    }
  } catch (error) {
    console.error(error);
    alert("檢查更新失敗，請確認網路連線或稍後再試。");
  }
});

function refreshUtilityUpdateBadge() {
  const available = ["catalogUpdateNotice","appUpdateNotice"].some(id =>
    !document.getElementById(id).classList.contains("hidden"));
  for (const id of ["menuUpdateNotice", "centerUpdateNotice"]) {
    document.getElementById(id).classList.toggle("hidden", !available);
  }
}

function dismissUpdateNotice() {
  document.getElementById("updateNoticeBadge").classList.add("hidden");
  document.getElementById("moreFunctionsBtn").setAttribute("aria-label", "更多功能");
}

async function showLaunchUpdateNotice() {
  try {
    const updates = await window.gf2API.checkLaunchUpdates?.();
    if (!updates) return;
    document.getElementById("catalogUpdateNotice").classList.toggle("hidden", !updates.hasDataUpdate);
    document.getElementById("appUpdateNotice").classList.toggle("hidden", !updates.hasAppUpdate);
    refreshUtilityUpdateBadge();
    if (updates.hasDataUpdate || updates.hasAppUpdate) {
      document.getElementById("updateNoticeBadge").classList.remove("hidden");
      document.getElementById("moreFunctionsBtn").setAttribute("aria-label", "更多功能，有可用更新");
    }
  } catch (error) {
    console.warn("啟動時未能檢查更新：", error.message);
  }
}

const syncSettingButtons = document.querySelectorAll('[aria-controls="syncSettingPanel"]');

function setSyncSettingsOpen(open, focusField = false) {
  const panel = document.getElementById("syncSettingPanel");
  panel.classList.toggle("hidden", !open);
  syncSettingButtons.forEach(button => button.setAttribute("aria-expanded", String(open)));
  if (open && focusField) {
    window.scrollTo({top: 0, behavior: "instant"});
    document.getElementById("gachaUrlInput").focus({preventScroll: true});
  }
}

syncSettingButtons.forEach(button => {
  button.addEventListener("click", () => {
    const open = document.getElementById("syncSettingPanel").classList.contains("hidden");
    setSyncSettingsOpen(open, true);
  });
});

document.getElementById("recordPrevBtn").addEventListener("click", () => {
  if (currentRecordPage > 1) {
    currentRecordPage--;
    renderRecords();
  }
});

document.getElementById("recordNextBtn").addEventListener("click", () => {
  const filteredRecords = getFilteredRecordList();

  const totalPages = Math.max(
    1,
    Math.ceil(filteredRecords.length / recordsPerPage)
  );

  if (currentRecordPage < totalPages) {
    currentRecordPage++;
    renderRecords();
  }
});

document.getElementById("recordFirstBtn").addEventListener("click",()=>{

    currentRecordPage=1;

    renderRecords();

});

document.getElementById("recordLastBtn").addEventListener("click",()=>{
    const filteredRecords = getFilteredRecordList();

    currentRecordPage=Math.max(
        1,
        Math.ceil(filteredRecords.length/recordsPerPage)
    );

    renderRecords();

});

document.getElementById("recordPoolFilter").addEventListener("change", event => {
  pendingRecordFocusId = null;
  currentPoolFilter = event.target.value;
  currentRecordPage = 1;
  renderRecords();
});

document.getElementById("recordRarityFilter").addEventListener("change", event => {
  pendingRecordFocusId = null;
  currentRarityFilter = event.target.value;
  currentRecordPage = 1;
  renderRecords();
});

document.getElementById("recordSearchInput").addEventListener("input", event => {
  pendingRecordFocusId = null;
  currentRecordSearch = event.target.value;
  currentRecordPage = 1;
  renderRecords();
});

function clearRecordFilters() {
  pendingRecordFocusId = null;
  currentPoolFilter = "全部";
  currentRarityFilter = "全部";
  currentRecordSearch = "";
  currentRecordPage = 1;
  document.getElementById("recordPoolFilter").value = "全部";
  document.getElementById("recordRarityFilter").value = "全部";
  document.getElementById("recordSearchInput").value = "";
  renderRecords();
}

document.getElementById("clearRecordFiltersBtn").addEventListener("click", clearRecordFilters);
document.getElementById("emptyClearFiltersBtn").addEventListener("click", clearRecordFilters);

async function startAccountSync(mode,confirmedIdentity=false) {
  const config=await window.gf2API.loadConfig();
  if(!config.gachaUrl||!config.hasAccessToken){
    alert("請先完成同步設定。");
    setSyncSettingsOpen(true, true);
    return;
  }
  if(mode==="full" && !confirmedIdentity && !confirm("完整同步會讀取官方目前提供的全部紀錄，並與本機歷史比對。是否繼續？")) return;
  hideSyncIdentityActions();
  setSyncProgress(0,10,"準備同步",config.verificationRequired&&!confirmedIdentity?"先核對帳號與歷史紀錄":
    mode==="full"?"完整同步／校驗":"快速同步（首次自動完整同步）");
  try {
    const result=await syncAllPoolsReal(mode,confirmedIdentity);
    const renderStart=Date.now();
    if(result.recordsChanged) await loadRecords();
    else if(accountContext) {
      accountContext={accountId:result.accountId,revision:result.revision};
      if(accountInfo) accountInfo.lastSync = result.lastSync;
      renderLastSyncStatus();
    }
    const completed=result.completed.length;
    const partial=result.cancelled||result.failed.length>0||completed<9;
    const authorizationFailed=result.stopReason?.kind==="authorization";
    const rateLimited=result.stopReason?.kind==="rate-limit";
    const identityPending=result.stopReason?.kind==="identity-verification";
    const title=result.cancelled?"已取消同步":identityPending?"等待確認帳號":authorizationFailed?"授權驗證失敗":
      rateLimited?"服務暫時限制請求":partial?(completed?"部分卡池未完成":"同步失敗"):"同步完成";
    const failures=result.failed.map(f=>`${syncPoolNames[f.poolType]}：${f.message}`).join("；");
    const detail=`新增 ${result.addedCount} 筆｜已完成 ${completed}/9 池｜${result.pages} 頁｜${(result.elapsedMs/1000).toFixed(1)} 秒`+
      (result.suspectedExtraCount?`｜${result.suspectedExtraCount} 筆待核對`:"");
    const reason=result.stopReason?.message||failures;
    setSyncProgress(partial?completed:10,10,title,reason?`${reason}｜${detail}`:detail);
    document.getElementById("syncProgress").classList.add(identityPending?"sync-progress-pending":partial?"sync-progress-error":"sync-progress-complete");
    if(identityPending) {
      document.getElementById(result.verification.canExtend?"continueSyncVerificationBtn":"confirmSyncIdentityBtn").classList.remove("hidden");
    }
    if(authorizationFailed) {
      setSyncSettingsOpen(true, true);
    }
    showToast(reason||detail,authorizationFailed?"error":partial?"info":"success",authorizationFailed?6500:4200);
    if(completed && ["verified-history","confirmed-user"].includes(result.verification?.status)) {
      document.getElementById("configStatus").textContent="已儲存同步資訊，可直接更新資料。";
    }
    const timing=`同步實際耗時 ${(result.elapsedMs/1000).toFixed(2)} 秒｜各池網路等待加總 ${(result.networkMs/1000).toFixed(2)} 秒\n道具表 ${(result.catalogMs/1000).toFixed(2)} 秒、整理 ${(result.normalizeMs/1000).toFixed(2)} 秒、儲存 ${(result.saveMs/1000).toFixed(2)} 秒、介面更新 ${((Date.now()-renderStart)/1000).toFixed(2)} 秒`;
    const verificationTiming=result.verification?.status!=="not-required"
      ?`帳號核對 ${result.verification.status==="verified-history"?"歷史紀錄一致":result.verification.status==="confirmed-user"?"使用者已確認":"尚未確認"}｜驗證請求 ${result.verification.pages} 頁｜沿用 ${result.reusedPages} 頁`:"";
    const probeTiming=(result.verification?.probes||[]).map(probe=>
      `${syncPoolNames[probe.poolType]} 帳號核對：${probe.pages} 頁，${probe.reason}`).join("\n");
    const poolTiming=result.completed.map(pool=>
      `${syncPoolNames[pool.poolType]}：${pool.mode==="quick"?"快速":"完整"}，${pool.pages} 頁，${(pool.elapsedMs/1000).toFixed(2)} 秒${pool.reason?`（${pool.reason}）`:""}`).join("\n");
    const timingDetail = [timing,verificationTiming,probeTiming,poolTiming,failures].filter(Boolean).join("\n");
    document.getElementById("syncProgressDetail").title = timingDetail;
    document.getElementById("syncStatus").title = `${title}｜${detail}\n${timingDetail}`;
    if (!partial) scheduleSyncProgressHide();
  } catch(error) {
    // A previous pool may have committed before an I/O error.
    try {await loadRecords();} catch (_) {}
    setSyncProgress(0,10,"同步失敗",error.message||"請稍後重試");
    document.getElementById("syncProgress").classList.add("sync-progress-error");
    showToast("同步失敗，已保存的紀錄仍可使用。","error",5000);
  }
}

bindAccountAction("realSyncBtn",()=>startAccountSync("quick"));
bindAccountAction("fullSyncBtn",()=>startAccountSync("full"));
bindAccountAction("continueSyncVerificationBtn",()=>startAccountSync("verify"));
bindAccountAction("confirmSyncIdentityBtn",async()=>{
  const label=`${accountInfo?.server||"未設定伺服器"}｜UID ${accountInfo?.uid||"未設定"}｜${accountInfo?.name||"目前帳號"}`;
  if(!confirm(`目前本機帳號：${label}\n\n請核對遊戲中的伺服器與 UID，確認目前的同步資訊確實來自此帳號。確認後將執行完整同步並合併紀錄。\n\n是否確認帳號並繼續？`)) return;
  await startAccountSync("full",true);
});
document.getElementById("cancelSyncBtn").addEventListener("click",async event=>{
  event.currentTarget.disabled=true;
  await window.gf2API.cancelSync();
});

function updateStatsDate() {

  const statsDate =
    document.getElementById("statsDate");

  const sorted = getGameRecords().filter(record => window.gf2OverviewStats.GENERAL_RECRUITMENT_POOLS.has(record.source));
  if (!sorted.length) {
    statsDate.textContent = "尚無一般招募紀錄";
    return;
  }

  const firstDate=getDateOnly(sorted[0].time);
  const lastDate=getDateOnly(sorted[sorted.length-1].time);

  statsDate.textContent =
    `紀錄期間：${firstDate} ～ ${lastDate}`;
}


function initCardScroll() {
  document.querySelectorAll(".card-slider").forEach(slider => {
    const grid = slider.querySelector(".overview-grid");

    if (!grid) return;

    const prevBtn = slider.querySelector(".slider-prev");
    const nextBtn = slider.querySelector(".slider-next");

    const scrollAmount = () => grid.clientWidth * 0.9;

    prevBtn?.addEventListener("click", () => {
      grid.scrollBy({
        left: -scrollAmount(),
        behavior: "smooth"
      });
    });

    nextBtn?.addEventListener("click", () => {
      grid.scrollBy({
        left: scrollAmount(),
        behavior: "smooth"
      });
    });

    function updateButtons() {
      const maxScroll = grid.scrollWidth - grid.clientWidth;

      if (prevBtn) {
        prevBtn.disabled = grid.scrollLeft <= 5;
      }

      if (nextBtn) {
        nextBtn.disabled = grid.scrollLeft >= maxScroll - 5;
      }
    }

    grid.addEventListener("scroll", updateButtons);

    window.addEventListener("resize", updateButtons);

    updateButtons();
  });
}

const pageMeta = {
    overviewPage: ["統計總覽", "帳號整體招募狀況與各卡池表現"],
    specialPage: ["特殊紀錄", "值得分享的卡池運氣與養成成本紀錄"],
    historyPage: ["招募分析", "卡池效率、圖表、歷史與特殊招募"],
    catalogPage: ["卡池圖鑑", "查詢歷次 UP、瀏覽開放時程與雙服比較"],
    progressPage: ["人形與軍備", "人形、武器與專武組合的完整統計"],
    appearancePage: ["特殊招募", "新裝採購與神秘箱的限定、稀有獎品分析"],
    recordsPage: ["資料中心", "管理帳號、同步與備份紀錄、更新程式與資料"]
};

function getDetailStatByName(name) {
  return mergeProgressStats(
    getLimitedPoolStats("定向採購"), getSelectedPoolStats("自選人形"),
    getLimitedPoolStats("軍備提升"), getSelectedPoolStats("自選武器")
  ).find(item => item.name === name);
}

function closeDetailDrawer() {
  closeAppOverlay("detailDrawerShell");
}

function openDetailDrawer(name) {
  const stat = getDetailStatByName(name);
  if (!stat) return;
  const shell = document.getElementById("detailDrawerShell");
  const itemRecords = sortByGameOrder(records.filter(record => record.name === name && !record.summaryOnly), "newToOld");
  const artPath = characterArtMap.roles?.[name]?.illustration || weaponArtMap.weapons?.[name];
  const efficiency = getStatEfficiency(stat);
  document.getElementById("detailDrawerTitle").textContent = name;
  document.getElementById("detailDrawerSubtitle").textContent = `${stat.poolIds.size || 1} 期卡池｜${stat.upCount} 次 UP｜${stat.offRateCount} 次歪`;
  document.getElementById("drawerOverview").innerHTML = `
    <div class="drawer-hero">${artPath ? `<img src="${escapeHtml(artPath)}" alt="">` : ""}<div><span>平均 UP 抽數</span><strong>${stat.upCount ? `${(stat.acquisitionPulls / stat.upCount).toFixed(1)} 抽` : "-"}</strong><small>只計已獲取的 UP</small></div></div>
    <div class="drawer-kpis"><div><span>已獲取 UP 累計抽數</span><strong>${stat.acquisitionPulls}</strong></div><div><span>菁英機率</span><strong>${efficiency.rate}</strong></div><div><span>UP 命中率</span><strong>${efficiency.upRate}</strong></div><div><span>已獲取 UP</span><strong>${stat.upCount}</strong></div></div>
    <div class="drawer-mini-chart">${stat.upPullDetails.map((item, index) => `<div><i style="height:${Math.max(8, Math.min(item.count, 100))}%"></i><span>${item.count}</span><small>#${index + 1}</small></div>`).join("") || `<p>尚未獲取 UP</p>`}</div>`;
  const poolGroups = [...stat.poolIds].map(periodId => {
    const details = stat.upPullDetails.filter(item => item.periodId === periodId);
    const definition = window.gf2PoolResolver.definitionForKey(poolMap, periodId);
    return `<article><span>${escapeHtml(definition?.displayName || "未識別期別")}</span><strong>${details.length} 次 UP</strong><small>${details.map(item => item.count ?? "成本未知").join("、") || "無獲取"}</small></article>`;
  });
  document.getElementById("drawerPools").innerHTML = `<div class="drawer-pool-list">${poolGroups.join("") || "尚無卡池履歷"}</div>`;
  document.getElementById("drawerRecords").innerHTML = `<div class="drawer-record-list">${itemRecords.slice(0, 50).map(record => `<button data-record-name="${escapeHtml(name)}"><span>${escapeHtml(record.time)}</span><strong>${escapeHtml(record.source)}</strong><small>POOL ${escapeHtml(record.poolId || "-")}</small></button>`).join("") || "尚無原始獲取紀錄"}</div>`;
  document.querySelectorAll("[data-drawer-tab]").forEach((button, index) => button.classList.toggle("active", index === 0));
  document.querySelectorAll(".drawer-panel").forEach((panel, index) => panel.classList.toggle("active", index === 0));
  openAppOverlay("detailDrawerShell");
  refreshTabGroups();
  document.getElementById("closeDetailDrawerBtn").focus({preventScroll:true});
}

function initArchitecturePrototype() {
  document.body.classList.add("overview-active");
  [
    ["targetAverage", "targetUpAverage"], ["weaponAverage", "weaponUpAverage"],
    ["selectCharAverage", "selectCharUpAverage"], ["selectWeaponAverage", "selectWeaponUpAverage"]
  ].forEach(([averageId, upAverageId]) => {
    const averageValue = document.getElementById(averageId);
    if (!averageValue) return;
    const row = averageValue.closest(".stat-row");
    row.insertAdjacentHTML("afterend", `<div class="stat-row up-cost-row"><span class="stat-label">平均 UP 抽數</span><span class="stat-value" id="${upAverageId}">-</span></div>`);
  });
  const standardAverageRow = document.getElementById("standardAverage")?.closest(".stat-row");
  standardAverageRow?.insertAdjacentHTML("afterend", `<div id="standardUpAverageRow" class="stat-row neutral-mechanic-row"><span class="stat-label">平均 UP 抽數</span><span class="stat-value">不適用</span></div><div id="standardUpRateRow" class="stat-row neutral-mechanic-row"><span class="stat-label">UP 命中率</span><span class="stat-value">不適用</span></div><div id="standardUpSummaryRow" class="stat-row neutral-mechanic-row"><span class="stat-label">UP／歪</span><span class="stat-value">不適用</span></div>`);

  ["target", "weapon", "selectChar", "selectWeapon"].forEach(prefix => {
    const upAverageRow = document.getElementById(`${prefix}UpAverage`)?.closest(".stat-row");
    upAverageRow?.insertAdjacentHTML("afterend", `<div class="stat-row" data-up-rate-row><span class="stat-label">UP 命中率</span><span class="stat-value" id="${prefix}UpRate">-</span></div>`);
  });
  document.getElementById("standardWorst")?.closest(".stat-row")?.insertAdjacentHTML("afterend", `<div id="standardLuckNotice" class="stat-row neutral-mechanic-row"><span class="stat-label">最非含歪</span><span class="stat-value">不適用</span></div>`);

  const poolNames = ["定向採購", "軍備提升", "常規採購", "自選人形", "自選武器"];
  const poolIcons = ["◇", "⌁", "▦", "◎", "⬡"];
  document.querySelectorAll("#overviewPage .pool-overview-grid .overview-card").forEach((card, index) => {
    const poolName = poolNames[index];
    card.dataset.poolName = poolName;
    const heading = card.querySelector("h3");
    heading.innerHTML = `<span class="pool-title"><span class="pool-icon" aria-hidden="true">${poolIcons[index]}</span><span>${poolName}</span></span>`;
    if (poolName.startsWith("自選")) {
      heading.insertAdjacentHTML("beforeend", `<span class="pool-mechanic-tag" title="實際 UP 率包含首次菁英保底；現有紀錄不足時不推算排除保底後的勝率。">首次菁英保底 UP</span>`);
    }
    card.insertAdjacentHTML("beforeend", `<div class="card-analysis-footer"><span>查看分析</span><b aria-hidden="true">→</b></div>`);
    const firstStatRow = card.querySelector(".stat-row");
    const lastCoreId = poolName === "常規採購" ? "standardUpSummaryRow" : {
      "定向採購": "targetUpSummary", "軍備提升": "weaponUpSummary",
      "自選人形": "selectCharUpSummary", "自選武器": "selectWeaponUpSummary"
    }[poolName];
    const lastCoreElement = document.getElementById(lastCoreId);
    const lastCoreRow = lastCoreElement?.classList.contains("stat-row") ? lastCoreElement : lastCoreElement?.closest(".stat-row");
    firstStatRow?.classList.add("core-stat-start");
    lastCoreRow?.classList.add("core-stat-end");
    lastCoreRow?.insertAdjacentHTML("afterend", `<div class="card-section-divider"><span>補充紀錄</span></div>`);
  });
  const appearancePage = document.getElementById("appearancePage");
  const embedded = document.getElementById("embeddedAppearanceAnalysis");
  if (appearancePage && embedded) {
    [...appearancePage.children].forEach(child => embedded.appendChild(child));
    appearancePage.remove();
  }
  document.getElementById("recentEliteList")?.addEventListener("click", event => {
    const item = event.target.closest("[data-elite-name]");
    if (!item) return;
    activatePage("recordsPage");
    currentRecordSearch = item.dataset.eliteName;
    document.getElementById("recordSearchInput").value = currentRecordSearch;
    renderRecords();
  });
  document.getElementById("progressPage")?.addEventListener("click", event => {
    const card = event.target.closest(".character-stat-card");
    const name = card?.querySelector("h3")?.textContent?.trim();
    if (name) openDetailDrawer(name);
  });
  document.getElementById("closeDetailDrawerBtn")?.addEventListener("click", closeDetailDrawer);
  document.querySelector("[data-close-detail-drawer]")?.addEventListener("click", closeDetailDrawer);
  document.querySelectorAll("[data-drawer-tab]").forEach(button => button.addEventListener("click", () => {
    document.querySelectorAll("[data-drawer-tab]").forEach(item => item.classList.toggle("active", item === button));
    document.querySelectorAll(".drawer-panel").forEach(panel => panel.classList.toggle("active", panel.id === button.dataset.drawerTab));
    refreshTabGroups();
  }));
  document.querySelector("[data-data-action='sync']")?.addEventListener("click", () => document.getElementById("realSyncBtn").click());
  document.querySelector("[data-data-action='account']")?.addEventListener("click", () => document.getElementById("accountSwitcherBtn").click());
  document.querySelector("[data-data-action='export']")?.addEventListener("click", () => document.getElementById("exportBtn").click());
  document.querySelector("[data-data-action='external']")?.addEventListener("click", openExternalAcquisitionModal);
}

const OVERVIEW_MODE_STORAGE_KEY = "gf2.overview.statMode";
const OVERVIEW_FIELDS_STORAGE_KEY = "gf2.overview.customFields";
const OVERVIEW_CUSTOM_COLLAPSED_STORAGE_KEY = "gf2.overview.customCollapsed";

function initOverviewCardModesAndSlider() {
  const cards = [...document.querySelectorAll("#overviewPage .pool-overview-grid .overview-card")];
  const modeRows = {
    efficiency: [
      ["targetTotal", "targetOrange", "targetAverage"], ["weaponTotal", "weaponOrange", "weaponAverage"],
      ["standardTotal", "standardOrange", "standardAverage"], ["selectCharTotal", "selectCharOrange", "selectCharAverage"],
      ["selectWeaponTotal", "selectWeaponOrange", "selectWeaponAverage"]
    ],
    up: [
      ["targetUpAverage", "targetUpRate", "targetUpSummary"], ["weaponUpAverage", "weaponUpRate", "weaponUpSummary"],
      ["standardUpAverageRow", "standardUpRateRow", "standardUpSummaryRow"], ["selectCharUpAverage", "selectCharUpRate", "selectCharUpSummary"],
      ["selectWeaponUpAverage", "selectWeaponUpRate", "selectWeaponUpSummary"]
    ],
    luck: [
      ["targetBest", "targetWorst", "targetWorstWithOffRate"], ["weaponBest", "weaponWorst", "weaponWorstWithOffRate"],
      ["standardBest", "standardWorst", "standardLuckNotice"], ["selectCharBest", "selectCharWorst", "selectCharWorstWithOffRate"],
      ["selectWeaponBest", "selectWeaponWorst", "selectWeaponWorstWithOffRate"]
    ]
  };
  const modeFields = {
    efficiency: [{ key: "total", label: "總抽數" }, { key: "elite", label: "菁英數" }, { key: "eliteAverage", label: "平均菁英抽數" }],
    up: [{ key: "upAverage", label: "平均 UP 抽數" }, { key: "upRate", label: "UP 命中率" }, { key: "upSummary", label: "UP／歪" }],
    luck: [{ key: "best", label: "最歐" }, { key: "worst", label: "最非" }, { key: "worstWithOff", label: "最非含歪" }]
  };
  const allFields = Object.entries(modeFields).flatMap(([group, fields]) => fields.map(field => ({ ...field, group })));
  let customFields = modeFields.efficiency.map(field => field.key);
  try {
    const saved = JSON.parse(localStorage.getItem(OVERVIEW_FIELDS_STORAGE_KEY) || "[]");
    const allowed = new Set(allFields.map(field => field.key));
    const selected = Array.isArray(saved) ? saved.filter((key, index) => allowed.has(key) && saved.indexOf(key) === index) : [];
    if (selected.length) customFields = selected;
  } catch (_) {}

  cards.forEach(card => card.querySelectorAll(".stat-row").forEach(row => row.classList.add("overview-mode-row")));
  Object.entries(modeRows).forEach(([mode, groups]) => groups.forEach((ids, cardIndex) => ids.forEach((id, fieldIndex) => {
    const element = document.getElementById(id);
    const row = element?.classList.contains("stat-row") ? element : element?.closest(".stat-row");
    if (row && cards[cardIndex]?.contains(row)) {
      row.dataset.overviewModes = `${row.dataset.overviewModes || ""} ${mode}`.trim();
      row.dataset.overviewFields = `${row.dataset.overviewFields || ""} ${mode}:${modeFields[mode][fieldIndex].key}`.trim();
    }
  })));
  document.querySelectorAll("#overviewPage .card-section-divider").forEach(item => item.hidden = true);

  const buttons = [...document.querySelectorAll("[data-overview-mode]")];
  const customPanel = document.getElementById("overviewCustomPanel");
  const customOptions = document.getElementById("overviewCustomOptions");
  const customCount = document.getElementById("overviewCustomCount");
  const customSummary = document.getElementById("overviewCustomSummary");
  const customTab = document.getElementById("overviewCustomTab");
  const customChevron = document.getElementById("overviewCustomChevron");
  const customReset = document.getElementById("overviewCustomReset");
  let customCollapsed = false;
  try { customCollapsed = localStorage.getItem(OVERVIEW_CUSTOM_COLLAPSED_STORAGE_KEY) === "true"; } catch (_) {}
  const applyCustomCollapsed = () => {
    const expanded = activeMode === "custom" && !customCollapsed;
    customPanel.hidden = !expanded;
    customTab.setAttribute("aria-expanded", String(expanded));
  };
  let activeMode = "efficiency";
  const renderCustomOptions = () => {
    const selected = new Set(customFields);
    const focusedField = customOptions.contains(document.activeElement) ? document.activeElement.value : null;
    const groupLabels = { efficiency: "獲取效率", up: "UP 表現", luck: "歐非紀錄" };
    customOptions.innerHTML = allFields.map(field => {
      const order = customFields.indexOf(field.key);
      return `<label data-field-group="${field.group}"><input type="checkbox" value="${field.key}"${selected.has(field.key) ? " checked" : ""}><b>${order >= 0 ? order + 1 : ""}</b><span><small>${groupLabels[field.group]}</small>${field.label}</span></label>`;
    }).join("");
    customCount.textContent = String(customFields.length);
    customSummary.textContent = `依勾選順序顯示 ${customFields.length} 項`;
    customOptions.querySelectorAll("input").forEach(input => {
      input.disabled = customFields.length === 1 && input.checked;
    });
    if (focusedField) {
      const inputs = [...customOptions.querySelectorAll("input:not(:disabled)")];
      (inputs.find(input => input.value === focusedField) || inputs[0])?.focus({preventScroll:true});
    }
  };
  const applyMode = mode => {
    const selected = ["efficiency", "up", "luck", "custom"].includes(mode) ? mode : "efficiency";
    activeMode = selected;
    const orderedFields = selected === "custom" ? customFields : modeFields[selected].map(field => field.key);
    const allowedFields = new Set(orderedFields);
    cards.forEach(card => {
      card.dataset.statMode = selected;
      card.querySelectorAll(".overview-mode-row").forEach(row => {
        const tokens = (row.dataset.overviewFields || "").split(/\s+/).filter(Boolean);
        row.hidden = !tokens.some(token => allowedFields.has(token.split(":")[1]));
      });
      const footer = card.querySelector(".card-analysis-footer");
      orderedFields.forEach(fieldKey => {
        const row = [...card.querySelectorAll(".overview-mode-row")].find(item => (item.dataset.overviewFields || "").split(/\s+/).some(token => token.endsWith(`:${fieldKey}`)));
        if (row && footer) card.insertBefore(row, footer);
      });
    });
    buttons.forEach(button => {
      const active = button.dataset.overviewMode === selected;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
    });
    renderCustomOptions();
    applyCustomCollapsed();
    try { localStorage.setItem(OVERVIEW_MODE_STORAGE_KEY, selected); } catch (_) {}
  };
  let savedMode = "efficiency";
  try { savedMode = localStorage.getItem(OVERVIEW_MODE_STORAGE_KEY) || savedMode; } catch (_) {}
  applyMode(savedMode);
  applyCustomCollapsed();
  buttons.forEach(button => button.addEventListener("click", event => {
    event.stopPropagation();
    if (button.dataset.overviewMode === "custom") {
      customCollapsed = activeMode === "custom" ? !customCollapsed : false;
      try { localStorage.setItem(OVERVIEW_CUSTOM_COLLAPSED_STORAGE_KEY, String(customCollapsed)); } catch (_) {}
    }
    applyMode(button.dataset.overviewMode);
  }));
  customOptions.addEventListener("change", event => {
    const input = event.target.closest("input[type='checkbox']");
    if (!input) return;
    if (input.checked) {
      if (!customFields.includes(input.value)) customFields.push(input.value);
    } else if (customFields.length > 1) {
      customFields = customFields.filter(key => key !== input.value);
    } else {
      input.checked = true;
      return;
    }
    try { localStorage.setItem(OVERVIEW_FIELDS_STORAGE_KEY, JSON.stringify(customFields)); } catch (_) {}
    applyMode("custom");
  });
  customReset.addEventListener("click", event => {
    event.stopPropagation();
    customFields = ["total"];
    try { localStorage.setItem(OVERVIEW_FIELDS_STORAGE_KEY, JSON.stringify(customFields)); } catch (_) {}
    applyMode("custom");
  });

  const viewport = document.getElementById("poolSliderViewport");
  const prev = document.getElementById("poolSliderPrev");
  const next = document.getElementById("poolSliderNext");
  const indicator = document.getElementById("poolSliderIndicator");
  const getStep = () => {
    const first = cards[0];
    if (!first) return viewport.clientWidth;
    const gap = parseFloat(getComputedStyle(viewport.querySelector(".pool-overview-grid")).columnGap) || 0;
    return first.getBoundingClientRect().width + gap;
  };
  const updateSlider = () => {
    if (!viewport.clientWidth) return;
    const max = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
    const hidden = max < 2;
    prev.hidden = next.hidden = indicator.hidden = hidden;
    prev.disabled = viewport.scrollLeft <= 2;
    next.disabled = viewport.scrollLeft >= max - 2;
    const step = getStep();
    const gap = parseFloat(getComputedStyle(viewport.querySelector(".pool-overview-grid")).columnGap) || 0;
    const visibleCount = Math.max(1, Math.min(cards.length, Math.round((viewport.clientWidth + gap) / step)));
    const totalPositions = Math.max(1, cards.length - visibleCount + 1);
    const page = Math.max(1, Math.min(totalPositions, Math.round(viewport.scrollLeft / step) + 1));
    indicator.querySelector("small").textContent = `${page} / ${totalPositions}`;
    indicator.classList.toggle("at-end", page === totalPositions);
  };
  const move = direction => viewport.scrollBy({ left: direction * getStep(), behavior: "smooth" });
  prev.addEventListener("click", () => move(-1));
  next.addEventListener("click", () => move(1));
  viewport.addEventListener("wheel", event => {
    if (!event.shiftKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    event.preventDefault();
    viewport.scrollBy({ left: event.deltaY, behavior: "auto" });
  }, { passive: false });
  viewport.addEventListener("scroll", updateSlider, { passive: true });
  window.addEventListener("resize", updateSlider);
  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(updateSlider);
    observer.observe(viewport);
  }
  requestAnimationFrame(updateSlider);
}

function navigateToPage(targetId, options = {}) {
  closeDetailDrawer();
  document.body.classList.toggle("overview-active", targetId === "overviewPage");
  document.body.classList.toggle("analysis-active", ["historyPage", "progressPage", "catalogPage"].includes(targetId));
  document.querySelectorAll("[data-page-target]").forEach(item => {
    item.classList.toggle("active", item.dataset.pageTarget === targetId);
  });
  document.querySelectorAll(".page-section").forEach(section => {
    section.classList.toggle("active", section.id === targetId);
  });
  const [title, subtitle] = pageMeta[targetId];
  document.getElementById("pageTitle").textContent = title;
  document.getElementById("pageSubtitle").textContent = subtitle;

  if (targetId === "specialPage") window.specialRecords?.visit();
  if (targetId === "catalogPage") poolCatalogController?.refresh();
  if (targetId === "historyPage" && options.poolName) {
    recruitmentAnalysisState.category = getPoolCategory(options.poolName);
    recruitmentAnalysisState.poolName = options.poolName;
    recruitmentAnalysisState.selectedEventId = options.eventId || null;
    if (options.eventId) recruitmentAnalysisState.eliteFilter = "all";
    recruitmentAnalysisState.selectedPeriodKey = null;
    recruitmentAnalysisState.elitePeriodKey = null;
    syncRecruitmentSelectors();
    renderRecruitmentAnalysis();
    document.getElementById("historyPage").dataset.poolType = options.poolType || "";
  }

  const targetSection = options.section ? document.getElementById(options.section) : null;
  if (targetSection) {
    requestAnimationFrame(() => {
      const header = document.querySelector(".app-header");
      const offset = getComputedStyle(header).position === "sticky" ? header.offsetHeight + 12 : 12;
      const top = window.scrollY + targetSection.getBoundingClientRect().top - offset;
      window.scrollTo({top:Math.max(0,top), behavior:"auto"});
    });
  } else {
    window.scrollTo({ top: 0, behavior: "auto" });
  }
  refreshTabGroups();
}

function activatePage(targetId) {
  navigateToPage(targetId);
}

function openAnalysisForPool(poolName) {
  const poolType = {
    "定向採購": "限定招募", "軍備提升": "限定招募", "常規採購": "常規招募",
    "自選人形": "自選招募", "自選武器": "自選招募"
  }[poolName];
  navigateToPage("historyPage", {
    poolType,
    poolName
  });
}

function initOverviewInteractions() {
  document.querySelector(".activity-metric-switch")?.addEventListener("click", event => {
    const metric = event.target.closest("[data-activity-metric]")?.dataset.activityMetric;
    if (!["pulls", "elites"].includes(metric)) return;
    overviewActivityMetric = metric;
    renderOverviewMonthlyActivity();
  });
  document.getElementById("overviewRecentElites")?.addEventListener("click", event => {
    const button = event.target.closest("[data-overview-event]");
    if (!button) return;
    navigateToPage("historyPage", {poolName: button.dataset.overviewPool, eventId: button.dataset.overviewEvent, section: "eliteEventDetail"});
  });
  const poolNames = ["定向採購", "軍備提升", "常規採購", "自選人形", "自選武器"];
  document.querySelectorAll("#overviewPage .pool-overview-grid .overview-card").forEach((card, index) => {
    const poolName = poolNames[index];
    if (!poolName) return;
    card.classList.add("interactive-card");
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.setAttribute("aria-label", `查看${poolName}招募分析`);
    const open = () => openAnalysisForPool(poolName);
    card.addEventListener("click", open);
    card.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        open();
      }
    });
  });
}

function initRecruitmentAnalysisInteractions() {
  try {
    const saved = JSON.parse(localStorage.getItem(ANALYSIS_PREF_KEY) || "{}");
    if (recruitmentPoolGroups[saved.category]) recruitmentAnalysisState.category = saved.category;
    if (Object.values(recruitmentPoolGroups).flat().includes(saved.poolName)) recruitmentAnalysisState.poolName = saved.poolName;
    if (["portrait", "timeline"].includes(saved.historyView)) recruitmentAnalysisState.historyView = saved.historyView;
    if (["all", "up", "off"].includes(saved.eliteFilter)) recruitmentAnalysisState.eliteFilter = saved.eliteFilter;
    if (["elite", "up"].includes(saved.distributionView)) recruitmentAnalysisState.distributionView = saved.distributionView;
    recruitmentAnalysisState.advancedExpanded = saved.advancedExpanded === true;
  } catch (_) {}
  syncRecruitmentSelectors();

  document.getElementById("analysisCategoryTabs")?.addEventListener("click", event => {
    const button = event.target.closest("[data-analysis-category]");
    if (!button || button.dataset.analysisCategory === recruitmentAnalysisState.category) return;
    recruitmentAnalysisState.category = button.dataset.analysisCategory;
    recruitmentAnalysisState.poolName = recruitmentPoolGroups[recruitmentAnalysisState.category][0];
    recruitmentAnalysisState.selectedEventId = null;
    recruitmentAnalysisState.selectedPeriodKey = null;
    recruitmentAnalysisState.elitePeriodKey = null;
    renderRecruitmentAnalysis();
  });
  document.getElementById("analysisPoolTabs")?.addEventListener("click", event => {
    const button = event.target.closest("[data-analysis-pool]");
    if (!button || button.dataset.analysisPool === recruitmentAnalysisState.poolName) return;
    recruitmentAnalysisState.poolName = button.dataset.analysisPool;
    recruitmentAnalysisState.selectedEventId = null;
    recruitmentAnalysisState.selectedPeriodKey = null;
    recruitmentAnalysisState.elitePeriodKey = null;
    renderRecruitmentAnalysis();
  });
  document.querySelector(".elite-history-actions")?.addEventListener("click", event => {
    const viewButton = event.target.closest("[data-elite-view]");
    const filterButton = event.target.closest("[data-elite-filter]");
    if (!viewButton && !filterButton) return;
    if (viewButton) recruitmentAnalysisState.historyView = viewButton.dataset.eliteView;
    if (filterButton && !filterButton.disabled) recruitmentAnalysisState.eliteFilter = filterButton.dataset.eliteFilter;
    renderRecruitmentAnalysis();
  });
  document.querySelector(".elite-history-shell")?.addEventListener("click", event => {
    if (event.target.closest("[data-clear-elite-period]")) {
      recruitmentAnalysisState.elitePeriodKey = null;
      renderRecruitmentAnalysis();
      document.querySelector(".elite-history-actions [data-elite-view].active")?.focus({preventScroll:true});
      return;
    }
    const eventButton = event.target.closest("[data-analysis-event]");
    if (eventButton) {
      const selected = getOrangeHistory(recruitmentAnalysisState.poolName).history.find(item => item.eventId === eventButton.dataset.analysisEvent);
      if (!selected) return;
      selectEliteEvent(selected);
      const detail = document.getElementById("eliteEventDetail");
      detail.focus({preventScroll:true});
      revealRecruitmentElement(detail);
      return;
    }
    if (event.target.closest("[data-close-event-detail]")) {
      const selectedButton = document.querySelector(".elite-history-shell :not(.hidden) > [data-analysis-event].selected");
      selectEliteEvent(null);
      selectedButton?.focus();
      return;
    }
    const openPeriod = event.target.closest("[data-open-elite-period]");
    if (openPeriod) {
      revealPeriodEvent(openPeriod.dataset.openElitePeriod);
      return;
    }
    const openRecord = event.target.closest("[data-open-record]");
    if (openRecord) {
      const selected = getOrangeHistory(recruitmentAnalysisState.poolName).history.find(item => item.eventId === openRecord.dataset.openRecord);
      if (!selected) return;
      navigateToPage("recordsPage");
      currentRecordSearch = selected.name;
      currentPoolFilter = selected.source || recruitmentAnalysisState.poolName;
      currentRarityFilter="全部";
      document.getElementById("recordRarityFilter").value="全部";
      pendingRecordFocusId = selected.eventId;
      document.getElementById("recordSearchInput").value = currentRecordSearch;
      document.getElementById("recordPoolFilter").value = currentPoolFilter;
      const locatedRecords = getFilteredRecordList();
      const locatedIndex = locatedRecords.findIndex(record => createRecordId(record) === pendingRecordFocusId);
      currentRecordPage = locatedIndex >= 0 ? Math.floor(locatedIndex / recordsPerPage) + 1 : 1;
      renderRecords();
      return;
    }
    const openUnit = event.target.closest("[data-open-unit]");
    if (openUnit) openDetailDrawer(openUnit.dataset.openUnit);
  });
  document.getElementById("advancedAnalysisDetails")?.addEventListener("click", event => {
    const button = event.target.closest("[data-distribution-view]");
    if (!button) return;
    event.preventDefault();
    recruitmentAnalysisState.distributionView = button.dataset.distributionView;
    renderRecruitmentAnalysis();
  });
  const placeChartTooltip = (tooltip, anchor, point) => {
    tooltip.hidden = false;
    const bounds = anchor.getBoundingClientRect();
    const x = point ? point.clientX + 14 : bounds.left + bounds.width / 2;
    const y = point ? point.clientY + 14 : bounds.bottom + 8;
    tooltip.style.left = `${Math.max(12, Math.min(document.documentElement.clientWidth - tooltip.offsetWidth - 12, x))}px`;
    tooltip.style.top = `${Math.max(12, Math.min(innerHeight - tooltip.offsetHeight - 12, y))}px`;
  };
  const compositionChart = document.getElementById("recruitmentCompositionChart");
  const showCompositionTooltip = (row, point) => {
    const tooltip = compositionChart.querySelector(".composition-tooltip");
    if (!tooltip) return;
    compositionChart.querySelectorAll(".composition-row").forEach(element => element.classList.toggle("is-active", element === row));
    if (!row) { tooltip.hidden = true; return; }
    tooltip.innerHTML = `<strong>${escapeHtml(row.dataset.label)}</strong><span>${row.dataset.count} 筆｜${row.dataset.percent}%</span>`;
    placeChartTooltip(tooltip, row, point);
  };
  compositionChart?.addEventListener("pointermove", event => showCompositionTooltip(event.target.closest?.(".composition-row"), event));
  compositionChart?.addEventListener("pointerleave", () => showCompositionTooltip(compositionChart.querySelector(".composition-row:focus-visible")));
  compositionChart?.addEventListener("focusin", event => showCompositionTooltip(event.target.closest?.(".composition-row")));
  compositionChart?.addEventListener("focusout", () => showCompositionTooltip(null));
  compositionChart?.addEventListener("keydown", event => { if (event.key === "Escape") showCompositionTooltip(null); });
  const distributionChart = document.getElementById("pullDistributionChart");
  const showDistributionTooltip = (column, point) => {
    const tooltip = distributionChart.querySelector(".distribution-tooltip");
    if (!tooltip) return;
    distributionChart.querySelectorAll(".distribution-column").forEach(element => element.classList.toggle("is-active", element === column));
    if (!column) { tooltip.hidden = true; return; }
    tooltip.innerHTML = `<strong>${column.dataset.range} 抽</strong><span>${column.dataset.count} 次｜${column.dataset.percent}%</span>`;
    placeChartTooltip(tooltip, column, point);
  };
  distributionChart?.addEventListener("pointermove", event => showDistributionTooltip(event.target.closest?.(".distribution-column"), event));
  distributionChart?.addEventListener("pointerleave", () => showDistributionTooltip(distributionChart.querySelector(".distribution-column:focus-visible")));
  distributionChart?.addEventListener("focusin", event => showDistributionTooltip(event.target.closest?.(".distribution-column")));
  distributionChart?.addEventListener("focusout", () => showDistributionTooltip(null));
  distributionChart?.addEventListener("keydown", event => { if (event.key === "Escape") showDistributionTooltip(null); });
  const refreshChartTooltipPlacement = () => {
    const active = document.activeElement;
    const bounds = active?.getBoundingClientRect();
    const visible = bounds && bounds.width && bounds.bottom >= 0 && bounds.top < innerHeight;
    const focused = visible && active.matches(":focus-visible") ? active : null;
    const compositionVisible = compositionChart.querySelector(".composition-tooltip")?.hidden === false;
    const distributionVisible = distributionChart.querySelector(".distribution-tooltip")?.hidden === false;
    showCompositionTooltip(compositionVisible && focused?.matches(".composition-row") ? focused : null);
    showDistributionTooltip(distributionVisible && focused?.matches(".distribution-column") ? focused : null);
  };
  window.addEventListener?.("scroll", refreshChartTooltipPlacement, {passive:true, capture:true});
  window.addEventListener?.("resize", refreshChartTooltipPlacement);
  document.getElementById("advancedAnalysisDetails")?.addEventListener("toggle", event => {
    recruitmentAnalysisState.advancedExpanded = event.currentTarget.open;
    event.currentTarget.querySelector("summary b").textContent = event.currentTarget.open ? "收合" : "展開";
    saveRecruitmentAnalysisPreference();
  });
  document.getElementById("periodHistoryList")?.addEventListener("toggle", event => {
    const card = event.target.closest?.("[data-period-key]");
    if (!card) return;
    if (card.open) recruitmentAnalysisState.selectedPeriodKey = card.dataset.periodKey;
    else if (recruitmentAnalysisState.selectedPeriodKey === card.dataset.periodKey) recruitmentAnalysisState.selectedPeriodKey = null;
  }, true);
  document.getElementById("periodHistoryList")?.addEventListener("click", event => {
    const button = event.target.closest("[data-show-elite-period]");
    if (button) showPeriodInEliteHistory(button.closest("[data-period-key]").dataset.periodKey);
  });
  renderRecruitmentAnalysis();
}

function initAppNavigation() {

  document.querySelectorAll("[data-page-target]").forEach(button => {
    button.addEventListener("click", () => {
      navigateToPage(button.dataset.pageTarget);
    });
  });
}

function initPanelTabs(buttonSelector, panelSelector, dataKey) {
  document.querySelectorAll(buttonSelector).forEach(button => {
    button.addEventListener("click", () => {
      const targetId = button.dataset[dataKey];
      document.querySelectorAll(buttonSelector).forEach(item => {
        item.classList.toggle("active", item === button);
      });
      document.querySelectorAll(panelSelector).forEach(panel => {
        panel.classList.toggle("active", panel.id === targetId);
      });
      refreshTabGroups();
    });
  });
}

function initLayoutControls() {
  initVisualArtFallback();
  initArchitecturePrototype();
  initRecordPageSizeControls();
  initOverviewCardModesAndSlider();
  initAppNavigation();
  initOverviewInteractions();
  initRecruitmentAnalysisInteractions();
  initPoolCatalog();
  initPanelTabs("[data-progress-target]", ".progress-panel", "progressTarget");
  initPanelTabs("[data-appearance-target]", ".appearance-panel", "appearanceTarget");
  initDropdownMenus();
  initUtilitiesDialog();
  document.getElementById("moreFunctionsBtn").addEventListener("click", dismissUpdateNotice);
  initMetricInfo();
  initOverlayControls();
  initTabKeyboardNavigation();
  document.addEventListener("click", event => {
    const action = event.target.closest("[data-empty-action]")?.dataset.emptyAction;
    if (action === "sync") document.getElementById("realSyncBtn").click();
    else if (action === "import") document.getElementById("importBtn").click();
    else if (action === "external") openExternalAcquisitionModal();
  });
  initExternalAcquisitionUI();
  initBrandLogoSelector();
}

function initDropdownMenus() {
  const dropdowns = [...document.querySelectorAll(".dropdown")];
  const setOpen = (dropdown, open) => {
    dropdown.classList.toggle("open", open);
    dropdown.querySelector(".dropdown-btn")?.setAttribute("aria-expanded", String(open));
  };

  dropdowns.forEach(dropdown => {
    const trigger = dropdown.querySelector(".dropdown-btn");
    trigger?.addEventListener("click", event => {
      event.stopPropagation();
      const willOpen = !dropdown.classList.contains("open");
      dropdowns.forEach(item => setOpen(item, false));
      setOpen(dropdown, willOpen);
    });

    dropdown.querySelectorAll(".dropdown-content button").forEach(item => {
      item.addEventListener("click", () => setOpen(dropdown, false));
    });
  });

  document.addEventListener("click", () => {
    dropdowns.forEach(dropdown => setOpen(dropdown, false));
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    const open = dropdowns.find(dropdown => dropdown.classList.contains("open"));
    if (!open) return;
    event.preventDefault();
    setOpen(open, false);
    open.querySelector(".dropdown-btn")?.focus({preventScroll:true});
  });
}

function openUtilitiesDialog(key) {
  const dialog = document.getElementById("utilitiesDialog");
  for (const group of dialog.querySelectorAll("[data-utility-group]")) {
    group.hidden = group.dataset.utilityGroup !== key;
    if (!group.hidden) document.getElementById("utilitiesTitle").textContent = group.dataset.title;
  }
  dialog.showModal();
}

function initUtilitiesDialog() {
  const dialog = document.getElementById("utilitiesDialog");
  document.querySelectorAll("[data-utility-open]").forEach(button => {
    button.addEventListener("click", () => {
      const trigger = button.closest("#moreFunctionsMenu") ? document.getElementById("moreFunctionsBtn") : button;
      trigger.focus({preventScroll: true});
      if (button.dataset.utilityOpen === "updates") dismissUpdateNotice();
      openUtilitiesDialog(button.dataset.utilityOpen);
    });
  });
  dialog.addEventListener("click", event => {
    if (event.target.closest("[data-utility-close]")) dialog.close();
  }, true);
}

function initMetricInfo() {
  const tooltip = document.createElement("div");
  tooltip.id = "metricInfoTooltip";
  tooltip.className = "metric-info-tooltip";
  tooltip.setAttribute("role", "tooltip");
  tooltip.hidden = true;
  document.body.appendChild(tooltip);
  let active = null;
  const hide = () => {
    active?.removeAttribute("aria-describedby");
    active = null;
    tooltip.hidden = true;
  };
  const reposition = () => {
    if (!active) return;
    const anchor = active.getBoundingClientRect();
    if (!anchor.width || overlayStack.length) { hide(); return; }
    tooltip.hidden = anchor.bottom < 0 || anchor.top > innerHeight;
    if (tooltip.hidden) return;
    const width = tooltip.offsetWidth, height = tooltip.offsetHeight;
    const left = Math.max(12, Math.min(document.documentElement.clientWidth - width - 12, anchor.left));
    const top = anchor.bottom + 8 + height <= innerHeight - 12 ? anchor.bottom + 8 : Math.max(12, anchor.top - height - 8);
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  };
  const show = button => {
    if (active !== button) hide();
    active = button;
    tooltip.textContent = button.dataset.tooltip;
    tooltip.hidden = false;
    button.setAttribute("aria-describedby", tooltip.id);
    reposition();
    requestAnimationFrame(reposition);
  };
  document.querySelectorAll(".metric-info[data-tooltip]").forEach(button => {
    button.addEventListener("pointerenter", () => show(button));
    button.addEventListener("pointerleave", () => { if (document.activeElement !== button) hide(); });
    button.addEventListener("focus", () => show(button));
    button.addEventListener("blur", hide);
    button.addEventListener("click", () => show(button));
  });
  document.addEventListener("click", event => { if (active && !active.contains(event.target)) hide(); });
  document.addEventListener("keydown", event => { if (event.key === "Escape") hide(); });
  window.addEventListener("resize", reposition);
  window.addEventListener("scroll", reposition, {passive:true});
}

function planAccountData() {
  const resolver = window.gf2PoolResolver;
  const active = resolver.serverKey(poolMap.serverKey) || resolver.serverKey(poolMap.server);
  return [["定向採購","character",80], ["軍備提升","weapon",70]].map(([source,kind,cap])=>{
    const groups = getPityGroups(source);
    const rows = active ? groups.find(group=>resolver.recordServer(poolMap,group[0],poolMap.server) === active) :
      groups.length === 1 ? groups[0] : null;
    const owned = new Map(aggregateUnitsV12(kind).map(unit => [unit.name, unit.ownedCount]));
    const ids = new Set((rows || []).filter(record => record.rarity === "橙色").map(record => createRecordId(record)));
    const history = getUpJourneys(source).filter(event => ids.has(event.eventId) && event.probabilityEligible);
    const revision = rows?.length ? createRecordId(rows.at(-1)) : null;
    return {owned, history, revision, ...window.gf2RecruitmentTools.latestPity(rows || [],cap,getUpClassification,getRecordPullCount)};
  });
}

recruitmentPlanUI = window.gf2RecruitmentToolsUI.mountPlan({
  targets() {
    const targets = new Map(Object.entries(signatureMap).map(([doll,weapon])=>[doll,{doll,weapon}]));
    for (const entry of [...(poolCatalogData?.entries || []), ...(poolCatalogData?.forecastData?.cnDebuts || [])]) {
      if (!entry.doll) continue;
      const previous = targets.get(entry.doll);
      targets.set(entry.doll, {...previous,doll:entry.doll,weapon:previous?.weapon || entry.weapon});
    }
    return [...targets.values()];
  },
  readAccount: () => accountContext?.accountId || "local",
  readData: planAccountData,
  readSchedule: () => poolCatalogController?.planSchedule() || new Map(),
  onChange: () => poolCatalogController?.refresh(),
  escape: escapeHtml,
  showPage() {
    navigateToPage("catalogPage");
    document.getElementById("openRecruitmentPlan").click();
    window.scrollTo(0, 0);
  },
  portrait: name => {
    const role = characterArtMap.roles?.[name];
    const art = role?.display || characterArtMap.catalogPreviews?.[name]?.path || role?.head;
    return characterIdentityV12(name).watermark + renderVisualArt(art, "plan-art", name);
  }
});
const openRecruitmentReport = window.gf2RecruitmentToolsUI.mountReport({
  readIdentity: () => ({nickname:accountInfo?.name || "",uid:accountInfo?.uid || ""})
});


function initItemPicker() {
  const dialog = document.getElementById("itemPicker");
  const query = document.getElementById("pickerQuery");
  const results = document.getElementById("pickerResults");
  const normalize = value => value.normalize("NFKC").toLowerCase().replace(/[\s·‐‑–—-]/gu,"");
  let select;
  let entries;
  let weapon;

  function filter() {
    const term = normalize(query.value);
    const matches = entries.filter(entry => entry.key.includes(term));
    results.innerHTML = matches.map(({name, paired}) => {
      const art = weapon ? weaponArtMap.weapons?.[name] || weaponArtMap.catalogPreviews?.[name]?.path :
        characterArtMap.roles?.[name]?.head || characterArtMap.catalogPreviews?.[name]?.path;
      return `<button type="button" data-item="${escapeHtml(name)}" aria-pressed="${select.value === name}">
        ${renderVisualArt(art, weapon ? "picker-weapon" : "picker-head", name, "", true)}
        <span><strong>${escapeHtml(name)}</strong><small>${escapeHtml(paired)}</small></span></button>`;
    }).join("") || "<p>找不到符合的項目</p>";
    results.scrollTop = 0;
  }

  function choose(button) {
    if (!button) return;
    select.value = button.dataset.item;
    select.dispatchEvent(new Event("change", {bubbles:true}));
    dialog.close();
    select.focus();
  }

  for (const trigger of document.querySelectorAll("[data-picker]")) {
    trigger.addEventListener("click", () => {
      select = document.getElementById(trigger.dataset.picker);
      weapon = select.id === "externalItemName" && document.getElementById("externalItemType").value === "weapon";
      const pairs = new Map(Object.entries(signatureMap));
      for (const row of [...(poolCatalogData?.entries || []), ...(poolCatalogData?.forecastData?.cnDebuts || [])]) {
        if (row.doll && row.weapon && !pairs.has(row.doll)) pairs.set(row.doll,row.weapon);
      }
      const lookup = weapon ? new Map([...pairs].map(([name, item]) => [item,name])) : pairs;
      entries = [...select.options].filter(option => option.value && !option.disabled).map(option => {
        const name = option.value;
        const paired = lookup.get(name) || "";
        return {name, paired, key:normalize(name) + "|" + normalize(paired)};
      });
      document.getElementById("pickerTitle").textContent = weapon ? "選擇武器" : "選擇人形";
      query.value = "";
      filter();
      dialog.showModal();
      query.focus();
    });
  }
  query.addEventListener("input", filter);
  query.addEventListener("keydown", event => {
    if (event.isComposing) return;
    const first = results.querySelector("button");
    if (event.key === "ArrowDown") first?.focus();
    if (event.key === "Enter") {
      event.preventDefault();
      choose(first);
    }
  });
  results.addEventListener("click", event => choose(event.target.closest("[data-item]")));
}

initItemPicker();
initLayoutControls();
initCardScroll();
async function initializeApp() {
  await refreshAccountSwitcher();
  await loadRecords();
  await loadConfigToUI();
}
window.addEventListener("DOMContentLoaded", () => runAccountOperation(initializeApp), {once:true});
void showLaunchUpdateNotice();
