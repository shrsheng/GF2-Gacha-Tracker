const { app, BrowserWindow, ipcMain, dialog, Menu, shell } = require("electron");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { pathToFileURL } = require("url");
const poolResolver = require("./src/pool-resolver");
const poolCatalog = require("./src/pool-catalog");
const {calendarFile, validateCatalogData} = require("./src/catalog-data-format");
const syncService = require("./src/sync-service");
let activeSync = null;
let pendingIdentityConfirmation = null;
let activeCatalogUpdate=false;
let calendarRefresh = null;
let launchUpdateCheck;


let dataDir;
let dataFile;
let configFile;
let accountsFile;
const bundledItemMapFile = path.join(__dirname, "itemMap.json");
const bundledSignatureMapFile = path.join(__dirname, "signatureMap.json");
const bundledCharacterArtMapFile = path.join(__dirname, "characterArtMap.json");
const bundledWeaponArtMapFile = path.join(__dirname, "weaponArtMap.json");
const bundledOutfitPoolMapFile = path.join(__dirname, "outfitPoolMap.json");
const bundledPoolMapFile = path.join(__dirname, "poolMap.generated.json");
let userItemMapFile;
let userSignatureMapFile;
let userCharacterArtMapFile;
let userWeaponArtMapFile;
let userOutfitPoolMapFile;
let userPoolMapFile;
let dataUpdateStateFile;
let legacyMirrorInitialized = false;
const dataUpdateManifestUrl =
  "https://raw.githubusercontent.com/shrsheng/GF2-Gacha-Tracker/refs/heads/main/data-update-manifest.json";

function initDataPaths() {
  dataDir = path.join(app.getPath("userData"), "data");
  dataFile = path.join(dataDir, "gacha.json");
  configFile = path.join(dataDir, "config.json");
  accountsFile = path.join(dataDir, "accounts.json");
  userItemMapFile = path.join(dataDir, "itemMap.json");
  userSignatureMapFile = path.join(dataDir, "signatureMap.json");
  userCharacterArtMapFile = path.join(dataDir, "characterArtMap.json");
  userWeaponArtMapFile = path.join(dataDir, "weaponArtMap.json");
  userOutfitPoolMapFile = path.join(dataDir, "outfitPoolMap.json");
  userPoolMapFile = path.join(dataDir, "poolMap.generated.json");
  dataUpdateStateFile = path.join(dataDir, "data-update-state.json");


}

function ensureDataFile() {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  recoverCatalogUpdate();

  if (!fs.existsSync(dataFile)) {
    writeJsonAtomic(dataFile, {version:1,records:[]});
  }

  if (!fs.existsSync(configFile)) {
    writeJsonAtomic(configFile, {gachaUrl:"",accessToken:""});
  }

  ensureAccountStore();

  // 新版以 accounts.json 保存多帳號；同時鏡像目前帳號到舊格式，
  // 讓使用者若暫時退回舊版，仍可讀取最近使用帳號的紀錄與設定。
  if (!legacyMirrorInitialized) {
    const store = readAccountStore();
    const account = Array.isArray(store.accounts)
      ? store.accounts.find(item => item.id === store.activeAccountId) || store.accounts[0]
      : null;
    try {writeLegacyCompatibilityFiles(account);} catch(error){console.warn("舊版相容檔更新失敗",error.code||"IO");}
    legacyMirrorInitialized = true;
  }
}

function makeAccountKey(server, uid) {
  return `${String(server || "unknown").trim()}::${String(uid || "legacy").trim()}`;
}

function ensureAccountStore() {
  if (fs.existsSync(accountsFile)) return;
  if (fs.existsSync(accountsFile + ".bak")) {
    const restored = validateAccountStore(readJsonFile(accountsFile + ".bak", null));
    writeJsonAtomic(accountsFile, restored);
    return;
  }
  const legacyData = readJsonFile(dataFile, { records: [] });
  const legacyConfig = readJsonFile(configFile, { gachaUrl: "", accessToken: "" });
  const account = {
    id: makeAccountKey("未設定", "legacy"),
    server: "未設定",
    uid: "legacy",
    name: "原有帳號",
    records: Array.isArray(legacyData.records) ? legacyData.records : [],
    externalAcquisitions: [],
    config: legacyConfig || { gachaUrl: "", accessToken: "" },
    createdAt: new Date().toISOString()
  };
  writeJsonAtomic(accountsFile, {version:1,activeAccountId:account.id,accounts:[account]});
}

