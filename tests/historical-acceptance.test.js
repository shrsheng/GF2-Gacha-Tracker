const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const os = require("node:os");
const path = require("node:path");
const resolver = require("../src/pool-resolver");
const baseline = require("../poolMap.generated.json");
const historical = require("../poolHistory.json");
const itemMap = require("../itemMap.json");
const {compareRows} = require("../tools/importPoolResearch");

const fullMap = {...resolver.mergePools(baseline,historical),server:"台港澳服"};
const source = fs.readFileSync("src/renderer.js","utf8");
const elements = new Map();
const document = {querySelectorAll(){return [];},getElementById(id) {
  if (!elements.has(id)) elements.set(id,{innerHTML:"",textContent:"",dataset:{},querySelectorAll(){return [];},querySelector(){return {textContent:""};},classList:{add(){},remove(){},toggle(){}}});
  return elements.get(id);
}};
const window = {gf2PoolResolver:resolver};
const context = vm.createContext({window,document,console});
vm.runInContext(fs.readFileSync("src/overview-stats.js","utf8"),context);
vm.runInContext(source.slice(0,source.indexOf('document.getElementById("accountSwitcherBtn").addEventListener')),context);
const progressSource = fs.readFileSync("src/progress-v12.js","utf8");
vm.runInContext(progressSource.slice(0,progressSource.indexOf("const closeDrawerOriginalV12")),context);
const run = code => vm.runInContext(code,context);
const plain = value => JSON.parse(JSON.stringify(value));

function useMap(map = fullMap) {
  context.fixtureMap = map;
  run("poolMap = fixtureMap");
}
function useRecords(records) {
  context.fixtureRecords = records;
  run("records = fixtureRecords");
}
function record(poolId,poolType,time,itemId,additional = {}) {
  const names = {1:"常規採購",3:"定向採購",4:"軍備提升",5:"新手採購",6:"自選人形",7:"自選武器",8:"神秘箱",9:"新裝採購"};
  const item = itemMap[itemId] || {};
  return {poolId:String(poolId),poolType,source:names[poolType],time,itemId:String(itemId),
    name:item.name || "測試道具",rarity:item.rarity || "藍色",type:item.type || "武器",
    id:`fixture-${poolType}-${poolId}-${time}-${itemId}`,...additional};
}
function poolName(rec, map = fullMap) {
  return resolver.resolve(map,rec,map.server)?.featuredFiveStar[0]?.name;
}
function classification(rec) {
  context.currentRecord = rec;
  return plain(run("getUpClassification(currentRecord)"));
}
function pulls(poolId,poolType,date,count,featured=null) {
  return Array.from({length:count},(_,i) => record(poolId,poolType,
    `${date} 12:${String(i).padStart(2,"0")}:00`,featured && i === count-1 ? featured : "test-blue",
    {rarity:featured && i === count-1 ? "橙色" : "藍色"}));
}

// Verify each research row against the Table before validating its stored evidence.
const evidence = compareRows(historical.externalComparisons,baseline);
assert.deepEqual(evidence.counts,{S:76,D:22,M:8,T:2,I:2});
assert.deepEqual(evidence.dates,{start:6,end:16});
const overlappingMainlandTable = {...baseline, pools:[...baseline.pools,
  {...baseline.pools[0], server:"dw-cn"},
  {poolId:historical.pools[0].poolId, poolType:3, server:"dw-cn", featuredFiveStar:[]}
]};
assert.deepEqual(compareRows(historical.externalComparisons,overlappingMainlandTable),evidence);
assert.equal(fullMap.poolCount,baseline.poolCount+historical.pools.length);
assert.equal(historical.pools.filter(pool=>Array.isArray(pool.featuredFourStar)).length,8);
for (const row of evidence.results.filter(row=>row.comparisonStatus==="D")) {
  const matched = fullMap.pools.find(pool=>resolver.periodId(pool)===row.table.periodId);
  assert.equal(matched.startDate,row.table.startDate);
  assert.equal(matched.endDate,row.table.endDate);
  assert.ok(matched.externalSchedules.some(schedule=>schedule.source_start===row.source_start && schedule.source_end===row.source_end && schedule.timezone===null));
}
console.log("110/110 research rows reproduced, 22 date differences retained");

