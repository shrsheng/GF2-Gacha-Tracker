const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const vm=require("node:vm");
const {createRequire}=require("node:module");
const resolver=require("../src/pool-resolver");
const syncService=require("../src/sync-service");
const {setTimeout:delay}=require("node:timers/promises");

const root=path.resolve(__dirname,"..");
const source=fs.readFileSync(path.join(root,"main.js"),"utf8");
const requireLocal=createRequire(path.join(root,"main.js"));
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"gf2-sync-test-"));
const handlers=new Map();
let openedFolder;
const electron={
  shell:{openPath:async folder=>{openedFolder=folder;return ""; }},
  app:{getPath:()=>dir,getVersion:()=>requireLocal("./package.json").version,whenReady:()=>({then(){}}),on(){}},
  ipcMain:{handle:(name,fn)=>handlers.set(name,fn)}
};
const counters={mapReads:0,pages:0};
const inflight=new Set(),requested=[];
let requestDelay=0,maxInflight=0;
let failurePool=null, failureKind=null, pausePool=null, resume, failRenameTo=null;
const rows=new Map();
const event={sender:{isDestroyed:()=>false,send(){}}};
const syntheticUrl="https://gf2-gacha-record-asia.haoplay.com/synthetic";
const itemMap=require("../itemMap.json");
function remote(index,base=1787702400){
  return {pool_id:236001,item_id:index%10===0?"1074":"1027",gacha_timestamp:base-Math.floor(index/10),item_num:1};
}
rows.set(3,Array.from({length:1000},(_,i)=>remote(i)));

const mockFs={...fs,renameSync(from,to){if(to===failRenameTo){failRenameTo=null;throw new Error("模擬 I/O 異常");}return fs.renameSync(from,to);},readFileSync(file,...args){
  if(typeof file==="string"&&path.basename(file)==="itemMap.json") counters.mapReads++;
  return fs.readFileSync(file,...args);
}};
const context=vm.createContext({
  require(name){if(name==="electron")return electron;if(name==="fs")return mockFs;return requireLocal(name);},
  __dirname:root,URL,URLSearchParams,Buffer,console,AbortController,AbortSignal,
  fetch:async (_url,opts)=>{
    counters.pages++;
    const body=new URLSearchParams(opts.body);
    const type=Number(body.get("type_id"));
    const start=Number(body.get("next")||0);
    assert.ok(!inflight.has(type),"pages of the same pool must remain sequential");
    inflight.add(type);
    maxInflight=Math.max(maxInflight,inflight.size);
    requested.push({type,start});
    try {
      await Promise.resolve();
      if(requestDelay) await delay(requestDelay,null,{signal:opts.signal});
      if(type===pausePool) {
        await new Promise(resolve=>{resume=resolve;opts.signal.addEventListener("abort",resolve,{once:true});});
        if(opts.signal.aborted) throw new Error("cancelled");
      }
      if(type===failurePool) {
        if(failureKind==="http")return {ok:false,status:503};
        if(failureKind==="limit")return {ok:false,status:429};
        if(failureKind==="auth")return {ok:false,status:401};
        if(failureKind==="code1")return {ok:true,json:async()=>({code:1,message:"synthetic-token"})};
        if(failureKind==="malformed")return {ok:true,json:async()=>({code:0,data:{unexpected:true}})};
        if(failureKind==="cursor")return {ok:true,json:async()=>({code:0,data:{list:[remote(0)],next:"1"}})};
      }
      const list=rows.get(type)||[];
      // deliberately split a same-second group at a page boundary
      const size=17,next=start+size<list.length?String(start+size):"";
      return {ok:true,status:200,json:async()=>({code:0,data:{list:list.slice(start,start+size),next}})};
    } finally {
      inflight.delete(type);
    }
  }
});
vm.runInContext(source,context);
const call=(name,...args)=>handlers.get(name)(event,...args);
const snapshot=()=>call("load-account-snapshot");
const expected=(s=snapshot())=>({accountId:s.accountId,revision:s.revision});
const plain=x=>JSON.parse(JSON.stringify(x));
const checkRecords=()=>call("load-records");
const sync=(mode,confirmedIdentity=false)=>call("sync-account",{mode,expected:expected(),confirmedIdentity});
function seed(id) {
  return {id,time:"2025-01-01 12:00:00",source:"定向採購",name:"測試資料",type:"人形",rarity:"藍色",manual:true};
}
async function waitUntilPaused(){
  for(let i=0;i<30&&!resume;i++)await new Promise(r=>setImmediate(r));
  assert.ok(resume,"sync must reach the paused request");
}