function writeFileAtomic(filePath, content) {
  const temporary = filePath + "." + crypto.randomUUID() + ".tmp";
  let handle;
  try {
    handle = fs.openSync(temporary, "wx", 0o600);
    fs.writeFileSync(handle,content);
    fs.fsyncSync(handle);
    fs.closeSync(handle);
    handle = undefined;
    fs.renameSync(temporary,filePath);
  } finally {
    if (handle !== undefined) fs.closeSync(handle);
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

function writeJsonAtomic(filePath,value) {
  writeFileAtomic(filePath,JSON.stringify(value,null,2));
}

function validateAccountStore(store) {
  if (!store || !Array.isArray(store.accounts) || !store.accounts.length ||
      store.accounts.some(account=>!account || typeof account.id!=="string" || !Array.isArray(account.records)) ||
      new Set(store.accounts.map(account=>account.id)).size!==store.accounts.length ||
      !store.accounts.some(account=>account.id===store.activeAccountId)) {
    throw new Error("帳號資料格式異常。請保留 accounts.json 與 accounts.json.bak 後進行恢復。");
  }
  return store;
}

function readAccountStore() {
  try {return validateAccountStore(readJsonFile(accountsFile,null));}
  catch (_) {throw new Error("無法讀取帳號資料。請保留 accounts.json 與 accounts.json.bak，避免覆蓋原始紀錄。");}
}

function loadAccountStore() {
  ensureDataFile();
  const store = readAccountStore();
  store.accounts.forEach(account => {
    if (!Array.isArray(account.externalAcquisitions)) account.externalAcquisitions = [];
    if (!Number.isInteger(account.revision)) account.revision=0;
    if (!Number.isFinite(Date.parse(account.lastSync?.at))) {
      const latest = Object.values(account.syncState?.pools || {}).reduce((last, pool) => {
        const timestamp = Date.parse(pool?.lastSuccess);
        return Number.isFinite(timestamp) ? Math.max(last, timestamp) : last;
      }, -Infinity);
      if (Number.isFinite(latest)) account.lastSync = {at:new Date(latest).toISOString()};
    }
  });
  return store;
}

function saveAccountStore(store) {
  validateAccountStore(store);
  if (fs.existsSync(accountsFile)) {
    const previous=readAccountStore();
    writeJsonAtomic(accountsFile + ".bak",{...previous,accounts:previous.accounts.map(account=>({
      ...account,config:{gachaUrl:"",accessToken:""}
    }))});
  }
  writeJsonAtomic(accountsFile,store);
}

function writeLegacyCompatibilityFiles(account) {
  if (!account || !dataFile || !configFile) return;
  writeJsonAtomic(dataFile,{version:1,records:account.records});
  writeJsonAtomic(configFile,account.config || {gachaUrl:"",accessToken:""});
}

function saveAccountStoreAndMirror(store) {
  saveAccountStore(store);
  // The authoritative account store has committed. A legacy mirror failure
  // must not turn a successful commit into an ambiguous apparent failure.
  try {writeLegacyCompatibilityFiles(getActiveAccount(store));}
  catch(error){console.warn("舊版相容檔更新失敗",error.code||"IO");}
}

function assertNoSync() {
  if(activeSync) throw new Error("同步進行中，請等待或取消同步後再操作。");
  if(activeCatalogUpdate) throw new Error("資料表更新中，請稍後再操作。");
}

function requireExpectedAccount(store, expected) {
  const account=getActiveAccount(store);
  if(!account) throw new Error("尚未建立帳號");
  if(!expected || account.id!==expected.accountId || account.revision!==expected.revision) {
    throw new Error("帳號或資料已變更，請重新載入後再操作。");
  }
  return account;
}

function markAccountChanged(account) {
  account.revision=(account.revision||0)+1;
  delete account.syncState;
}

function syncEndpointKey(url) {
  return crypto.createHash("sha256").update(String(url||"")).digest("hex");
}

function validateRecordArray(records) {
  if (!Array.isArray(records) || records.some(record=>!record || typeof record!=="object" ||
    Array.isArray(record) || typeof record.time!=="string" || typeof record.source!=="string" || !record.source ||
    !Number.isFinite(Date.parse(record.time)) ||
    ["name","rarity","type"].some(key=>record[key]!=null && typeof record[key]!=="string") ||
    (record.summaryOnly && (!Number.isInteger(Number(record.pullCount)) || Number(record.pullCount)<=0)))) {
    throw new Error("抽卡紀錄格式錯誤，原有資料已保留。");
  }
}

function getActiveAccount(store = loadAccountStore()) {
  return store.accounts.find(account => account.id === store.activeAccountId) || store.accounts[0] || null;
}

const iconPath = path.join(__dirname, "assets", "icon.ico");


function createWindow() {
  const win = new BrowserWindow({
    width: 1000,
    height: 700,
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.webContents.setWindowOpenHandler(() => ({action:"deny"}));
  win.webContents.on("will-navigate", event => event.preventDefault());
  win.loadFile(path.join(__dirname, "src", "index.html"));
}

function compareCatalogVersions(left, right) {
  const parse = value => /^\d+(?:\.\d+)*$/.test(String(value || "")) ? String(value).split(".").map(Number) : null;
  const a = parse(left), b = parse(right);
  if (!a || !b) return null;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0) ? 1 : -1;
  }
  return 0;
}

function preferManagedUserCatalog() {
  const installed=readJsonFile(dataUpdateStateFile,null);
  const bundled=readJsonFile(path.join(__dirname,"data-update-manifest.json"),null);
  return !!installed && (compareCatalogVersions(installed.version, bundled?.version) ?? -1) >= 0;
}

function loadItemMap() {
  const bundledMap = fs.existsSync(bundledItemMapFile)
    ? JSON.parse(fs.readFileSync(bundledItemMapFile, "utf-8"))
    : {};
  const userMap = userItemMapFile && fs.existsSync(userItemMapFile)
    ? JSON.parse(fs.readFileSync(userItemMapFile, "utf-8"))
    : {};

  // 使用者資料夾可能留有舊版 itemMap。保留線上更新內容，同時補入新版程式
  // 隨附但舊表缺少的物件，避免升級後仍顯示「未知道具」。
  return preferManagedUserCatalog()
    ? { ...bundledMap, ...userMap }
    : { ...userMap, ...bundledMap };
}

function readJsonFile(filePath, fallback) {
  if (!filePath || !fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, "utf-8"));
}

function poolArchivePath(relativePath) {
  return path.join(__dirname, relativePath);
}

function mergeStoredPoolArchive(relativePath, incoming = null) {
  const bundled = readJsonFile(poolArchivePath(relativePath), {pools: []});
  const user = readJsonFile(path.join(dataDir, relativePath), {pools: []});
  return poolResolver.mergePools(bundled, user, incoming);
}

function savePoolArchive(relativePath, archive) {
  const destination = path.join(dataDir, relativePath);
  const content = JSON.stringify(archive, null, 2);
  if (fs.existsSync(destination) && fs.readFileSync(destination, "utf8") === content) return;
  writeFileAtomic(destination,content);
}

function mergeDataMap(bundledFile, userFile, nestedKeys = []) {
  const bundled = readJsonFile(bundledFile, {});
  const user = readJsonFile(userFile, {});
  const preferUser=preferManagedUserCatalog();
  const merged = preferUser?{...bundled,...user}:{...user,...bundled};
  nestedKeys.forEach(key => {
    const bundledGroup = bundled[key] || {};
    const userGroup = user[key] || {};
    merged[key] = preferUser?{...bundledGroup,...userGroup}:{...userGroup,...bundledGroup};
    Object.keys(merged[key]).forEach(entryKey => {
      const bundledEntry = bundledGroup[entryKey];
      const userEntry = userGroup[entryKey];
      if (bundledEntry && userEntry && typeof bundledEntry === "object" && typeof userEntry === "object" && !Array.isArray(bundledEntry) && !Array.isArray(userEntry)) {
        merged[key][entryKey] = preferUser?{...bundledEntry,...userEntry}:{...userEntry,...bundledEntry};
      }
    });
  });
  return merged;
}

function resolveDownloadedAsset(assetPath, preferUser) {
  if (typeof assetPath !== "string" || !assetPath.startsWith("../assets/")) return assetPath;
  const relativePath = assetPath.slice("../assets/".length);
  const downloadedPath = path.join(dataDir, "assets", relativePath);
  const bundledPath = path.join(__dirname, "assets", relativePath);
  if (!(preferUser || !fs.existsSync(bundledPath))) return assetPath;
  const image = fs.statSync(downloadedPath, {throwIfNoEntry: false});
  if (!image?.isFile()) return assetPath;
  const url = pathToFileURL(downloadedPath);
  url.searchParams.set("updated", String(image.mtimeMs));
  return url.href;
}

function resolveMapAssetPaths(value, preferUser = preferManagedUserCatalog()) {
  if (Array.isArray(value)) return value.map(child => resolveMapAssetPaths(child, preferUser));
  if (!value || typeof value !== "object") return resolveDownloadedAsset(value, preferUser);
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, resolveMapAssetPaths(child, preferUser)])
  );
}

function validateUpdatePath(relativePath) {
  const original = String(relativePath || "");
  const normalized = path.posix.normalize(original);
  if (!normalized || original.includes("\\") || original.includes(":") ||
      normalized.startsWith("../") || path.isAbsolute(normalized)) {
    throw new Error(`更新清單包含不安全路徑：${relativePath}`);
  }
  const mapFiles=new Set(["itemMap.json","signatureMap.json","characterArtMap.json","weaponArtMap.json",
    "outfitPoolMap.json","poolMap.generated.json","poolHistory.json",calendarFile]);
  if (!mapFiles.has(normalized) && !(normalized.startsWith("assets/") && /\.(png|webp|jpe?g)$/i.test(normalized))) {
    throw new Error(`不支援的更新檔案格式：${relativePath}`);
  }
  return normalized;
}

