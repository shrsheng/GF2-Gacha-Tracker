const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const resolver=require("../src/pool-resolver");
const baseline=require("../poolMap.generated.json");
const history=require("../poolHistory.json");
const catalog=require("../itemMap.json");
const signatures=require("../signatureMap.json");
const map={...resolver.mergePools(baseline,history),server:"台港澳服",serverKey:"hao-asia"};
const source=fs.readFileSync("src/renderer.js","utf8");
const progress=fs.readFileSync("src/progress-v12.js","utf8");
const window={gf2PoolResolver:resolver};
const context=vm.createContext({window,console,fixtureMap:map,catalog,signatures,artCatalog:require("../characterArtMap.json")});
const run=code=>vm.runInContext(code,context);
const plain=value=>JSON.parse(JSON.stringify(value));
run(fs.readFileSync("src/overview-stats.js","utf8"));
run(source.slice(0,source.indexOf('document.getElementById("accountSwitcherBtn").addEventListener')));
run(progress.slice(0,progress.indexOf("const closeDrawerOriginalV12")));
run("poolMap=fixtureMap;itemMap=catalog;signatureMap=signatures;characterArtMap=artCatalog");
const time="2026-09-10 12:00:00";
function record(id,itemId,poolId="236001",poolType=3,extra={}) {
  const info=catalog[itemId]||{name:"測試道具",rarity:"藍色",type:"武器"};
  return {id,time,itemId:String(itemId),poolId,poolType,source:({1:"常規採購",3:"定向採購",4:"軍備提升",6:"自選人形"})[poolType],
    name:info.name,rarity:info.rarity,type:info.type,serverKey:"hao-asia",...extra};
}
function useRecords(values) {
  context.fixture=values;
  run("records=fixture");
}

const timestamp=Date.parse("2026-09-10T12:00:00Z")/1000;
const original=record(`3_236001_1074_${timestamp}_0`,"1074","236001",3,{rawTimestamp:timestamp,pageOrder:5,pageIndex:0});
const incoming={...original,id:`3_236001_1074_${timestamp*1000}_0`,rawTimestamp:timestamp*1000,syncOrder:0};
const oldSecond=record("old-second","1074","236001",3,{rawTimestamp:timestamp,drawIndex:1});
let merged=resolver.mergeRecords([original],[incoming,{...incoming,id:"another",drawIndex:1,syncOrder:2}],"hao-asia",true);
assert.equal(merged.addedCount,1);
assert.equal(merged.skippedCount,1);
assert.equal(merged.records.length,2);
assert.equal(merged.records[0].id,original.id);
assert.equal(merged.records[0].rawTimestamp,timestamp);
assert.equal(merged.records[0].pageOrder,5);
assert.equal(original.syncOrder,undefined);
assert.equal(resolver.mergeRecords([original,oldSecond],[incoming,{...incoming,id:"another",drawIndex:1}],"hao-asia").addedCount,0);
assert.equal(resolver.mergeRecords([original,oldSecond],[incoming],"hao-asia",true).suspectedExtraCount,1);
assert.equal(resolver.mergeRecords([original],[{...incoming,serverKey:"hao-jp"}],"hao-asia").addedCount,1);
const different=record("new-off","1027","236001",3,{rawTimestamp:timestamp,syncOrder:1,pageOrder:0,pageIndex:1});
merged=resolver.mergeRecords([original],[incoming,different],"hao-asia",true);
useRecords(merged.records);
assert.deepEqual(plain(run('getGameRecords("定向採購").map(r=>r.id)')),["new-off",original.id]);
assert.equal(run('getUpJourneys("定向採購")[0].count'),2);

// A new end date is a schedule revision, while a different start time is a
// separate period even if a date and ID happen to be the same.
const pool={poolId:"revision",poolType:3,server:"hao-asia",startDate:"2026-06-01",endDate:"2026-06-20",featuredFiveStar:[{id:"1074"}]};
const revised={...pool,endDate:"2026-06-21"};
const revisionMap=resolver.mergePools({generatedAt:"2026-06-01",pools:[pool]},{generatedAt:"2026-06-20",pools:[revised]});
assert.equal(revisionMap.poolCount,1);
assert.equal(revisionMap.pools[0].endDate,"2026-06-21");
assert.ok(revisionMap.pools[0].periodAliases.includes(resolver.periodId(pool)));
assert.equal(resolver.definitionForKey(revisionMap,resolver.periodId(pool)).endDate,"2026-06-21");
assert.equal(resolver.mergePools(revisionMap,{generatedAt:"2026-06-01",pools:[pool]}).pools[0].endDate,"2026-06-21");
assert.equal(resolver.resolve(revisionMap,{...record("x","1074"),poolId:"revision",time:"2026-06-10"}, "hao-asia").endDate,"2026-06-21");