async function testVerificationUI(){
  const renderer=fs.readFileSync(path.join(root,"src","renderer.js"),"utf8");
  const elements=new Map(),actions=new Map(),syncCalls=[],confirmations=[];
  const baseResult={accountId:"ui-test",revision:1,recordsChanged:false,cancelled:false,
    addedCount:0,suspectedExtraCount:0,pages:8,elapsedMs:20,networkMs:10,catalogMs:1,
    normalizeMs:1,saveMs:0,failed:[],completed:[],reusedPages:0};
  const pending=canExtend=>({...baseResult,stopReason:{kind:"identity-verification",message:"等待驗證"},
    verification:{status:"pending",pages:8,canExtend,probes:[]}});
  const responses=[pending(true),pending(false),{...baseResult,stopReason:null,
    lastSync:{at:"2026-12-12T04:00:00.000Z",partial:false},
    verification:{status:"confirmed-user",pages:0,probes:[]},
    completed:syncService.POOL_TYPES.map(poolType=>({poolType,mode:"full",pages:1,elapsedMs:1}))}];
  const getElementById=id=>{
    if(!elements.has(id)){
      const classes=new Set(["hidden"]);
      elements.set(id,{textContent:"",style:{},addEventListener(){},
        classList:{add:(...values)=>values.forEach(value=>classes.add(value)),
          remove:(...values)=>values.forEach(value=>classes.delete(value)),contains:value=>classes.has(value)}});
    }
    return elements.get(id);
  };
  const timers = new Map();
  let timerId = 0;
  const ui=vm.createContext({document:{getElementById},accountContext:{accountId:"ui-test",revision:1},
    setTimeout: (callback, delay) => { const id = ++timerId; timers.set(id, {callback, delay}); return id; },
    clearTimeout: id => timers.delete(id),
    accountInfo:{server:"台港澳服",uid:"ui-uid",name:"UI"},rawRecords:[],
    window:{gf2API:{loadConfig:async()=>({gachaUrl:"synthetic",hasAccessToken:true,verificationRequired:true}),
      syncAccount:async params=>{syncCalls.push(plain(params));return responses.shift();},
      onSyncProgress:()=>()=>{}}},
    confirm:message=>{confirmations.push(message);return confirmations.length>1;},
    formatImportedTimestamp:value=>new Date(value*1000).toISOString(),showToast(){},alert(){},
    bindAccountAction:(id,action)=>actions.set(id,action)});
  vm.runInContext(renderer.slice(renderer.indexOf("function setSyncProgress("),renderer.indexOf("function getRarityClass(")),ui);
  vm.runInContext(renderer.slice(renderer.indexOf("function renderLastSyncStatus("),renderer.indexOf("function showToast(")),ui);
  vm.runInContext(renderer.slice(renderer.indexOf("async function startAccountSync("),renderer.indexOf("function updateStatsDate(")),ui);
  const visible=id=>!getElementById(id).classList.contains("hidden");
  assert.equal(getElementById("syncStatus").textContent,"");
  vm.runInContext("renderLastSyncStatus()",ui);
  assert.equal(getElementById("syncStatus").textContent,"尚未同步此帳號");
  vm.runInContext("rawRecords.push({});renderLastSyncStatus()",ui);
  assert.equal(getElementById("syncStatus").textContent,"已有招募紀錄｜無同步時間");
  await actions.get("realSyncBtn")();
  assert.equal(visible("continueSyncVerificationBtn"),true);
  assert.equal(visible("confirmSyncIdentityBtn"),false);
  assert.equal(getElementById("syncProgress").classList.contains("sync-progress-pending"),true);
  assert.equal(timers.size, 0, "待確認帳號必須保持顯示");
  await actions.get("continueSyncVerificationBtn")();
  assert.equal(syncCalls[1].mode,"verify");
  assert.equal(visible("continueSyncVerificationBtn"),false);
  assert.equal(visible("confirmSyncIdentityBtn"),true);
  await actions.get("confirmSyncIdentityBtn")();
  assert.equal(syncCalls.length,2,"declining account confirmation must not synchronize");
  assert.match(confirmations[0],/ui-uid/);
  await actions.get("confirmSyncIdentityBtn")();
  assert.equal(syncCalls[2].mode,"full");
  assert.equal(syncCalls[2].confirmedIdentity,true);
  assert.equal(visible("confirmSyncIdentityBtn"),false);
  assert.equal(getElementById("syncProgress").classList.contains("sync-progress-complete"),true);
  assert.equal(visible("syncProgress"),true);
  assert.match(getElementById("syncStatus").textContent,/^上次同步 2026-12-12/);
  assert.equal(timers.size,1,"同步成功必須排程自動收合");
  const scheduled = [...timers.values()][0];
  assert.equal(scheduled.delay,2500);
  timers.clear();
  scheduled.callback();
  assert.equal(visible("syncProgress"),false);
  vm.runInContext('setSyncProgress(10,10,"同步完成","完成"); document.getElementById("syncProgress").classList.add("sync-progress-complete"); scheduleSyncProgressHide(); setSyncProgress(0,10,"同步準備中","開始")',ui);
  assert.equal(timers.size,0,"新一輪同步必須取消上一輪自動收合");
  assert.equal(visible("syncProgress"),true);
}
(async()=>{
try {
  vm.runInContext("initDataPaths();ensureDataFile()",context);
  const a=call("create-account",{server:"台港澳服",uid:"test-a",name:"A"});
  call("save-config",{gachaUrl:syntheticUrl,accessToken:"synthetic-token"},expected());
  assert.equal(call("load-config").hasAccessToken,true);
  assert.equal(call("load-config").accessToken,undefined);
  const b=call("create-account",{server:"台港澳服",uid:"test-b",name:"B"});
  call("save-records",[seed("B-original")],expected());
  const bBefore=plain(checkRecords());
  assert.equal(snapshot().account.lastSync,null);
  call("switch-account",a);
  const beforeFirst=Date.now();
  const first=await sync("quick");
  assert.equal(first.failed.length,0);
  assert.equal(first.completed.length,9);
  assert.equal(maxInflight,syncService.POOL_CONCURRENCY);
  assert.equal(first.addedCount,1000);
  assert.equal(checkRecords().length,1000);
  assert.equal(counters.mapReads,1,"one item map snapshot per sync");
  const firstPages=first.pages;
  console.log(`full baseline: ${firstPages} pages, ${Date.now()-beforeFirst} ms, itemMap reads=${counters.mapReads}`);

  const noChange=await sync("quick");
  assert.equal(noChange.addedCount,0);
  assert.equal(noChange.recordsChanged,false);
  assert.ok(Date.parse(noChange.lastSync.at)>=Date.parse(first.lastSync.at));
  assert.deepEqual(plain(snapshot().account.lastSync),plain(noChange.lastSync));
  assert.equal(snapshot().account.lastSync.partial,false);
  assert.ok(noChange.pages<firstPages/2);
  assert.equal(noChange.completed.find(p=>p.poolType===3).mode,"quick");
  assert.equal(counters.mapReads,2);
  console.log(`unchanged quick: ${noChange.pages} pages, ${noChange.elapsedMs} ms`);
  const previousStorePath=path.join(dir,"data","accounts.json");
  const previousStore=JSON.parse(fs.readFileSync(previousStorePath,"utf8"));
  const previousAccount=previousStore.accounts.find(account=>account.id===a);
  delete previousAccount.lastSync;
  const legacyTimestamp="2026-12-11T07:05:00.000Z";
  previousAccount.syncState.pools[3].lastSuccess=legacyTimestamp;
  Object.values(previousAccount.syncState.pools).forEach(pool=>{
    if(pool.lastSuccess!==legacyTimestamp) pool.lastSuccess="2026-12-11T07:00:00.000Z";
  });
  fs.writeFileSync(previousStorePath,JSON.stringify(previousStore));
  assert.equal(snapshot().account.lastSync.at,legacyTimestamp);

  // A new credential must retain the previous history as evidence. No pool
  // may commit data before that evidence is confirmed.
  const originalRows=rows.get(3);
  const originalRecords=plain(checkRecords());
  requestDelay=25;
  const ordinary=await sync("quick");
  call("save-config",{gachaUrl:syntheticUrl,accessToken:"synthetic-renewed"},expected());
  assert.equal(call("load-config").verificationRequired,true);
  const renewed=await sync("quick");
  assert.equal(renewed.verification.status,"verified-history");
  assert.equal(renewed.verification.matchedPoolType,3);
  assert.equal(renewed.pages,ordinary.pages);
  assert.equal(renewed.verification.pages,2);
  assert.ok(renewed.reusedPages>=2);
  assert.equal(renewed.recordsChanged,false);
  assert.equal(call("load-config").verificationRequired,false);
  assert.deepEqual(plain(checkRecords()),originalRecords);
  console.log(`Renewed authorization: ${renewed.pages} pages, ${renewed.elapsedMs} ms vs ordinary ${ordinary.elapsedMs} ms`);
  requestDelay=0;

  call("save-config",{gachaUrl:syntheticUrl+"?same-region=1"},expected());
  const newEndpoint=await sync("quick");
  assert.equal(newEndpoint.verification.status,"verified-history");
  assert.equal(newEndpoint.pages,ordinary.pages,"same region URL change can revalidate the previous anchors");

  // Simulate a different account's records, including an ordinary full
  // audit request. Neither may overwrite or append to the selected account.
  call("save-config",{accessToken:"synthetic-other-account"},expected());
  rows.set(3,Array.from({length:1000},(_,i)=>remote(i,1788302400)));
  const unmatched=await sync("quick");
  assert.equal(unmatched.stopReason.kind,"identity-verification");
  assert.equal(unmatched.verification.canExtend,true);
  assert.equal(unmatched.completed.length,0);
  assert.equal(unmatched.pages,syncService.VERIFICATION_PROBE_PAGES);
  assert.deepEqual(plain(checkRecords()),originalRecords);
  assert.equal(call("load-config").verificationRequired,true);
  await assert.rejects(sync("full",true),/重新執行帳號驗證/);
  const extended=await sync("verify");
  assert.equal(extended.stopReason.kind,"identity-verification");
  assert.equal(extended.verification.canExtend,false);
  assert.equal(extended.pages,59);
  assert.deepEqual(plain(checkRecords()),originalRecords);
  const unmatchedFull=await sync("full");
  assert.equal(unmatchedFull.stopReason.kind,"identity-verification");
  assert.equal(unmatchedFull.completed.length,0);
  assert.deepEqual(plain(checkRecords()),originalRecords);

  // A subsequent correction uses the original anchors, including after
  // cancellation or an authorization error during verification.
  rows.set(3,originalRows);
  call("save-config",{gachaUrl:syntheticUrl,accessToken:"synthetic-corrected"},expected());
  await assert.rejects(sync("full",true),/重新執行帳號驗證/,"old confirmation cannot approve a changed credential");
  pausePool=3;resume=null;
  const verifying=sync("quick");
  await waitUntilPaused();
  assert.equal(call("cancel-sync"),true);
  assert.equal((await verifying).cancelled,true);
  assert.equal(call("load-config").verificationRequired,true);
  assert.deepEqual(plain(checkRecords()),originalRecords);
  pausePool=null;resume=null;
  failurePool=3;failureKind="code1";
  const expired=await sync("quick");
  assert.equal(expired.stopReason.kind,"authorization");
  assert.equal(call("load-config").verificationRequired,true);
  assert.deepEqual(plain(checkRecords()),originalRecords);
  failureKind="limit";
  const verificationLimited=await sync("quick");
  assert.equal(verificationLimited.stopReason.kind,"rate-limit");
  assert.equal(call("load-config").verificationRequired,true);
  assert.deepEqual(plain(checkRecords()),originalRecords);
  failurePool=null;
  const corrected=await sync("quick");
  assert.equal(corrected.verification.status,"verified-history");
  assert.equal(corrected.pages,ordinary.pages);
  assert.equal(call("load-config").verificationRequired,false);
  console.log("Credential renewal, same-region URL, mismatched account, extended verification and cancellation passed");

  const newest=Array.from({length:10},(_,i)=>remote(i,1787702401));
  rows.set(3,[...newest,...rows.get(3)]);
  const added=await sync("quick");
  assert.equal(added.addedCount,10);
  assert.equal(checkRecords().length,1010);
  assert.ok(added.pages<firstPages/2);
  const quickRecords=plain(checkRecords());
  const full=await sync("full");
  assert.equal(full.addedCount,0);
  assert.equal(full.updatedCount,0);
  assert.equal(checkRecords().length,1010);
  assert.deepEqual(plain(checkRecords()),quickRecords,"full and incremental agree");
  console.log(`10 new pulls: ${added.pages} quick pages vs ${full.pages} full pages`);

  // A modification inside the old anchor makes quick sync continue to EOF.
  const changed=rows.get(3).slice();
  changed.splice(12,1);
  rows.set(3,changed);
  const fallback=await sync("quick");
  assert.equal(fallback.completed.find(p=>p.poolType===3).mode,"full");
  assert.ok(fallback.completed.find(p=>p.poolType===3).reason);
  assert.equal(checkRecords().length,1010,"remote expiry or revision cannot remove saved records");

  const stale=expected();
  call("switch-account",b);
  assert.throws(()=>call("save-records",[seed("A-wrong")],stale),/帳號或資料已變更/);
  assert.deepEqual(plain(checkRecords()),bBefore);
  call("switch-account",a);

  // Hold one synthetic request while attempting other account mutations.
  pausePool=3;resume=null;
  const pinned=sync("full");
  await waitUntilPaused();
  assert.throws(()=>call("switch-account",b),/同步進行中/);
  assert.throws(()=>call("delete-account",a),/同步進行中/);
  assert.throws(()=>call("save-records",[],expected()),/同步進行中/);
  await assert.rejects(sync("quick"),/同步進行中/);
  assert.equal(call("cancel-sync"),true);
  const stopped=await pinned;
  assert.equal(stopped.cancelled,true);
  assert.equal(inflight.size,0);
  assert.equal(checkRecords().length,1010);
  pausePool=null;resume=null;
  call("switch-account",b);
  assert.deepEqual(plain(checkRecords()),bBefore);
  call("switch-account",a);

  // A later failed pool cannot discard earlier successfully committed pools.
  rows.set(1,[{pool_id:1001,item_id:"1027",gacha_timestamp:1787702402,item_num:1}]);
  failurePool=3;failureKind="http";
  const partial=await sync("full");
  assert.equal(partial.failed[0].poolType,3);
  assert.equal(partial.addedCount,1);
  assert.equal(partial.lastSync.partial,true);
  assert.deepEqual(plain(snapshot().account.lastSync),plain(partial.lastSync));
  assert.ok(checkRecords().some(r=>r.poolType===1));
  failureKind="cursor";
  const loop=await sync("full");
  assert.match(loop.failed[0].message,/游標重複/);
  failureKind="malformed";
  const malformed=await sync("full");
  assert.match(malformed.failed[0].message,/格式錯誤/);
  failureKind="limit";
  const limited=await sync("full");
  assert.ok(limited.completed.length<9);
  assert.match(limited.failed[0].message,/限制請求/);
  assert.equal(limited.stopReason.kind,"rate-limit");
  assert.equal(limited.cancelled,false);
  failurePool=1;
  requestDelay=10;
  for(const kind of ["code1","auth","limit"]) {
    failureKind=kind;
    requested.length=0;
    const halted=await sync("full");
    assert.equal(halted.stopReason.kind,kind==="limit"?"rate-limit":"authorization");
    assert.equal(halted.cancelled,false);
    assert.match(halted.stopReason.message,kind==="limit"?/限制請求/:/授權.*同步設定/);
    assert.doesNotMatch(JSON.stringify(halted),/synthetic-token/);
    assert.ok(requested.length<=syncService.POOL_CONCURRENCY,"global errors stop scheduling new pools");
    assert.equal(inflight.size,0,"all pending requests stop before releasing the account lock");
  }
  failurePool=null;
  requestDelay=0;

  const beforeBad=plain(checkRecords());
  assert.throws(()=>call("save-records",[{}],expected()),/格式錯誤/);
  assert.deepEqual(plain(checkRecords()),beforeBad);
  const deletedOrSaved=path.join(dir,"data","accounts.json");
  const backup=JSON.parse(fs.readFileSync(deletedOrSaved+".bak","utf8"));
  assert.ok(backup.accounts.every(account=>!account.config?.accessToken));
  assert.ok(!fs.readdirSync(path.dirname(deletedOrSaved)).some(file=>file.endsWith(".tmp")));

  assert.equal(vm.runInContext('isNewerVersion("2.3.0","2.3.0-beta.50")',context),true);
  assert.equal(vm.runInContext('isNewerVersion("2.3.0-beta.51","2.3.0-beta.50")',context),true);
  assert.equal(vm.runInContext('isNewerVersion("2.3.0-beta.50","2.3.0")',context),false);

  // Test the actual catalog journal transaction, including failure after
  // a first file was already replaced and the next write fails.
  const dataFolder=path.join(dir,"data");
  const catalogA=path.join(dataFolder,"signatureMap.json");
  const catalogB=path.join(dataFolder,"weaponArtMap.json");
  const oldCatalog=JSON.stringify({old:"value"});
  fs.writeFileSync(catalogA,oldCatalog);
  context.changes=[{relativePath:"signatureMap.json",buffer:Buffer.from('{"new":"value"}')},
    {relativePath:"weaponArtMap.json",buffer:Buffer.from('{"new":"asset"}')}];
  failRenameTo=catalogB;
  assert.throws(()=>vm.runInContext('commitCatalogUpdate(changes,{version:"fixture"})',context),/模擬 I\/O 異常/);
  assert.equal(fs.readFileSync(catalogA,"utf8"),oldCatalog);
  assert.equal(fs.existsSync(catalogB),false);
  assert.equal(fs.existsSync(path.join(dataFolder,"catalog-update-journal.json")),false);
  vm.runInContext('commitCatalogUpdate(changes,{version:"fixture"})',context);
  assert.deepEqual(JSON.parse(fs.readFileSync(catalogA,"utf8")),{new:"value"});
  assert.deepEqual(JSON.parse(fs.readFileSync(catalogB,"utf8")),{new:"asset"});
  const interrupted="catalog-rollback-1234";
  fs.mkdirSync(path.join(dataFolder,interrupted));
  fs.writeFileSync(path.join(dataFolder,interrupted,"0"),oldCatalog);
  fs.writeFileSync(path.join(dataFolder,"catalog-update-journal.json"),JSON.stringify({
    directory:interrupted,files:[{path:"signatureMap.json",existed:true}]
  }));
  vm.runInContext("recoverCatalogUpdate()",context);
  assert.equal(fs.readFileSync(catalogA,"utf8"),oldCatalog);
  assert.equal(fs.existsSync(path.join(dataFolder,interrupted)),false);

  // Every released catalog must pass the same validation used by the updater.
  const manifest=require("../data-update-manifest.json");
  for (const file of [...manifest.files, manifest.calendar]) {
    const buffer=fs.readFileSync(path.join(root,file.path));
    assert.equal(require("node:crypto").createHash("sha256").update(buffer).digest("hex"),file.sha256);
    if (file.path.endsWith(".json")) {
      context.catalogFile=file.path;
      context.catalogData=JSON.parse(buffer.toString("utf8"));
      vm.runInContext("validateCatalogData(catalogFile,catalogData)",context);
    }
  }
  for (const [file,data] of [["itemMap.json",{bad:null}],["poolMap.generated.json",{pools:[null]}],
    ["characterArtMap.json",{roles:{bad:null}}],["signatureMap.json",{bad:1}],
    ["characterArtMap.json",{roles:{},profiles:{roles:{},professions:{},teams:{
      "invalid-squad":{name:"測試小隊",logo:"../assets/roles/squads/logo.png",inset:"inset(0% 55% 0% 60%)"}
    }}}],
    ["weaponArtMap.json",{weapons:{},presentation:{"../assets/weapons/test.webp":{inset:"inset(0% 0% 0% 0%)",size:[0,32]}}}],
    ["outfitPoolMap.json",{pools:{bad:{rareItems:"wrong"}}}]]) {
    context.catalogFile=file;
    context.catalogData=data;
    assert.throws(()=>vm.runInContext("validateCatalogData(catalogFile,catalogData)",context),/格式錯誤/);
  }
  assert.equal(vm.runInContext('compareCatalogVersions("2026.11.28.3","2026.11.28.2")',context),1);
  assert.equal(vm.runInContext('compareCatalogVersions("2026.11.28.2","2026.11.28.3")',context),-1);
  assert.equal(vm.runInContext('compareCatalogVersions("2026.11.28.3","2026.11.28.3")',context),0);
  assert.equal(vm.runInContext('isNewerVersion("v2.4.0","2.3.0-beta.62")',context),true);
  assert.equal(vm.runInContext('isNewerVersion("v2.4.0","2.4.0")',context),false);
  assert.equal(vm.runInContext('isNewerVersion("v2.6","2.5.0")',context),true);
  assert.equal(vm.runInContext('isNewerVersion("v2.6","2.6.0")',context),false);
  assert.equal(vm.runInContext('isNewerVersion("v2.6.1","2.6")',context),true);
  assert.equal(vm.runInContext('isNewerVersion("v2.6-beta.1","2.6.0")',context),false);
  const configBefore=plain(call("load-config"));
  assert.throws(()=>call("save-config",{gachaUrl:"invalid"},expected()),/網址格式錯誤/);
  assert.throws(()=>call("save-config",{gachaUrl:"http://example.invalid"},expected()),/HTTPS/);
  assert.deepEqual(plain(call("load-config")),configBefore);
  console.log("Release catalog hashes, structure, version rules and sync URL validation passed");

  // Compare serial and bounded concurrent reads over identical synthetic
  // multi-page pools with simulated network latency, never contacting a service.
  call("create-account",{server:"台港澳服",uid:"test-benchmark",name:"Benchmark"});
  call("save-config",{gachaUrl:syntheticUrl,accessToken:"synthetic-token"},expected());
  for(const type of syncService.POOL_TYPES) rows.set(type,Array.from({length:35},(_,i)=>remote(i)));
  const benchmarkSeed=await sync("full");
  assert.equal(benchmarkSeed.addedCount,315);
  const benchmarkRecords=plain(checkRecords());
  requestDelay=25;
  const concurrency=syncService.POOL_CONCURRENCY;
  syncService.POOL_CONCURRENCY=1;
  maxInflight=0;
  const serial=await sync("full");
  assert.equal(maxInflight,1);
  syncService.POOL_CONCURRENCY=concurrency;
  maxInflight=0;
  requested.length=0;
  const concurrent=await sync("full");
  assert.equal(maxInflight,concurrency);
  assert.equal(serial.pages,27);
  assert.equal(concurrent.pages,serial.pages);
  assert.equal(serial.recordsChanged,false);
  assert.equal(concurrent.recordsChanged,false);
  assert.deepEqual(plain(checkRecords()),benchmarkRecords);
  for(const type of syncService.POOL_TYPES) {
    assert.deepEqual(requested.filter(entry=>entry.type===type).map(entry=>entry.start),[0,17,34]);
  }
  console.log(`Simulated 25 ms per request: serial ${serial.elapsedMs} ms; concurrent ${concurrent.elapsedMs} ms; ${concurrent.pages} pages, identical saved records`);
  requestDelay=0;

  // A failed commit stops all workers and releases the lock only once they settle.
  rows.set(1,[remote(0,1787702401),...rows.get(1)]);
  failRenameTo=deletedOrSaved;
  await assert.rejects(sync("full"),/模擬 I\/O 異常/);
  assert.equal(inflight.size,0);
  const retry=await sync("full");
  assert.equal(retry.completed.length,9);
  assert.equal(checkRecords().length,316);

  // With several candidates, a large new batch in one pool may exceed the
  // verification probe. Other pools can verify the account, then buffered
  // pages from the incomplete probe are reused with no duplicate requests.
  call("create-account",{server:"台港澳服",uid:"test-buffer",name:"Buffer"});
  call("save-config",{gachaUrl:syntheticUrl,accessToken:"synthetic-buffer"},expected());
  rows.clear();
  for(const type of [1,3,4]) rows.set(type,Array.from({length:100},(_,i)=>remote(i)));
  assert.equal((await sync("full")).addedCount,300);
  call("save-config",{accessToken:"synthetic-buffer-renewed"},expected());
  rows.set(3,[...Array.from({length:400},(_,i)=>remote(i,1787702440)),...rows.get(3)]);
  requested.length=0;
  const buffered=await sync("quick");
  assert.equal(buffered.verification.status,"verified-history");
  assert.equal(buffered.addedCount,400);
  assert.equal(checkRecords().length,700);
  assert.equal(buffered.pages,35);
  assert.equal(buffered.pages,requested.length,"actual network requests include probes and exclude reused pages");
  assert.ok(buffered.reusedPages>=syncService.VERIFICATION_PROBE_PAGES);
  assert.equal(new Set(requested.map(p=>`${p.type}:${p.start}`)).size,requested.length);
  const bufferRecords=plain(checkRecords());
  call("save-config",{accessToken:"synthetic-buffer-audit"},expected());
  requested.length=0;
  const audited=await sync("full");
  assert.equal(audited.verification.status,"verified-history");
  assert.equal(audited.recordsChanged,false);
  assert.equal(new Set(requested.map(p=>`${p.type}:${p.start}`)).size,requested.length);
  assert.deepEqual(plain(checkRecords()),bufferRecords);
  console.log(`400 new pulls after renewal: ${buffered.pages} unique page requests, ${buffered.reusedPages} reused pages`);
  call("save-config",{gachaUrl:"https://gf2-gacha-record-jp.haoplay.com/synthetic"},expected());
  const changedRegion=await sync("quick");
  assert.equal(changedRegion.stopReason.kind,"identity-verification");
  assert.equal(changedRegion.pages,0,"a different region cannot reuse the previous account anchors");
  assert.deepEqual(plain(checkRecords()),bufferRecords);

  // Imported old history may have no qualifying anchor. An explicit
  // confirmation is scoped to the selected revision and endpoint.
  call("create-account",{server:"台港澳服",uid:"test-manual-confirm",name:"Imported"});
  call("save-records",[seed("imported-old")],expected());
  call("save-config",{gachaUrl:syntheticUrl,accessToken:"synthetic-imported"},expected());
  rows.clear();
  rows.set(3,[remote(0)]);
  await assert.rejects(sync("full",true),/重新執行帳號驗證/);
  const noBaseline=await sync("quick");
  assert.equal(noBaseline.pages,0);
  assert.equal(noBaseline.stopReason.kind,"identity-verification");
  assert.equal(noBaseline.verification.canExtend,false);
  assert.equal(checkRecords().length,1);
  call("save-config",{accessToken:"synthetic-imported-confirm"},expected());
  await assert.rejects(sync("full",true),/重新執行帳號驗證/);
  assert.equal((await sync("quick")).stopReason.kind,"identity-verification");
  call("save-records",plain(checkRecords()),expected());
  assert.equal(call("load-config").verificationRequired,true,"record mutations must not clear pending identity verification");
  await assert.rejects(sync("full",true),/重新執行帳號驗證/);
  assert.equal((await sync("quick")).stopReason.kind,"identity-verification");
  const confirmed=await sync("full",true);
  assert.equal(confirmed.verification.status,"confirmed-user");
  assert.equal(confirmed.addedCount,1);
  assert.equal(checkRecords().length,2);
  assert.equal(call("load-config").verificationRequired,false);
  assert.ok(checkRecords().some(record=>record.id==="imported-old"));
  await testVerificationUI();
  console.log("Verification UI: continue, explicit account confirmation, cancellation and completed state passed");

  // Exercise the online updater end-to-end using only synthetic responses.
  await call("open-data-folder", "/unused");
  assert.equal(openedFolder, dataFolder);
  const originalRecordsBeforeCatalog = plain(checkRecords());
  const priorSignature = fs.readFileSync(catalogA,"utf8");
  const catalogFiles = new Map();
  const bundledVersion = require("../data-update-manifest.json").version;
  const nextCatalogVersion = bundledVersion.split(".").map(Number);
  nextCatalogVersion[nextCatalogVersion.length - 1]++;
  let offeredVersion = nextCatalogVersion.join("."), offeredFiles = [], offeredCalendar;
  const offer = (file, value, wrongHash = false) => {
    const buffer = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
    catalogFiles.set(file,buffer);
    return {path:file,sha256:wrongHash ? "0".repeat(64) :
      require("node:crypto").createHash("sha256").update(buffer).digest("hex")};
  };
  const launchRequests = [];
  context.fetch = async url => {
    launchRequests.push(url);
    if (url.endsWith("/releases/latest")) {
      return {ok:true,json:async()=>({tag_name:"v9.0.0"})};
    }
    if (url.endsWith("/data-update-manifest.json")) {
      return {ok:true,json:async()=>({version:offeredVersion,baseUrl:"https://example.invalid/",files:offeredFiles,calendar:offeredCalendar})};
    }
    const file = new URL(url).pathname.slice(1);
    const buffer = catalogFiles.get(file);
    assert.ok(buffer,file);
    return {ok:true,arrayBuffer:async()=>buffer};
  };
  const launchNotices = await Promise.all([call("check-launch-updates"), call("check-launch-updates")]);
  assert.deepEqual(plain(launchNotices), [{hasDataUpdate:true,hasAppUpdate:true},{hasDataUpdate:true,hasAppUpdate:true}]);
  assert.equal(launchRequests.length, 2);
  // Loading a fresh account writes normalized pool archives. They already
  // contain the bundled periods and should not trigger an extra download.
  call("load-pool-map");
  offeredFiles = ["poolHistory.json", "poolMap.generated.json"].map(file => {
    const entry = offer(file, fs.readFileSync(path.join(root,file)));
    catalogFiles.delete(file);
    return entry;
  });
  assert.equal((await call("update-item-map")).fileCount, 0);
  const newSignature = offer("signatureMap.json",{海倫:"謎語永護"});
  offeredFiles=[newSignature,offer("poolMap.generated.json",{pools:[null]})];
  await assert.rejects(call("update-item-map"),/資料表格式錯誤/);
  assert.equal(fs.readFileSync(catalogA,"utf8"),priorSignature);
  offeredFiles=[newSignature,offer("weaponArtMap.json",{weapons:{}},true)];
  await assert.rejects(call("update-item-map"),/校驗失敗/);
  assert.equal(fs.readFileSync(catalogA,"utf8"),priorSignature);
  offeredFiles=[newSignature];
  const updated=await call("update-item-map");
  assert.equal(updated.version,offeredVersion);
  assert.equal(updated.fileCount,1);
  assert.deepEqual(JSON.parse(fs.readFileSync(catalogA,"utf8")),{海倫:"謎語永護"});
  assert.deepEqual(plain(checkRecords()),originalRecordsBeforeCatalog);
  const restorePath = "assets/roles/displays/cn-1089.webp";
  const restoreTarget = path.join(dataFolder, restorePath);
  fs.mkdirSync(path.dirname(restoreTarget), {recursive:true});
  fs.writeFileSync(restoreTarget, "outdated");
  const bundledImage = fs.readFileSync(path.join(root, restorePath));
  offeredFiles = [offer(restorePath, bundledImage)];
  catalogFiles.delete(restorePath); // Fetch must not be needed for a bundled image.
  const restored = await call("update-item-map");
  assert.equal(restored.restored, 1);
  assert.equal(restored.replaced, 0);
  assert.deepEqual(fs.readFileSync(restoreTarget), bundledImage);
  assert.equal((await call("update-item-map")).fileCount, 0);
  offeredVersion=bundledVersion;
  await assert.rejects(call("update-item-map"),/線上資料版本較舊/);
  assert.deepEqual(plain(checkRecords()),originalRecordsBeforeCatalog);
  console.log("Online catalog transaction: valid update, invalid structure, wrong hash, downgrade and original-record preservation passed");

  const baseCalendar = plain(call("load-pool-catalog"));
  const correction = structuredClone(baseCalendar);
  correction.forecastData.announcements["阿斯緹亞"].start = "2026-12-11";
  nextCatalogVersion[nextCatalogVersion.length - 1]++;
  offeredVersion = nextCatalogVersion.join(".");
  offeredCalendar = offer("poolCatalog.json", correction, true);
  await assert.rejects(call("refresh-pool-catalog"), /時程校驗失敗/);
  assert.deepEqual(plain(call("load-pool-catalog")), baseCalendar);
  offeredCalendar = offer("poolCatalog.json", correction);
  assert.equal((await call("refresh-pool-catalog")).changed, true);
  assert.deepEqual(plain(call("load-pool-catalog")), correction);
  assert.equal((await call("refresh-pool-catalog")).changed, false);
  assert.deepEqual(plain(checkRecords()), originalRecordsBeforeCatalog);

  nextCatalogVersion[nextCatalogVersion.length - 1]++;
  offeredVersion = nextCatalogVersion.join(".");
  correction.forecastData.cnDebuts[0].start = "2026-12-16";
  correction.aliases["更新後莉絲"] = "莉絲貝特";
  const asiaPeriod = correction.entries.find(entry => entry.server === "intl" && entry.doll === "阿斯緹亞");
  asiaPeriod.startsAt = "2026-12-10T11:00:00+08:00";
  offeredCalendar = offer("poolCatalog.json", correction);
  const testArt = "assets/weapons/qa-asteria.webp";
  const testPreview = "assets/catalog/previews/qa-lisbeth.webp";
  const roleArt = "assets/roles/displays/qa-new-doll.webp";
  const badge = "assets/roles/squads/qa-team.png";
  const roleData = structuredClone(require("../characterArtMap.json"));
  roleData.roles["新資料人形"] = {officialId:9999,display:`../${roleArt}`};
  roleData.profiles.roles["9999"] = {name:"新資料人形",profession:"sentinel",team:"qa-team"};
  roleData.profiles.teams["qa-team"] = {name:"新資料小隊",logo:`../${badge}`,inset:"inset(0% 0% 0% 0%)"};
  roleData.presentation[`../${roleArt}`] = {size:[1100,981],inset:"inset(5% 8% 10% 8%)"};
  roleData.catalogPreviews.莉絲貝特.path = `../${testPreview}`;
  const testPoolId = "1009009";
  const archive = {generatedAt:"2026-12-10T03:00:00.000Z", pools:[{
    poolId:testPoolId,poolType:3,server:"hao-asia",startDate:"2026-12-10",endDate:"2026-12-30",
    startTimestamp:Date.parse(asiaPeriod.startsAt)/1000,
    endTimestamp:Date.parse(asiaPeriod.endsAt)/1000-1,
    featuredFiveStar:[{id:"1080",name:"阿斯緹亞"}]
  }]};
  offeredFiles = [
    offer("signatureMap.json", {"阿斯緹亞":"懺悔羅盤"}),
    offer("weaponArtMap.json", {weapons: {"懺悔羅盤":`../${testArt}`}}),
    offer("itemMap.json", {"10803": {name:"懺悔羅盤", type:"武器", rarity:"橙色"}}),
    offer(testArt, fs.readFileSync(path.join(root, "assets/weapons/Weapon_Asteria_5.webp"))),
    offer("characterArtMap.json", roleData),
    offer(testPreview, fs.readFileSync(path.join(root,"assets/catalog/previews/cn-lisbeth.webp"))),
    offer(roleArt, fs.readFileSync(path.join(root,"assets/roles/displays/cn-1089.webp"))),
    offer(badge, fs.readFileSync(path.join(root,"assets/roles/squads/GFL2_Team_SSAOU.png"))),
    offer("poolMap.generated.json", archive)
  ];
  const manualUpdate = await call("update-item-map");
  assert.equal(manualUpdate.fileCount, 10);
  assert.equal(manualUpdate.imageCount, 4);
  assert.equal(manualUpdate.added, 4);
  assert.ok(manualUpdate.tables.includes("poolCatalog.json"));
  assert.deepEqual(plain(call("load-pool-catalog")), correction);
  assert.equal(call("load-item-map")["10803"].name, "懺悔羅盤");
  assert.equal(call("load-signature-map")["阿斯緹亞"], "懺悔羅盤");
  assert.match(call("load-weapon-art-map").weapons["懺悔羅盤"], /^file:.*qa-asteria\.webp\?updated=/);
  assert.match(call("load-character-art-map").catalogPreviews["莉絲貝特"].path, /^file:.*qa-lisbeth\.webp\?updated=/);
  const deliveredArt = call("load-character-art-map");
  assert.match(deliveredArt.roles["新資料人形"].display, /^file:.*qa-new-doll\.webp\?updated=/);
  assert.equal(deliveredArt.profiles.roles["9999"].profession,"sentinel");
  assert.match(deliveredArt.profiles.teams["qa-team"].logo, /^file:.*qa-team\.png\?updated=/);
  assert.deepEqual(plain(deliveredArt.presentation[`../${roleArt}`]),roleData.presentation[`../${roleArt}`]);
  const table = call("load-pool-map");
  assert.ok(table.pools.some(pool=>pool.poolId===testPoolId));
  const schedule = require("../src/pool-catalog");
  const delivered = schedule.buildCatalog(schedule.overlayPoolTable(
    call("load-pool-catalog"),table,call("load-item-map"),call("load-signature-map"),resolver));
  const asiaOptions = {region:"intl",query:"阿斯緹亞"};
  assert.equal(schedule.timelinePeriods(delivered,asiaOptions,Date.parse("2026-12-10T10:59:59+08:00"))[0].status,"upcoming");
  assert.equal(schedule.timelinePeriods(delivered,asiaOptions,Date.parse("2026-12-10T11:00:00+08:00"))[0].status,"active");
  assert.equal(schedule.filterPeriods(delivered,{region:"cn",query:"更新後莉絲"})[0].entries[0].doll,"莉絲貝特");
  launchRequests.length = 0;
  assert.equal((await call("update-item-map")).fileCount,0);
  assert.equal(launchRequests.length,1);
  assert.deepEqual(plain(checkRecords()), originalRecordsBeforeCatalog);
  console.log("One-click data: calendar changes, additions, artwork, profiles, aliases, unchanged recheck and original-record preservation passed");

  // A corrupt primary is never silently replaced or treated as an empty account.
  fs.writeFileSync(deletedOrSaved,"{");
  assert.throws(()=>checkRecords(),/無法讀取帳號資料/);
  assert.equal(fs.readFileSync(deletedOrSaved,"utf8"),"{");
  console.log("Sync integration: account isolation, full/incremental consistency, cancellation, errors, backups and version comparison passed");
}finally{fs.rmSync(dir,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