function readPoolCalendar() {
  const bundledVersion = readJsonFile(path.join(__dirname, "data-update-manifest.json"), null)?.version;
  const bundled = {version: bundledVersion, data: readJsonFile(path.join(__dirname, calendarFile), null)};
  const installed = readJsonFile(dataUpdateStateFile, null);
  const local = {version: installed?.calendarVersion, data: readJsonFile(path.join(dataDir, calendarFile), null)};
  const cached = readJsonFile(path.join(dataDir, "calendar-cache.json"), null);
  return [local, cached, bundled].filter(entry => entry?.version && poolCatalog.validateData(entry.data))
    .sort((a, b) => compareCatalogVersions(b.version, a.version) ?? 0)[0] || bundled;
}

async function refreshPoolCalendar() {
  const current = readPoolCalendar();
  const manifest = await downloadDataManifest();
  const file = manifest.calendar;
  if (file && file.path !== calendarFile) throw new Error("卡池時程路徑錯誤");
  if (!file || compareCatalogVersions(manifest.version, current.version) !== 1) return {changed: false};
  const url = new URL(file.url || calendarFile, manifest.baseUrl || new URL(".", dataUpdateManifestUrl));
  if (url.protocol !== "https:") throw new Error("時程更新網址必須使用 HTTPS");
  const response = await fetch(url.href, {cache: "no-store", signal: AbortSignal.timeout(15_000)});
  if (!response.ok) throw new Error(`下載卡池時程失敗（HTTP ${response.status}）`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > 2 * 1024 * 1024 || crypto.createHash("sha256").update(buffer).digest("hex") !== String(file.sha256 || "").toLowerCase()) {
    throw new Error("卡池時程校驗失敗");
  }
  const data = JSON.parse(buffer.toString("utf8"));
  validateCatalogData(calendarFile, data);
  if (compareCatalogVersions(manifest.version, readPoolCalendar().version) !== 1) return {changed: false};
  writeFileAtomic(path.join(dataDir, "calendar-cache.json"), JSON.stringify({version: manifest.version, data}));
  return {changed: true};
}

ipcMain.handle("load-pool-catalog", () => {
  ensureDataFile();
  return readPoolCalendar().data;
});

ipcMain.handle("refresh-pool-catalog", async () => {
  ensureDataFile();
  if (activeCatalogUpdate) return {changed: false};
  if (!calendarRefresh) calendarRefresh = refreshPoolCalendar().finally(() => { calendarRefresh = null; });
  return calendarRefresh;
});

function catalogUpdateJournalPath() {
  return path.join(dataDir,"catalog-update-journal.json");
}

function recoverCatalogUpdate() {
  const journalPath=catalogUpdateJournalPath();
  if(!fs.existsSync(journalPath)) return;
  const journal=readJsonFile(journalPath,null);
  if(!journal || !/^catalog-rollback-[a-f0-9-]+$/.test(journal.directory) || !Array.isArray(journal.files)) {
    throw new Error("資料表更新恢復資訊異常，請保留資料目錄。");
  }
  const rollback=path.join(dataDir,journal.directory);
  journal.files.forEach((entry,index)=>{
    const relative=entry.path==="data-update-state.json"?entry.path:validateUpdatePath(entry.path);
    const destination=path.join(dataDir,relative);
    if(entry.existed){
      fs.mkdirSync(path.dirname(destination),{recursive:true});
      writeFileAtomic(destination,fs.readFileSync(path.join(rollback,String(index))));
    } else if(fs.existsSync(destination)) fs.unlinkSync(destination);
  });
  fs.unlinkSync(journalPath);
  fs.rmSync(rollback,{recursive:true,force:true});
}

function commitCatalogUpdate(files,state) {
  const changes=[...files,{relativePath:"data-update-state.json",buffer:Buffer.from(JSON.stringify(state,null,2))}];
  const directory="catalog-rollback-"+crypto.randomUUID();
  const rollback=path.join(dataDir,directory);
  fs.mkdirSync(rollback);
  const journal={directory,files:[]};
  try {
    changes.forEach((file,index)=>{
      const destination=path.join(dataDir,file.relativePath);
      const existed=fs.existsSync(destination);
      if(existed) writeFileAtomic(path.join(rollback,String(index)),fs.readFileSync(destination));
      journal.files.push({path:file.relativePath,existed});
    });
    writeJsonAtomic(catalogUpdateJournalPath(),journal);
    for(const file of changes){
      const destination=path.join(dataDir,file.relativePath);
      fs.mkdirSync(path.dirname(destination),{recursive:true});
      writeFileAtomic(destination,file.buffer);
    }
    fs.unlinkSync(catalogUpdateJournalPath());
  } catch(error) {
    if(fs.existsSync(catalogUpdateJournalPath())) recoverCatalogUpdate();
    throw error;
  } finally {
    if(!fs.existsSync(catalogUpdateJournalPath())) fs.rmSync(rollback,{recursive:true,force:true});
  }
}