const acquired=[
  record("up","1025","103001",3,{time:"2025-01-05 12:00:00"}),
  record("standard","1025","1001",1,{time:"2025-01-11 12:00:00"}),
  record("off","1025","106001",3,{time:"2025-01-20 12:00:00"})
];
useRecords(acquired);
let owned=plain(run('aggregateUnitsV12("character").find(u=>u.name==="托洛洛")'));
assert.equal(owned.recordedCount,3);
assert.equal(owned.ownedCount,3);
assert.equal(owned.up,1);
assert.equal(owned.acquisitionPulls,1);
context.extra=[{id:"extra",itemType:"character",itemName:"托洛洛",quantity:2}];
run("externalAcquisitions=extra");
owned=plain(run('aggregateUnitsV12("character").find(u=>u.name==="托洛洛")'));
assert.equal(owned.ownedCount,5);
assert.equal(owned.acquisitionPulls,1);
run("externalAcquisitions=[]");
const permanentWeapon=record("permanent-weapon","10333","1001",1);
useRecords([acquired[1],permanentWeapon]);
assert.equal(run('aggregateUnitsV12("character").some(u=>u.name==="托洛洛")'),false);
assert.equal(run('aggregateUnitsV12("weapon").some(u=>u.name==="斯摩希克")'),false);
assert.equal(run('mergeLoadoutsV12().length'),0);
assert.equal(run('getPoolStats("常規採購").total'),2);
assert.equal(run('getOrangeHistory("常規採購").history.length'),2);
useRecords([acquired[2],permanentWeapon]);
assert.equal(run('aggregateUnitsV12("character").some(u=>u.name==="托洛洛")'),false);
assert.equal(run('getUpClassification(records[0]).status'),"off");
// Previously acquired permanent limited UP remains available, with later
// ownership counted separately. The regular pool no longer creates cards.
useRecords(acquired);
assert.equal(run('aggregateUnitsV12("character").find(u=>u.name==="托洛洛").ownedCount'),3);
assert.equal(run('aggregateUnitsV12("character").find(u=>u.name==="托洛洛").up'),1);
assert.equal(run('aggregateUnitsV12("character").find(u=>u.name==="托洛洛").acquisitionPulls'),1);
assert.equal(run('mergeLoadoutsV12().find(u=>u.name==="托洛洛").character.ownedCount'),3);
context.extra=[{id:"extra-limited",itemType:"character",itemName:"海倫",quantity:1}];
run("externalAcquisitions=extra");
assert.equal(run('aggregateUnitsV12("character").find(u=>u.name==="海倫").ownedCount'),1);
assert.equal(run('aggregateUnitsV12("character").find(u=>u.name==="海倫").up'),0);
run("externalAcquisitions=[]");

useRecords([record("summary","1074","236001",3,{summaryOnly:true,manual:true,pullCount:"65"})]);
assert.equal(run('getPoolStats("定向採購").total'),65);
assert.equal(run('window.gf2OverviewStats.computeOverviewSummary(records,getRecordPullCount,getUpClassification).totalPulls'),65);
assert.equal(run('getOrangeHistory("定向採購").history[0].count'),65);
assert.equal(run('getOrangeHistory("定向採購").history[0].initialCostUnverified'),false);
useRecords([record("first","1074"),record("second","1074","236001",3,{time:"2026-09-10 12:01:00"})]);
assert.deepEqual(plain(run('getOrangeHistory("定向採購").history.map(event=>event.initialCostUnverified)')),[true,false]);
assert.deepEqual(plain(run('getUpJourneys("定向採購").map(event=>event.initialCostUnverified)')),[true,false]);
assert.equal(run('getOrangeHistory("定向採購")===getOrangeHistory("定向採購")'),true);
useRecords([record("third","1074")]);
assert.equal(run('getOrangeHistory("定向採購").history.length'),1);
context.emptyMap={pools:[],server:"台港澳服",serverKey:"hao-asia"};
run("poolMap=emptyMap");
assert.equal(run('getUpClassification(records[0]).status'),"unknown");
assert.equal(run('getRecruitmentEventVisual({name:"未知",type:"未知"}).kind'),"unknown");

console.log("Data consistency: seconds/ms dedup, same-second order, revision evidence, ownership, legacy counts and cache invalidation passed");