let passed = 0;
async function test(id,name,fn) {
  useMap();
  useRecords([]);
  await fn();
  passed++;
  console.log(`${id} PASS - ${name}`);
}

async function main() {
  await test("T01","黛煙與萊婭共用 ID",()=>{
    const early=record("106001",3,"2025-01-20 12:00:00","1032");
    const later=record("106001",3,"2026-02-25 12:00:00","1056");
    assert.equal(poolName(early),"黛煙");
    assert.equal(poolName(later),"萊婭");
    assert.equal(resolver.resolveResult(fullMap,early,"台港澳服").confidence,"candidate");
    assert.notEqual(resolver.key(fullMap,early,"台港澳服"),resolver.key(fullMap,later,"台港澳服"));
  });
  await test("T02","瑪綺朵早期卡池",()=>{
    const rec=record("1023001",3,"2025-01-05 12:00:00","1034");
    assert.equal(poolName(rec),"瑪綺朵");
    context.currentRecord=rec;
    assert.equal(run("getRecordPoolName(currentRecord)"),"定向採購｜瑪綺朵（卡池期別待確認）");
    assert.equal(resolver.resolve(fullMap,rec,"台港澳服").startDate,null);
    assert.equal(resolver.resolve(fullMap,rec,"台港澳服").matchWindow.end,"2025-01-16");
  });
  await test("T03","103001 類型衝突",()=>{
    assert.equal(poolName(record("103001",3,"2025-01-05","1025")),"托洛洛");
    assert.equal(poolName(record("103001",4,"2025-03-10","10533")),"厄梅尼塔");
  });
  await test("T04","102001 類型衝突",()=>{
    assert.equal(poolName(record("102001",4,"2025-01-05","11038")),itemMap["11038"].name);
    assert.equal(poolName(record("102001",3,"2025-03-10","1053")),"佩莉");
  });
  await test("T05","常駐物件限時 UP",()=>{
    for (const rec of [record("103001",3,"2025-01-05","1025"),record("102001",4,"2025-01-05","11038")]) {
      assert.deepEqual(classification(rec),{status:"up",confidence:"candidate"});
    }
    assert.equal(classification(record("106001",3,"2025-01-20","1025")).status,"off");
  });
  await test("T06","不同伺服器時程",()=>{
    const common={poolId:"region-pool",poolType:3,featuredFiveStar:[{id:"1034",name:"瑪綺朵"}]};
    const map=resolver.mergePools({pools:[
      {...common,server:"hao-asia",startDate:"2025-03-01",endDate:"2025-03-20"},
      {...common,server:"dw-us",startDate:"2025-03-05",endDate:"2025-03-24"}
    ]});
    const rec=record("region-pool",3,"2025-03-21","1034");
    assert.equal(resolver.resolve(map,rec,"hao-asia"),null);
    assert.equal(resolver.resolve(map,rec,"dw-us").server,"dw-us");
    assert.equal(resolver.resolve(map,{...rec,serverKey:"hao-asia"},"dw-us"),null);
    assert.equal(resolver.serverKey("國際服"),null);
    assert.equal(resolver.serverKeyFromUrl("https://gf2-gacha-record-us.sunborngame.com/"),"dw-us");
    const documentedDifference=record("35001",3,"2025-02-27 06:00:00","1023");
    assert.equal(resolver.resolveResult(fullMap,documentedDifference,"dw-us").confidence,"external-schedule");
    assert.equal(resolver.resolve(fullMap,documentedDifference,"hao-asia"),null);
  });
  await test("T07","日期邊界",()=>{
    const start=1740787200,end=start+100;
    const pool={poolId:"edge",poolType:3,server:"hao-asia",startTimestamp:start,endTimestamp:end,
      startDate:"2025-03-01",endDate:"2025-03-01",featuredFiveStar:[{id:"1034"}]};
    const map=resolver.mergePools({pools:[pool]});
    const rec=record("edge",3,"2025-03-01","1034");
    for (const [time,expected] of [[start-1,false],[start,true],[end-1,true],[end,true],[end+1,false]]) {
      assert.equal(Boolean(resolver.resolve(map,{...rec,rawTimestamp:time},"hao-asia")),expected);
    }
    assert.equal(resolver.timestamp({...rec,time:"2025-03-01 08:00:00"}),null);
    const two=resolver.mergePools(map,{pools:[{...pool,startTimestamp:end+1,endTimestamp:end+100}]});
    assert.equal(two.poolCount,2);
    assert.notEqual(resolver.key(two,{...rec,rawTimestamp:start},"hao-asia"),resolver.key(two,{...rec,rawTimestamp:end+1},"hao-asia"));
    assert.equal(resolver.resolve(two,rec,"hao-asia"),null,"day-only date is ambiguous");
  });
  await test("T08","同 ID 不同歷史期別",()=>{
    useRecords([...pulls("106001",3,"2025-01-20",4,"1032"),...pulls("106001",3,"2026-02-25",5,"1056")]);
    const journeys=plain(run('getUpJourneys("定向採購")'));
    assert.deepEqual(journeys.map(x=>x.count),[4,5]);
    assert.equal(new Set(journeys.map(x=>x.periodId)).size,2);
    run('renderRecruitmentAnalysis()');
    assert.match(elements.get("analysisKpis").innerHTML,/9<\/strong>/);
    const portraits=elements.get("recentEliteList").innerHTML;
    assert.ok(portraits.indexOf("萊婭")<portraits.indexOf("黛煙"));
    const units=plain(run('aggregateUnitsV12("character")'));
    assert.equal(units.find(unit=>unit.name==="黛煙").periods[0].totalPulls,4);
    assert.equal(units.find(unit=>unit.name==="萊婭").periods[0].totalPulls,5);
    const html=elements.get("periodHistoryList").innerHTML;
    assert.equal((html.match(/<details class="period-card"/g)||[]).length,2);
    assert.match(html,/黛煙（卡池期別待確認）/);
    assert.match(html,/萊婭/);
    assert.match(html,/參考日期 2025-01-16 ～ 2025-02-06/);
    assert.match(html,/實際抽卡 2025-01-20 ～ 2025-01-20/);
  });
  await test("T09","未知卡池",()=>{
    const unknown=record("not-found",3,"2025-08-01","1034");
    assert.equal(resolver.resolve(fullMap,unknown,"台港澳服"),null);
    assert.equal(resolver.resolve(fullMap,record("106001",3,"2025-08-01","1032"),"台港澳服"),null);
    assert.equal(classification(unknown).status,"unknown");
    useRecords([unknown,record("106001",3,"2026-02-25","1056"),record("106001",3,"2026-02-26","1056")]);
    assert.equal(run('getPoolStats("定向採購").total'),3);
    assert.deepEqual(plain(run('getUpJourneys("定向採購").map(x=>x.count)')),[null,1]);
    assert.equal(run('getPoolUpCost("定向採購").average'),"1.0");
    assert.equal(run('getUpRateStats("定向採購").unknownCount'),1);
    assert.equal(run('getOrangeHistory("定向採購").history[0].upStatus'),"unknown");
    run('renderRecruitmentAnalysis()');
    assert.match(elements.get("analysisKpis").innerHTML,/1 未判定/);
    assert.match(elements.get("recentEliteList").innerHTML,/未判定/);
    const unit=plain(run('aggregateUnitsV12("character").find(unit=>unit.name==="萊婭")'));
    assert.equal(unit.up,2);
    assert.equal(unit.elite,2);
    assert.equal(unit.unknownCost,1);
    assert.equal(run('metricValuesV12(aggregateUnitsV12("character").find(unit=>unit.name==="萊婭")).eliteCost'),"1.0 抽");
    context.currentRecord=unknown;
    assert.match(run("getRecordPoolName(currentRecord)"),/未識別期別/);
  });
  await test("T10","定向及軍備跨期保底",()=>{
    useRecords([...pulls("1023001",3,"2025-01-05",30),...pulls("106001",3,"2025-01-20",35,"1032"),
      ...pulls("1024001",4,"2025-01-05",30),...pulls("105001",4,"2025-01-20",35,"11053")]);
    for (const source of ["定向採購","軍備提升"]) {
      context.poolName=source;
      const journey=plain(run("getUpJourneys(poolName)[0]"));
      assert.equal(journey.count,65);
      assert.equal(journey.crossPeriod,true);
      assert.equal(run("getOrangeHistory(poolName).history[0].count"),65);
      assert.equal(run("getGameRecords(poolName).filter(record=>getPeriodKey(record)===getUpJourneys(poolName)[0].periodId).length"),35);
    }
  });
  await test("T11","自選池獨立保底",()=>{
    const pool={poolId:"selected",poolType:6,server:"hao-asia",featuredFiveStar:[{id:"1034",name:"瑪綺朵"}],
      selectionCandidates:[{id:"1039",name:"索米"},{id:"1025",name:"托洛洛"}]};
    const map={...resolver.mergePools({pools:[{...pool,startDate:"2025-03-01",endDate:"2025-03-20"},
      {...pool,startDate:"2025-04-01",endDate:"2025-04-20"}]}),serverKey:"hao-asia"};
    useMap(map);
    useRecords([...pulls("selected",6,"2025-03-10",6,"1039"),...pulls("selected",6,"2025-03-11",3),
      ...pulls("selected",6,"2025-04-10",5,"1039"),...pulls("selected",6,"2025-04-11",2)]);
    assert.deepEqual(plain(run('getUpJourneys("自選人形").map(x=>x.count)')),[6,5]);
    assert.deepEqual(plain(run('getOrangeHistory("自選人形").history.map(x=>x.count)')),[6,5]);
    assert.equal(run('getOrangeHistory("自選人形").currentPity'),2);
    assert.equal(run('getMaxConsecutiveUp("自選人形")'),1);
    assert.equal(classification(record("selected",6,"2025-03-10","1025")).status,"unknown");
    assert.equal(classification(record("selected",6,"2025-03-10","1025",{selectedItemId:"1025"})).status,"up");
  });
  const writes=[];
  const stubApi = {
    loadRecords:async()=>[],loadExternalAcquisitions:async()=>[],loadItemMap:async()=>itemMap,
    loadSignatureMap:async()=>({}),loadCharacterArtMap:async()=>({}),loadWeaponArtMap:async()=>({}),
    loadOutfitPoolMap:async()=>({}),loadPoolMap:async()=>fullMap,
    saveRecords:async values=>writes.push(plain(values))
  };
  window.gf2API=stubApi;
  const noRenderFunctions=["renderRecords","renderStats","renderSpecialRecords","renderOrangeHistory","renderTargetCharacterStats","renderAppearanceAnalysis","updateStatsDate"];
  context.noRenderFunctions=noRenderFunctions;
  run("for (const name of noRenderFunctions) globalThis[name] = () => {}");
  await test("T12","舊版 JSON 匯入",async()=>{
    const old=[{id:"3_106001_1032_1737374400_0",source:"定向採購",poolType:3,poolId:106001,itemId:"1032",
      name:"舊名稱",rarity:"橙色",time:"2025-01-20 12:00:00"}];
    const snapshot=plain(old);
    stubApi.loadRecords=async()=>old;
    writes.length=0;
    await run("loadRecords()");
    assert.deepEqual(old,snapshot);
    assert.deepEqual(plain(run("rawRecords")),snapshot);
    assert.equal(run("records[0].name"),"黛煙");
    assert.equal(run("records[0].rawTimestamp"),1737374400);
    assert.equal(writes.length,0,"loading must not save rewritten records");
  });
  await test("T13","GFL2 HELP 匯入",async()=>{
    context.payload={"hao-asia":{"3":[{pool_id:106001,item_id:1032,time:1737374400},{pool_id:106001,item_id:1032,time:1737374400}]}};
    const result=plain(run("normalizeGfl2HelpImport(payload)"));
    assert.equal(result.serverKey,"hao-asia");
    assert.equal(result.records.length,2);
    assert.equal(new Set(result.records.map(x=>x.id)).size,2);
    assert.ok(result.records.every(x=>x.rawTimestamp===1737374400 && x.serverKey==="hao-asia" && x.poolId===106001 && x.itemId==="1032"));
    context.newRecords=result.records;
    run("rawRecords=[]; poolMap={...poolMap,serverKey:'hao-asia'}");
    assert.equal((await run("addRecords(newRecords)")).addedCount,2);
    assert.equal((await run("addRecords(newRecords)")).addedCount,0);
    assert.deepEqual(writes.at(-1),result.records);
    context.multiPayload={"hao-asia":{"3":[{pool_id:106001,item_id:1032,time:1737374400},null]},
      "hao-jp":{"3":[{pool_id:106001,item_id:1056,time:1737374400}]}};
    assert.equal(run("normalizeGfl2HelpImport(multiPayload).requiresSelection"),true);
    const chosen=plain(run("normalizeGfl2HelpImport(multiPayload,findGfl2HelpServers(multiPayload)[0])"));
    assert.equal(chosen.serverKey,"hao-asia");
    assert.equal(chosen.invalidRecords,1);
    assert.equal(chosen.records.length,1);
    assert.equal(run("normalizeGfl2HelpImport(multiPayload,findGfl2HelpServers(multiPayload)[1]).records[0].serverKey"),"hao-jp");
    context.storeBackup={accounts:[{name:"原帳號",server:"台港澳服",uid:"A",records:result.records},
      {name:"第二帳號",server:"日服",uid:"B",records:[]}]};
    assert.deepEqual(plain(run("findAccountBackupSources(storeBackup).map(s=>[s.account.uid,s.recordCount])")),[["A",2],["B",0]]);
    assert.equal(resolver.serverKey("台港澳服"),"hao-asia");
    assert.equal(resolver.serverKey("日服"),"hao-jp");
    assert.equal(resolver.serverKey("韓服"),"hao-kr");
  });
  await test("T14","資料表更新保留歷史期別",()=>{
    const newPool={poolId:"106001",poolType:3,startDate:"2027-01-01",endDate:"2027-01-20",
      featuredFiveStar:[{id:"1034",name:"瑪綺朵"}]};
    const preserved=resolver.mergePools(fullMap,{pools:[newPool]});
    assert.equal(preserved.poolCount,fullMap.poolCount+1);
    assert.equal(preserved.externalComparisons.length,110);
    assert.equal(poolName(record("106001",3,"2025-01-20","1032"),preserved),"黛煙");
    assert.equal(poolName(record("106001",3,"2026-02-25","1056"),preserved),"萊婭");
    assert.equal(poolName(record("106001",3,"2027-01-10","1034"),preserved),"瑪綺朵");
    const old=historical.pools.find(pool=>pool.poolId==="1023001");
    const legacy={...old,startDate:"2024-12-26",endDate:"2025-01-15"};
    delete legacy.matchWindow;
    delete legacy.externalSchedules;
    const merged=resolver.mergePools(fullMap,{pools:[legacy]});
    assert.equal(merged.poolCount,fullMap.poolCount);
    assert.equal(merged.pools.find(pool=>pool.poolId==="1023001").matchWindow.end,"2025-01-16");
    // Exercise the production archive persistence helpers with a temporary
    // user-data folder, then simulate a future application Table replacement.
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),"gf2-pool-archive-"));
    try {
      const mainSource=fs.readFileSync("main.js","utf8");
      const snippet=mainSource.slice(mainSource.indexOf("function readJsonFile("),mainSource.indexOf("function mergeDataMap("));
      const archiveContext=vm.createContext({fs,path,crypto:require("node:crypto"),poolResolver:resolver,dataDir:dir,__dirname:process.cwd()});
      vm.runInContext(mainSource.slice(mainSource.indexOf("function writeFileAtomic("),mainSource.indexOf("function validateAccountStore(")),archiveContext);
      vm.runInContext(snippet,archiveContext);
      vm.runInContext('savePoolArchive("poolMap.generated.json",mergeStoredPoolArchive("poolMap.generated.json"))',archiveContext);
      vm.runInContext('savePoolArchive("poolHistory.json",mergeStoredPoolArchive("poolHistory.json"))',archiveContext);
      archiveContext.__dirname=dir+"/new-bundle";
      fs.mkdirSync(archiveContext.__dirname);
      fs.writeFileSync(path.join(archiveContext.__dirname,"poolMap.generated.json"),JSON.stringify({pools:[newPool]}));
      const map=vm.runInContext('poolResolver.mergePools(mergeStoredPoolArchive("poolMap.generated.json"),mergeStoredPoolArchive("poolHistory.json"))',archiveContext);
      assert.equal(map.poolCount,fullMap.poolCount+1);
      assert.equal(map.externalComparisons.length,110);
    } finally {fs.rmSync(dir,{recursive:true,force:true});}
  });
  await test("T15","原始統計一致性",()=>{
    const fixture=[...pulls("103001",3,"2025-01-05",3,"1025"),record("not-found",3,"2025-08-01","1034"),record("1001",1,"2025-08-02","1025")];
    const snapshot=plain(fixture);
    useRecords(fixture);
    const before=window.gf2OverviewStats.computeOverviewSummary(fixture,()=>1,r=>r.name==="托洛洛");
    const after=plain(run("window.gf2OverviewStats.computeOverviewSummary(records,getRecordPullCount,getUpClassification)"));
    assert.equal(before.totalPulls,after.totalPulls);
    assert.equal(before.eliteCount,after.eliteCount);
    assert.equal(fixture.length,5);
    assert.equal(after.upCount,1);
    assert.equal(after.unknownCount,1);
    assert.deepEqual(fixture,snapshot);
  });
  await test("T16","特殊卡池回歸測試",()=>{
    // Restore the real appearance renderer; only its final navigation callback
    // is stubbed, since this test has no actual Electron window.
    const appearanceSource=source.slice(source.indexOf("function renderAppearanceAnalysis("),source.indexOf("function renderPagination("));
    vm.runInContext(appearanceSource,context);
    run("renderRecruitmentAnalysis = () => {}");
    context.fixtureItemMap={...itemMap,"fixture-purple":{name:"測試稀有武器",type:"武器",rarity:"紫色"}};
    context.fixtureOutfit=require("../outfitPoolMap.json");
    run("itemMap=fixtureItemMap; outfitPoolMap=fixtureOutfit");
    useRecords([
      record("254001",9,"2026-11-19 12:00:00","31115",{name:"衣裝·濯浪焦點",rarity:"橙色"}),
      record("254001",9,"2026-11-19 12:00:01","276",{name:"濯浪代幣",rarity:"紫色"}),
      record("99001",8,"2026-11-19 12:00:00","1034",{rarity:"橙色"}),
      record("99001",8,"2026-11-19 12:00:01","fixture-purple",{rarity:"紫色",name:"測試稀有武器",type:"武器"})
    ]);
    run("renderAppearanceAnalysis()");
    assert.match(elements.get("outfitPoolStats").innerHTML,/濯浪焦點/);
    assert.match(elements.get("outfitPoolStats").innerHTML,/第 1 抽/);
    assert.match(elements.get("mysteryBreakdown").innerHTML,/108 碎片/);
    assert.match(elements.get("mysterySummary").innerHTML,/兌換後剩餘 18 碎片/);
    assert.equal(run("window.gf2OverviewStats.computeOverviewSummary(records,getRecordPullCount,getUpClassification).totalPulls"),0);
  });
  assert.equal(passed,16);
  console.log("T01–T16: 16/16 passed");
}

main().catch(error=>{console.error(error);process.exitCode=1});