async function downloadDataManifest() {
  const response = await fetch(dataUpdateManifestUrl, { cache: "no-store", signal:AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`下載更新清單失敗（HTTP ${response.status}）`);
  const manifest = await response.json();
  if (!manifest || !Array.isArray(manifest.files)) throw new Error("更新清單格式錯誤");
  return manifest;
}

function loadConfig() {
  const account = getActiveAccount();
  const config=account?.config||{};
  return {gachaUrl:config.gachaUrl||"",hasAccessToken:!!config.accessToken,
    verificationRequired:account?.syncVerificationRequired===true && account.records.length>0};
}

function saveConfig(config, expected) {
  assertNoSync();
  const store = loadAccountStore();
  const account = requireExpectedAccount(store,expected);
  const previousUrl=account.config?.gachaUrl;
  const previousToken=account.config?.accessToken;
  const nextConfig = {...account.config,...config};
  let syncUrl;
  try {syncUrl = new URL(nextConfig.gachaUrl);} catch (_) {throw new Error("同步網址格式錯誤");}
  if (syncUrl.protocol !== "https:") throw new Error("同步網址必須使用 HTTPS");
  if (typeof nextConfig.accessToken !== "string" || !nextConfig.accessToken.trim()) throw new Error("請輸入有效的同步授權憑證");
  account.config = nextConfig;
  if(previousUrl!==account.config.gachaUrl || previousToken!==account.config.accessToken) {
    const nextUrl=account.config.gachaUrl;
    const previousRegion=poolResolver.serverKeyFromUrl(previousUrl);
    const sameEndpoint=previousUrl===nextUrl ||
      (previousRegion && previousRegion===poolResolver.serverKeyFromUrl(nextUrl));
    // Credential changes do not invalidate known history when the endpoint
    // remains in the same region. Treat the retained anchors as candidates
    // until the new credential is checked against the server.
    if(sameEndpoint && account.syncState?.endpoint===syncEndpointKey(previousUrl)) {
      account.syncState.endpoint=syncEndpointKey(nextUrl);
    } else {
      delete account.syncState;
    }
    account.revision++;
    account.syncVerificationRequired=account.records.length>0;
  }
  saveAccountStoreAndMirror(store);
}

function formatTime(timestamp) {
  const time = new Date(timestamp * 1000);

  return (
    time.getFullYear() + "-" +
    String(time.getMonth() + 1).padStart(2, "0") + "-" +
    String(time.getDate()).padStart(2, "0") + " " +
    String(time.getHours()).padStart(2, "0") + ":" +
    String(time.getMinutes()).padStart(2, "0") + ":" +
    String(time.getSeconds()).padStart(2, "0")
  );
}

function normalizeRemoteRecord(remote, poolType, serverKey = null, itemMap = loadItemMap()) {

  const itemId = String(remote.item_id ?? remote.item);
  const timestamp = remote.gacha_timestamp ?? remote.timestamp ?? remote.time;
  const itemInfo = itemMap[itemId];

  const sourceMap = {
    1: "常規採購",
    2: "卡池2",
    3: "定向採購",
    4: "軍備提升",
    5: "新手採購",
    6: "自選人形",
    7: "自選武器",
    8: "神秘箱",
    9: "新裝採購"
  };

  const itemName = itemInfo?.name || `未知道具(${itemId})`;
  let itemType = itemInfo?.type || "未知";
  if (poolType === 8) itemType = "神秘箱獎勵";
  if (poolType === 9) {
    if (itemName.startsWith("衣裝·")) itemType = "服裝";
    else if (itemName.startsWith("塗裝·")) itemType = "塗裝";
    else itemType = "服裝池獎勵";
  }

  return {
    pageOrder: remote.pageOrder,
    pageIndex: remote.pageIndex,
    nextKey: remote.nextKey,

    id: `${poolType}_${remote.pool_id}_${itemId}_${timestamp}_${remote.drawIndex ?? 0}`,
    drawIndex: remote.drawIndex ?? 0,

    itemId,
    poolId: remote.pool_id,
    poolType,
    itemNum: Number(remote.item_num ?? 1),
    rawTimestamp: timestamp,
    serverKey,
    ...(remote.selectedItemId != null || remote.selected_item_id != null
      ? {selectedItemId: remote.selectedItemId ?? remote.selected_item_id} : {}),
    time: formatTime(poolResolver.timestamp({rawTimestamp:timestamp})),
    source: sourceMap[poolType] || `卡池${poolType}`,
    type: itemType,
    name: itemName,
    rarity: itemInfo?.rarity || "未知"
  };
}

ipcMain.handle("load-config", () => {
  return loadConfig();
});

ipcMain.handle("save-config", (event, config, expected) => {
  saveConfig(config, expected);
  return true;
});

ipcMain.handle("open-data-folder", async () => {
  fs.mkdirSync(dataDir, {recursive: true});
  const error = await shell.openPath(dataDir);
  if (error) throw new Error(error);
});

ipcMain.handle("update-item-map", async () => {
  assertNoSync();
  ensureDataFile();
  activeCatalogUpdate=true;
  try {
    const manifest=await downloadDataManifest();
    const bundledVersion=readJsonFile(path.join(__dirname,"data-update-manifest.json"),null)?.version;
    const installed = readJsonFile(dataUpdateStateFile, null);
    const installedVersion = installed?.version;
    if (compareCatalogVersions(manifest.version, manifest.version) === null) throw new Error("資料更新清單的版本格式錯誤");
    if ([bundledVersion,installedVersion].some(version => compareCatalogVersions(manifest.version,version) === -1)) {
      throw new Error("線上資料版本較舊，已保留目前的資料表");
    }
    const baseUrl=String(manifest.baseUrl||new URL(".",dataUpdateManifestUrl).href);
    const pendingFiles=[],paths=new Set();
    const archiveDigests = {};
    let totalBytes=0,unchangedCount=0;
    if (manifest.calendar && manifest.calendar.path !== calendarFile) throw new Error("卡池時程路徑錯誤");
    const entries = manifest.calendar ? [...manifest.files, manifest.calendar] : manifest.files;
    for (const file of entries) {
      const relativePath=validateUpdatePath(file.path);
      if(paths.has(relativePath)) throw new Error("資料更新清單含重複檔案");
      paths.add(relativePath);
      if(!/^[a-f0-9]{64}$/i.test(String(file.sha256||""))) throw new Error("資料更新清單缺少校驗值");
      const sourceHash = file.sha256.toLowerCase();
      const destination=path.join(dataDir,relativePath);
      const local=fs.existsSync(destination)?destination:path.join(__dirname,relativePath);
      const localHash = fs.existsSync(local) ? crypto.createHash("sha256").update(fs.readFileSync(local)).digest("hex") : null;
      const previousArchive = installed?.archiveDigests?.[relativePath];
      const archiveMatches = localHash && previousArchive?.source === sourceHash && previousArchive.stored === localHash;
      if (localHash === sourceHash || archiveMatches) {
        if (archiveMatches) archiveDigests[relativePath] = previousArchive;
        unchangedCount++;
        continue;
      }
      const fileUrl=new URL(file.url||relativePath,baseUrl);
      if(fileUrl.protocol!=="https:") throw new Error("資料更新網址必須使用 HTTPS");
      const bundledPath = path.join(__dirname, relativePath);
      let buffer;
      const poolArchive = relativePath === "poolMap.generated.json" || relativePath === "poolHistory.json";
      if ((poolArchive || relativePath.startsWith("assets/")) && local === destination && fs.existsSync(bundledPath)) {
        const bundled = fs.readFileSync(bundledPath);
        if (crypto.createHash("sha256").update(bundled).digest("hex") === sourceHash) buffer = bundled;
      }
      // Account loading also saves merged history. Compare its normalized bytes
      // before counting an unchanged bundled archive as another download.
      if (buffer && poolArchive) {
        const merged = mergeStoredPoolArchive(relativePath, JSON.parse(buffer.toString("utf8")));
        const stored = crypto.createHash("sha256").update(JSON.stringify(merged, null, 2)).digest("hex");
        if (stored === localHash) {
          archiveDigests[relativePath] = {source:sourceHash, stored};
          unchangedCount++;
          continue;
        }
      }
      const restored = Boolean(buffer);
      if (!buffer) {
        const response=await fetch(fileUrl.href,{cache:"no-store",signal:AbortSignal.timeout(30000)});
        if(!response.ok) throw new Error(`下載 ${relativePath} 失敗（HTTP ${response.status}）`);
        buffer = Buffer.from(await response.arrayBuffer());
      }
      totalBytes+=buffer.length;
      if(buffer.length>50*1024*1024||totalBytes>200*1024*1024) throw new Error("資料更新檔案超過大小限制");
      if(crypto.createHash("sha256").update(buffer).digest("hex")!==sourceHash) throw new Error(`${relativePath} 校驗失敗`);
      if(relativePath.endsWith(".json")) {
        validateCatalogData(relativePath, JSON.parse(buffer.toString("utf8")));
      }
      pendingFiles.push({relativePath,buffer,sourceHash,restored,added: !localHash});
    }

    // Validate every download before touching the active catalog. Periods
    // retain their historical archive; a journal permits recovery after I/O
    // failure or interruption during the multi-file commit.
    for(const file of pendingFiles){
      if(!["poolMap.generated.json","poolHistory.json"].includes(file.relativePath)) continue;
      const incoming=JSON.parse(file.buffer.toString("utf8"));
      if(!Array.isArray(incoming.pools)) throw new Error("卡池資料格式錯誤");
      file.buffer=Buffer.from(JSON.stringify(mergeStoredPoolArchive(file.relativePath,incoming),null,2));
      archiveDigests[file.relativePath] = {
        source: file.sourceHash,
        stored: crypto.createHash("sha256").update(file.buffer).digest("hex")
      };
    }
    const calendarVersion = paths.has(calendarFile) ? manifest.version : installed?.calendarVersion;
    const changes = pendingFiles.map(({relativePath, restored, added}) => ({
      path: relativePath, action: restored ? "restored" : added ? "added" : "replaced"
    }));
    const images = changes.filter(file => file.path.startsWith("assets/"));
    commitCatalogUpdate(pendingFiles, {version: manifest.version, updatedAt: new Date().toISOString(),
      files: [...paths], calendarVersion, archiveDigests, changes});
    return {version: manifest.version, count: Object.keys(loadItemMap()).length,
      fileCount: changes.length, unchangedCount, imageCount: images.length,
      added: images.filter(file => file.action === "added").length,
      replaced: images.filter(file => file.action === "replaced").length,
      restored: images.filter(file => file.action === "restored").length,
      tables: changes.filter(file => file.path.endsWith(".json")).map(file => file.path)};
  } finally {
    activeCatalogUpdate=false;
  }
});

ipcMain.handle("load-records", () => {
  const account = getActiveAccount();
  return Array.isArray(account?.records) ? account.records : [];
});

ipcMain.handle("list-accounts", () => {
  const store = loadAccountStore();
  return {
    activeAccountId: store.activeAccountId,
    accounts: store.accounts.map(account => ({
      id: account.id,
      server: account.server,
      uid: account.uid,
      name: account.name,
      recordCount: Array.isArray(account.records) ? account.records.length : 0
    }))
  };
});

ipcMain.handle("create-account", (event, input) => {
  assertNoSync();
  const server = String(input?.server || "").trim();
  const uid = String(input?.uid || "").trim();
  const name = String(input?.name || "").trim() || uid;
  if (!server || !uid) throw new Error("伺服器與 UID 為必填");
  if (server.length > 30 || uid.length > 40 || name.length > 40) throw new Error("帳號資料過長");

  const store = loadAccountStore();
  const id = makeAccountKey(server, uid);
  if (store.accounts.some(account => account.id === id)) throw new Error("此伺服器與 UID 已存在");
  store.accounts.push({ id, server, uid, name, records: [], externalAcquisitions: [], config: { gachaUrl: "", accessToken: "" }, createdAt: new Date().toISOString() });
  store.activeAccountId = id;
  saveAccountStoreAndMirror(store);
  return id;
});

ipcMain.handle("update-active-account", (event, input) => {
  assertNoSync();
  const server = String(input?.server || "").trim();
  const uid = String(input?.uid || "").trim();
  const name = String(input?.name || "").trim() || uid;
  if (!server || !uid) throw new Error("伺服器與 UID 為必填");
  if (server.length > 30 || uid.length > 40 || name.length > 40) throw new Error("帳號資料過長");

  const store = loadAccountStore();
  const account = getActiveAccount(store);
  if (!account) throw new Error("尚未建立帳號");
  const nextId = makeAccountKey(server, uid);
  if (store.accounts.some(item => item !== account && item.id === nextId)) throw new Error("此伺服器與 UID 已存在");
  if(account.id!==nextId) {
    markAccountChanged(account);
    delete account.lastSync;
    account.syncVerificationRequired=account.records.length>0;
  }
  account.id = nextId;
  account.server = server;
  account.uid = uid;
  account.name = name;
  store.activeAccountId = nextId;
  saveAccountStoreAndMirror(store);
  return nextId;
});

ipcMain.handle("update-account", (event, accountId, input) => {
  assertNoSync();
  const server = String(input?.server || "").trim();
  const uid = String(input?.uid || "").trim();
  const name = String(input?.name || "").trim() || uid;
  if (!server || !uid) throw new Error("伺服器與 UID 為必填");
  if (server.length > 30 || uid.length > 40 || name.length > 40) throw new Error("帳號資料過長");

  const store = loadAccountStore();
  const account = store.accounts.find(item => item.id === accountId);
  if (!account) throw new Error("找不到指定帳號");
  const nextId = makeAccountKey(server, uid);
  if (store.accounts.some(item => item !== account && item.id === nextId)) throw new Error("此伺服器與 UID 已存在");
  const wasActive = store.activeAccountId === account.id;
  if(account.id!==nextId) {
    markAccountChanged(account);
    delete account.lastSync;
    account.syncVerificationRequired=account.records.length>0;
  }
  account.id = nextId;
  account.server = server;
  account.uid = uid;
  account.name = name;
  if (wasActive) store.activeAccountId = nextId;
  saveAccountStoreAndMirror(store);
  return nextId;
});

ipcMain.handle("delete-account", (event, accountId) => {
  assertNoSync();
  const store = loadAccountStore();
  if (store.accounts.length <= 1) throw new Error("至少需要保留一個帳號");
  const index = store.accounts.findIndex(account => account.id === accountId);
  if (index < 0) throw new Error("找不到指定帳號");
  const wasActive = store.activeAccountId === accountId;
  store.accounts.splice(index, 1);
  if (wasActive) store.activeAccountId = store.accounts[0].id;
  saveAccountStoreAndMirror(store);
  return { activeAccountId: store.activeAccountId, activeChanged: wasActive };
});

ipcMain.handle("switch-account", (event, accountId) => {
  assertNoSync();
  const store = loadAccountStore();
  if (!store.accounts.some(account => account.id === accountId)) throw new Error("找不到指定帳號");
  store.activeAccountId = accountId;
  saveAccountStoreAndMirror(store);
  return true;
});

ipcMain.handle("load-signature-map", () => {
  return mergeDataMap(bundledSignatureMapFile, userSignatureMapFile);
});

ipcMain.handle("load-item-map", () => loadItemMap());

ipcMain.handle("load-character-art-map", () => {
  return resolveMapAssetPaths(mergeDataMap(
    bundledCharacterArtMapFile,
    userCharacterArtMapFile,
    ["roles", "wallpapers"]
  ));
});

ipcMain.handle("load-weapon-art-map", () => {
  return resolveMapAssetPaths(mergeDataMap(
    bundledWeaponArtMapFile,
    userWeaponArtMapFile,
    ["weapons"]
  ));
});

function reportArtData(assetPath, preferUser = preferManagedUserCatalog()) {
  if (typeof assetPath !== "string" || !assetPath.startsWith("../assets/")) return null;
  const relative = assetPath.slice("../assets/".length);
  if (!/^(?:[\w-]+\/)*[\w.-]+\.(?:png|webp|jpe?g)$/i.test(relative)) return null;
  const resolved = resolveDownloadedAsset(assetPath, preferUser);
  const root = resolved === assetPath ? path.join(__dirname, "assets") : path.join(dataDir, "assets");
  const file = path.join(root, relative);
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 12 * 1024 * 1024) return null;
    // Unpacked images can resolve via the app.asar path, which Electron
    // already confines to the packaged data. Guard downloaded links too.
    if (resolved !== assetPath) {
      const local = path.relative(fs.realpathSync(root), fs.realpathSync(file));
      if (!local || local.startsWith(".." + path.sep) || path.isAbsolute(local)) return null;
    }
    const ext = path.extname(file).slice(1).toLowerCase();
    const format = ext === "jpg" ? "jpeg" : ext;
    return `data:image/${format};base64,${fs.readFileSync(file).toString("base64")}`;
  } catch (_) {return null;}
}