// Squad selection is OR within the selection and AND with existing filters.
// Use catalog names so the name fallback also works with older art maps.
context.extra = [
  {id:"helen",itemType:"character",itemName:"海倫",quantity:1},
  {id:"klukai",itemType:"character",itemName:"可露凱",quantity:1},
  {id:"suomi",itemType:"character",itemName:"索米",quantity:1},
  {id:"unknown",itemType:"character",itemName:"未知人形",quantity:1},
  {id:"weapon",itemType:"weapon",itemName:"斯摩希克",quantity:1}
];
useRecords([]);
run("externalAcquisitions=extra;progressV12.sort='name';progressV12.teams=['elmo-combined','404-a']");
for (const mode of ["combined", "character"]) {
  const items = mode === "combined" ? "mergeLoadoutsV12()" : 'aggregateUnitsV12("character")';
  assert.deepEqual(plain(run(`filterSortV12(${items},"${mode}").map(item=>item.name)`)).sort(), ["海倫","可露凱"].sort());
}
run("progressV12.search='海倫'");
assert.deepEqual(plain(run('filterSortV12(aggregateUnitsV12("character"),"character").map(item=>item.name)')), ["海倫"]);
run("progressV12.search='';progressV12.filter='limited'");
assert.equal(run('filterSortV12(aggregateUnitsV12("character"),"character").length'), 0);
run("progressV12.filter='all'");
assert.ok(run('filterSortV12(aggregateUnitsV12("weapon"),"weapon").some(item=>item.name==="斯摩希克")'));
run("progressV12.teams=['unknown']");
assert.deepEqual(plain(run('filterSortV12(aggregateUnitsV12("character"),"character").map(item=>item.name)')), ["未知人形"]);
assert.equal(run('characterIdentityV12("未知人形").watermark'), "");
assert.equal(run('characterIdentityV12("未知人形").team'), "未確認小隊");
run("progressV12.teams=[]");
assert.equal(run('filterSortV12(aggregateUnitsV12("character"),"character").length'), 4);
assert.equal(run("getPoolStats('定向採購').total"), 0);
console.log("Squad filtering, unknown profiles and statistics isolation passed");


// Reordered manual templates preserve duplicates by occurrence rather than row ID.
const manual = (id,name,pullCount) => ({id,name,time:"2025-01-01 12:00:00",source:"定向採購",
  type:"人形",rarity:"橙色",manual:true,summaryOnly:true,pullCount});
const oldManual = [manual("row-0","海倫",65),manual("row-1","索米",70)];
const reversed = [manual("row-0-new","索米",70),manual("row-1-new","海倫",65)];
const manualMerged = resolver.mergeRecords(oldManual,reversed,"hao-asia");
assert.equal(manualMerged.addedCount,0);
assert.deepEqual(manualMerged.records,oldManual);
assert.equal(resolver.mergeRecords(oldManual,[...reversed,manual("row-2-new","海倫",65)],"hao-asia").addedCount,1);
assert.equal(resolver.mergeRecords(oldManual,[manual("different","海倫",80)],"hao-asia").addedCount,1);
assert.equal(run('getArtMetadataKey("file:///C:/Users/Test/data/assets/roles/displays/1067.png")'),"../assets/roles/displays/1067.png");
assert.equal(run('getArtMetadataKey("file:///C:/Users/Test/data/assets/roles/displays/1067.png?updated=1796382000")'),"../assets/roles/displays/1067.png");
context.revisedArtMap = structuredClone(context.artCatalog);
const newArt = "../assets/roles/displays/update-only.webp";
context.revisedArtMap.presentation[newArt] = {size:[250,125],inset:"inset(1% 2% 3% 4%)",drawerClearCorners:true};
context.revisedArtMap.profiles.teams["new-squad"] = {name:"資料更新小隊"};
context.revisedArtMap.profiles.roles["9999"] = {name:"資料更新人形",team:"new-squad",profession:"sentinel"};
context.downloadedArt = "file:///C:/Users/Test/data/assets/roles/displays/update-only.webp?updated=2";
run("characterArtMap=revisedArtMap");
assert.equal(run('characterIdentityV12("資料更新人形").team'),"資料更新小隊");
assert.match(run('characterIdentityV12("資料更新人形").name'),/GFL2_Icon_Sentinel\.png/);
assert.match(run('renderVisualArt(downloadedArt,"pc-portrait","資料更新人形")'),/data-art-size="250x125"/);
assert.equal(run('characterDrawerClassV12(downloadedArt,{acquisitionPulls:0})'),"character-drawer-hero");
console.log("Manual backup occurrence deduplication and downloaded-art metadata passed");