ipcMain.handle("load-recruitment-report-art", (_event, name) => {
  const characters = mergeDataMap(bundledCharacterArtMapFile, userCharacterArtMapFile, ["roles", "wallpapers"]);
  const role = Object.hasOwn(characters.roles || {}, name) ? characters.roles[name] : null;
  const profiles = characters.profiles?.roles || {};
  const profile = profiles[role?.officialId] || Object.values(profiles).find(entry => entry.name === name);
  const teams = characters.profiles?.teams || {};
  const team = Object.hasOwn(teams, profile?.team) ? teams[profile.team] : null;
  const preferUser = preferManagedUserCatalog();
  const illustration = reportArtData(role?.illustration,preferUser);
  const layout = illustration ? characters.presentation?.[role.illustration] : null;
  const doll = illustration || reportArtData(role?.display,preferUser) ||
    reportArtData(role?.head,preferUser);
  return {doll, layout, closeup:reportArtData(role?.closeup,preferUser),
    emblem:reportArtData(team?.logo, preferUser), team:team?.name, inset:team?.inset};
});

ipcMain.handle("save-recruitment-report", async (_event, name, bytes) => {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > 10 * 1024 * 1024) throw new Error("戰報圖片格式無效");
  const png = Buffer.from(bytes);
  if (png.length < 33 || !png.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ||
    png.readUInt32BE(8) !== 13 || png.toString("ascii", 12, 16) !== "IHDR") throw new Error("戰報圖片格式無效");
  const safeName = String(name || "").replace(/[<>:"/\\|?*\u0000-\u001f]/g,"").trim().slice(0,40) || "招募";
  const result = await dialog.showSaveDialog({title:"匯出抽卡戰報",
    defaultPath:`GF2GT-${safeName}-戰報.png`, filters:[{name:"PNG 圖片",extensions:["png"]}]});
  if (result.canceled) return false;
  writeFileAtomic(result.filePath,png);
  return true;
});

ipcMain.handle("load-outfit-pool-map", () => {
  return resolveMapAssetPaths(mergeDataMap(
    bundledOutfitPoolMapFile,
    userOutfitPoolMapFile,
    ["pools", "itemMatchers"]
  ));
});

function loadPoolMapForAccount(account) {
  const table = mergeStoredPoolArchive("poolMap.generated.json");
  const history = mergeStoredPoolArchive("poolHistory.json");
  savePoolArchive("poolMap.generated.json", table);
  savePoolArchive("poolHistory.json", history);
  return {...poolResolver.mergePools(table,history),
    server:account?.server,serverKey:poolResolver.serverKeyFromUrl(account?.config?.gachaUrl)};
}

ipcMain.handle("load-pool-map",()=>loadPoolMapForAccount(getActiveAccount()));

ipcMain.handle("load-account-snapshot",()=>{
  const account=getActiveAccount();
  return {accountId:account.id,revision:account.revision,records:account.records,
    externalAcquisitions:account.externalAcquisitions,poolMap:loadPoolMapForAccount(account),
    account:{server:account.server,uid:account.uid,name:account.name,lastSync:account.lastSync || null}};
});

ipcMain.handle("save-records", (event, records, expected, entries) => {
  assertNoSync();
  const store = loadAccountStore();
  const account = requireExpectedAccount(store,expected);
  validateRecordArray(records);
  if(entries!==undefined && !Array.isArray(entries)) throw new Error("額外獲取格式錯誤");
  account.records = records;
  if(entries!==undefined) account.externalAcquisitions=entries;
  markAccountChanged(account);
  saveAccountStoreAndMirror(store);
  return {accountId:account.id,revision:account.revision};
});

ipcMain.handle("load-external-acquisitions", () => {
  const account = getActiveAccount();
  return Array.isArray(account?.externalAcquisitions) ? account.externalAcquisitions : [];
});

ipcMain.handle("save-external-acquisitions", (event, entries, expected) => {
  assertNoSync();
  const store = loadAccountStore();
  const account = requireExpectedAccount(store,expected);
  if(!Array.isArray(entries)) throw new Error("額外獲取格式錯誤");
  account.externalAcquisitions = entries;
  account.revision++;
  saveAccountStoreAndMirror(store);
  return {accountId:account.id,revision:account.revision};
});

ipcMain.handle("export-records", async () => {
  const account=getActiveAccount();

  const result = await dialog.showSaveDialog({
    title: "匯出抽卡紀錄",
    defaultPath: "gf2-gacha-backup.json",
    filters: [
      { name: "JSON 檔案", extensions: ["json"] }
    ]
  });

  if (result.canceled) {
    return false;
  }

  fs.writeFileSync(result.filePath, JSON.stringify({ version: 3, account: { server: account.server, uid: account.uid, name: account.name }, records: account.records || [], externalAcquisitions: account.externalAcquisitions || [] }, null, 2), "utf-8");

  return true;
});

ipcMain.handle("sync-account", async (event, {mode="quick",expected,confirmedIdentity=false}={}) => {
  assertNoSync();
  const store=loadAccountStore();
  const account=requireExpectedAccount(store,expected);
  const {gachaUrl,accessToken}=account.config||{};
  if (!gachaUrl || !accessToken) throw new Error("請先完成同步設定");
  let url;
  try {url=new URL(gachaUrl);} catch (_) {throw new Error("同步網址格式錯誤");}
  if (url.protocol!=="https:") throw new Error("同步網址必須使用 HTTPS");
  const server=poolResolver.serverKeyFromUrl(gachaUrl)||account.server;
  const endpoint=syncEndpointKey(gachaUrl);
  const verificationRequired=account.syncVerificationRequired===true && account.records.length>0;
  const manuallyConfirmed=verificationRequired && mode==="full" && confirmedIdentity===true &&
    pendingIdentityConfirmation?.accountId===account.id &&
    pendingIdentityConfirmation.revision===account.revision &&
    pendingIdentityConfirmation.endpoint===endpoint;
  if(confirmedIdentity===true && !manuallyConfirmed) throw new Error("請重新執行帳號驗證，再確認目前遊戲帳號。");
  pendingIdentityConfirmation=null;
  const controller=new AbortController();
  activeSync={accountId:account.id,controller,userCancelled:false};
  const started=Date.now();
  const result={accountId:account.id,addedCount:0,skippedCount:0,updatedCount:0,suspectedExtraCount:0,pages:0,
    networkMs:0,normalizeMs:0,saveMs:0,completed:[],failed:[],cancelled:false,stopReason:null,reusedPages:0,
    verification:{status:verificationRequired?"pending":"not-required",pages:0,canExtend:false,matchedPoolType:null,probes:[]}};
  const activePools=new Map();
  const report=()=>{
    if (!event?.sender?.isDestroyed?.()) event?.sender?.send?.("sync-progress",{
      activePools:[...activePools.values()],completed:result.completed.length,failed:result.failed.length,
      total:syncService.POOL_TYPES.length,verification:{...result.verification}
    });
  };
  const finish=()=>{
    result.completed.sort((a,b)=>a.poolType-b.poolType);
    result.failed.sort((a,b)=>a.poolType-b.poolType);
    result.cancelled=activeSync.userCancelled;
    result.elapsedMs=Date.now()-started;
    return {...result,revision:account.revision,lastSync:account.lastSync || null,
      recordsChanged:!!(result.addedCount||result.updatedCount)};
  };
  try {
    const catalogStart=Date.now();
    const itemMap=loadItemMap();
    result.catalogMs=Date.now()-catalogStart;
    if(account.syncState?.endpoint!==endpoint) account.syncState={endpoint,pools:{}};
    const states=account.syncState.pools||(account.syncState.pools={});
    const plans=new Map();
    const diagnostics=new Map();
    const pageCaches=new Map();
    for(const poolType of syncService.POOL_TYPES) {
      const anchor=states[poolType]?.anchor;
      const valid=Array.isArray(anchor) && anchor.length>=2 &&
        syncService.validateAnchor(anchor,account.records.filter(record=>Number(record.poolType)===poolType),server);
      plans.set(poolType,{anchor:valid?anchor:[],reason:valid?null:
        anchor?.length>=2?"本機同步基準已變更":"尚無快速同步基準"});
      diagnostics.set(poolType,{pages:0,elapsedMs:0});
    }

    // Independent pools have independent cursors. Both verification and data
    // collection use the same bounded worker count.
    async function runPools(types,task) {
      let next=0;
      async function worker() {
        while(!controller.signal.aborted && next<types.length) {
          const poolType=types[next++];
          try {
            await task(poolType);
          } catch(error) {
            controller.abort();
            throw error;
          } finally {
            activePools.delete(poolType);
            report();
          }
        }
      }
      const workers=Array.from({length:Math.min(syncService.POOL_CONCURRENCY,types.length)},()=>worker());
      const settled=await Promise.allSettled(workers);
      const rejected=settled.find(worker=>worker.status==="rejected");
      if(rejected) throw rejected.reason;
    }

    async function fetchForPool(poolType,anchor,verificationOnly=false) {
      const timing=diagnostics.get(poolType);
      const started=Date.now();
      const syncMode=verificationOnly?"verify":anchor.length?"quick":"full";
      activePools.set(poolType,{poolType,pages:timing.pages,count:0,elapsedMs:timing.elapsedMs,mode:syncMode});
      report();
      try {
        const fetched=await syncService.fetchPool({
          fetchImpl:fetch,
          url:gachaUrl,token:accessToken,poolType,signal:controller.signal,
          anchor,verificationOnly,probeBudget:mode==="quick"?syncService.VERIFICATION_PROBE_PAGES:0,
          pageCache:pageCaches.get(poolType),
          normalize:(remote,type)=>normalizeRemoteRecord(remote,type,server,itemMap),
          onRequest:duration=>{
            result.pages++;
            timing.pages++;
            result.networkMs+=duration;
            if(verificationOnly) result.verification.pages++;
          },
          onProgress:progress=>{
            activePools.set(poolType,{...progress,pages:timing.pages,elapsedMs:timing.elapsedMs+progress.elapsedMs,mode:syncMode});
            report();
          }
        });
        result.normalizeMs+=fetched.normalizeMs;
        result.reusedPages+=fetched.reusedPages;
        return fetched;
      } finally {
        timing.elapsedMs+=Date.now()-started;
      }
    }

    function recordFailure(poolType,error,failures) {
      if(controller.signal.aborted) return;
      const failure={poolType,message:syncService.errorMessage(error,controller.signal),kind:error.kind||"request"};
      if(["authorization","rate-limit"].includes(error.kind)) {
        result.failed.push(failure);
        result.stopReason=failure;
        controller.abort();
      } else failures.push(failure);
    }

    const staged=new Map();
    if(verificationRequired && !manuallyConfirmed) {
      const candidates=syncService.POOL_TYPES.filter(type=>syncService.isVerificationAnchor(plans.get(type).anchor))
        .sort((a,b)=>plans.get(b).anchor[0].time-plans.get(a).anchor[0].time);
      const probeFailures=[];
      result.verification.status="probing";
      // Do not write any records or new anchors while the credential is
      // unverified. A complete overlap provides evidence of the same history.
      await runPools(candidates,async poolType=>{
        pageCaches.set(poolType,new Map());
        try {
          staged.set(poolType,await fetchForPool(poolType,plans.get(poolType).anchor,true));
        } catch(error) {
          // Retry a failed probe from a clean cursor if another pool verifies.
          pageCaches.delete(poolType);
          recordFailure(poolType,error,probeFailures);
        }
      });
      result.verification.probes=candidates.filter(type=>staged.has(type)).map(type=>{
        const probe=staged.get(type);
        const reason=probe.mode==="quick"?"歷史紀錄一致":
          ({"probe-budget":"已達首次核對頁數","passed-boundary":"已超過原基準日期","unordered":"服務回傳順序異常"})[probe.verificationStop]||
            "未找到相符的歷史紀錄";
        return {poolType:type,pages:diagnostics.get(type).pages,reason};
      });
      if(controller.signal.aborted) {
        result.verification.status="pending";
        return finish();
      }
      const matchingPool=candidates.find(type=>staged.get(type)?.mode==="quick");
      if(matchingPool===undefined) {
        const canExtend=probeFailures.length>0 || [...staged.values()].some(pool=>pool.verificationStop==="probe-budget");
        result.verification.status="pending";
        result.verification.canExtend=canExtend;
        result.failed.push(...probeFailures);
        result.stopReason={kind:"identity-verification",message:!candidates.length
          ?"缺少可核對的歷史紀錄，請確認遊戲帳號後同步。"
          :canExtend?"暫未確認帳號一致，請繼續驗證。既有紀錄已保留。"
          :"未找到相符的歷史紀錄，請核對遊戲伺服器與 UID 後確認帳號。"};
        if(!canExtend) pendingIdentityConfirmation={accountId:account.id,revision:account.revision,endpoint};
        return finish();
      }
      result.verification.status="verified-history";
      result.verification.matchedPoolType=matchingPool;
    } else if(manuallyConfirmed) {
      result.verification.status="confirmed-user";
    }

    function commitPool(poolType,fetched,reason) {
      if(fetched.verificationStop) throw new Error("帳號驗證分頁尚未完整，無法儲存");
      // Commit synchronously using the latest shared account records. Workers
      // never write from stale snapshots or interleave account-store writes.
      const saveStart=Date.now();
      const merged=fetched.records.length
        ? poolResolver.mergeRecords(account.records,fetched.records,server,true)
        : {records:account.records,addedCount:0,updatedCount:0,skippedCount:0,suspectedExtraCount:0};
      const changed=merged.addedCount||merged.updatedCount;
      const oldAnchor=states[poolType]?.anchor;
      const verificationChanged=account.syncVerificationRequired===true;
      states[poolType]={anchor:fetched.anchor,lastSuccess:new Date().toISOString()};
      account.records=merged.records;
      if(verificationChanged) account.syncVerificationRequired=false;
      if(changed) account.revision++;
      // Keep each completed pool durable, so a later failure or cancellation
      // cannot discard successful pools. The account timestamp is saved once
      // after the run, including when the pull records stay the same.
      if(changed || verificationChanged || JSON.stringify(oldAnchor)!==JSON.stringify(fetched.anchor)) saveAccountStoreAndMirror(store);
      result.saveMs+=Date.now()-saveStart;
      result.addedCount+=merged.addedCount;
      result.skippedCount+=merged.skippedCount;
      result.updatedCount+=merged.updatedCount;
      result.suspectedExtraCount+=merged.suspectedExtraCount;
      result.completed.push({poolType,mode:fetched.mode,count:fetched.count,reason,
        ...diagnostics.get(poolType)});
      pageCaches.delete(poolType);
    }

    await runPools(syncService.POOL_TYPES,async poolType=>{
      const plan=plans.get(poolType);
      const anchor=mode==="full"?[]:plan.anchor;
      const probe=staged.get(poolType);
      let fetched;
      try {
        if(probe && !probe.verificationStop && (mode!=="full" || probe.mode==="full")) {
          fetched=probe;
          result.reusedPages+=probe.pages;
        } else {
          fetched=await fetchForPool(poolType,anchor);
        }
      } catch(error) {
        recordFailure(poolType,error,result.failed);
        return;
      }
      if(controller.signal.aborted) return;
      const reason=fetched.mode==="quick"?null:mode==="full"?"使用者指定完整校驗":
        !fetched.count?"卡池無可讀取紀錄":plan.reason||
        (fetched.ordered?"未找到相符的歷史紀錄":"服務回傳順序異常");
      commitPool(poolType,fetched,reason);
    });
    if (result.completed.length) {
      const savedAt = Date.now();
      account.lastSync = {at:new Date(savedAt).toISOString(),
        partial:activeSync.userCancelled || result.completed.length < syncService.POOL_TYPES.length};
      saveAccountStore(store);
      result.saveMs += Date.now() - savedAt;
    }
    return finish();
  } finally {
    activeSync=null;
  }
});

ipcMain.handle("cancel-sync",()=>{
  if(!activeSync || activeSync.controller.signal.aborted) return false;
  activeSync.userCancelled=true;
  activeSync.controller.abort();
  return true;
});

async function checkAppUpdate() {
  const currentVersion = app.getVersion();

  const response = await fetch(
    "https://api.github.com/repos/shrsheng/GF2-Gacha-Tracker/releases/latest",
    {
      headers: {
        "User-Agent": "GF2-Gacha-Tracker"
      },
      signal: AbortSignal.timeout(15000)
    }
  );

  if (!response.ok) {
    throw new Error("Failed to check latest release");
  }

  const release = await response.json();

  const latestVersion = String(release.tag_name || "")
    .replace(/^v/i, "")
    .trim();

  return {
    currentVersion,
    latestVersion,
    releaseName: release.name || release.tag_name,
    releaseUrl: release.html_url,
    hasUpdate: isNewerVersion(latestVersion, currentVersion)
  };
}

ipcMain.handle("check-app-update", checkAppUpdate);

ipcMain.handle("check-launch-updates", () => {
  ensureDataFile();
  launchUpdateCheck ??= Promise.allSettled([downloadDataManifest(), checkAppUpdate()]).then(([data, release]) => {
    const bundled = readJsonFile(path.join(__dirname, "data-update-manifest.json"), null)?.version;
    const installed = readJsonFile(dataUpdateStateFile, null)?.version;
    const versions = [bundled, installed].filter(version => compareCatalogVersions(version, version) === 0);
    const hasDataUpdate = data.status === "fulfilled" && versions.length > 0
      && versions.every(version => compareCatalogVersions(data.value.version, version) === 1);
    return {hasDataUpdate, hasAppUpdate: release.status === "fulfilled" && release.value.hasUpdate};
  });
  return launchUpdateCheck;
});

ipcMain.handle("open-external-url", async (event, url) => {
  let release;
  try {release = new URL(url);} catch (_) {throw new Error("更新連結格式錯誤");}
  if (release.protocol !== "https:" || release.hostname !== "github.com" ||
      !/^\/shrsheng\/GF2-Gacha-Tracker\/releases(?:\/|$)/i.test(release.pathname)) {
    throw new Error("更新連結並非 GF2GT 官方專案的 GitHub Releases");
  }
  await shell.openExternal(release.href);
  return true;
});

function isNewerVersion(latest, current) {
  const parse = value => String(value).trim().match(/^v?(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/i);
  const a=parse(latest),b=parse(current);
  if(!a||!b) return false;
  for(let i=1;i<=3;i++){
    const leftPart = Number(a[i] ?? 0);
    const rightPart = Number(b[i] ?? 0);
    if (leftPart !== rightPart) return leftPart > rightPart;
  }
  if(!a[4]||!b[4]) return !a[4]&&!!b[4];
  const left=a[4].split("."),right=b[4].split(".");
  for(let i=0;i<Math.max(left.length,right.length);i++){
    if(left[i]===right[i]) continue;
    if(left[i]===undefined||right[i]===undefined) return left[i]!==undefined;
    const ln=/^\d+$/.test(left[i]),rn=/^\d+$/.test(right[i]);
    if(ln&&rn) return Number(left[i])>Number(right[i]);
    if(ln!==rn) return rn;
    return left[i]>right[i];
  }
  return false;
}

ipcMain.handle("import-records", async () => {
  const result = await dialog.showOpenDialog({
    title: "匯入抽卡紀錄 JSON",
    filters: [
      { name: "JSON 檔案", extensions: ["json"] }
    ],
    properties: ["openFile"]
  });

  if (result.canceled) {
    return null;
  }

  const filePath = result.filePaths[0];
  const raw = fs.readFileSync(filePath, "utf-8");

  return JSON.parse(raw);
});

ipcMain.handle("backup-records-before-import", () => {
  ensureDataFile();

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = path.join(
    app.getPath("userData"),
    `records-before-import-${stamp}.json`
  );

  const store=loadAccountStore();
  writeJsonAtomic(backupPath,{...store,accounts:store.accounts.map(({config,syncState,...account})=>account)});
  return backupPath;
});

ipcMain.handle("export-manual-template", async () => {
  const result = await dialog.showSaveDialog({
    title: "下載手動紀錄模板",
    defaultPath: "gf2-manual-import-template.json",
    filters: [{ name: "JSON 檔案", extensions: ["json"] }]
  });

  if (result.canceled) {
    return false;
  }

  const template = [
    {
      time: "2025-01-01 12:00:00",
      source: "定向採購",
      type: "人形",
      name: "維普蕾",
      rarity: "橙色",
      pullCount: 65
    },
    {
      time: "2025-01-02 12:00:00",
      source: "定向採購",
      type: "人形",
      name: "M200",
      rarity: "橙色",
      pullCount: 70
    }
  ];

  fs.writeFileSync(
    result.filePath,
    JSON.stringify(template, null, 2),
    "utf-8"
  );

  return true;
});

ipcMain.handle("import-manual-records", async () => {
  const result = await dialog.showOpenDialog({
    title: "匯入手動抽卡紀錄 JSON",
    filters: [{ name: "JSON 檔案", extensions: ["json"] }],
    properties: ["openFile"]
  });

  if (result.canceled) {
    return null;
  }

  const filePath = result.filePaths[0];
  const raw = fs.readFileSync(filePath, "utf-8");

  return JSON.parse(raw);
});

const hasInstanceLock=typeof app.requestSingleInstanceLock!=="function" || app.requestSingleInstanceLock();
if(!hasInstanceLock) app.quit();
if(hasInstanceLock) app.whenReady().then(() => {
  Menu.setApplicationMenu(null);

  try {
    initDataPaths();
    ensureDataFile();
    createWindow();
  } catch(error) {
    dialog.showErrorBox("GF2GT 資料載入失敗",error.message);
    app.quit();
  }
});

app.on("second-instance", () => {
  const win = BrowserWindow.getAllWindows()[0];
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
});

app.on("window-all-closed", () => {
  app.quit();
});
