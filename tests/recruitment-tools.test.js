const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const {caps, estimate, latestPity, reportTotals} = require("../src/recruitment-tools");
const {distribution, evaluate, planBudget} = require("../src/recruitment-probability");
const {buildCatalog, forecastLineups, planSchedule} = require("../src/pool-catalog");

const plan = {
  doll:{target:1, owned:0, pity:20, state:"normal"},
  weapon:{target:1, owned:0, pity:30, state:"guaranteed"},
  tickets:60, pieces:1500
};
const result = estimate(plan);
assert.deepEqual(result.character, {remaining:1, eliteIn:60, lower:140, upper:140});
assert.deepEqual(result.arms, {remaining:1, eliteIn:40, lower:40, upper:40});
assert.equal(result.available,70);
assert.equal(result.shortage,110);
assert.equal(estimate({...plan,doll:{...plan.doll,target:7,owned:5}}).upper,340);
assert.equal(estimate({...plan,doll:{...plan.doll,owned:1},tickets:50}).shortage,0);
assert.deepEqual(estimate({...plan,doll:{...plan.doll,pity:null,state:"unknown"}}).character,
  {remaining:1,eliteIn:null,lower:1,upper:160});
assert.equal(estimate({...plan,pieces:149,tickets:0}).available,0);
const trustedOff = () => ({status:"off",confidence:"regional-table"});
const history = [{rarity:"橙色"}, {rarity:"藍色"}, {rarity:"紫色"}];
assert.deepEqual(latestPity(history,caps.doll,trustedOff,()=>1),{pity:2,state:"guaranteed"});
assert.deepEqual(latestPity(history,caps.doll,()=>({status:"off",confidence:"mainland-id"}),()=>1),{pity:2,state:"unknown"});
assert.deepEqual(latestPity(history.slice(1),caps.doll,trustedOff,()=>1),{pity:null,state:"unknown"});
assert.deepEqual(latestPity([...history,{summaryOnly:true}],caps.doll,trustedOff,()=>1),{pity:null,state:"unknown"});
const character = {off:1,acquisitionPulls:80,completedUp:2,unknownCost:1,totalPulls:119};
const weapon = {off:0,acquisitionPulls:20,completedUp:1,unknownCost:0,totalPulls:37};
assert.deepEqual(reportTotals(character,weapon),{
  cost:100,up:3,off:1,hitRate:0.75,upProbability:0.03,upAverage:100/3,unknown:1
});

const reference = distribution(1,0);
assert.equal(reference.expected.toFixed(2),"79.33");
assert.equal(reference.hardCap,160);
assert.equal(reference.cdf[160],1);
assert.ok(Math.abs(reference.cdf[1]-0.003)<1e-12);
const percentiles = [0.10,0.25,0.50,0.75,0.90,0.95,0.99];
const budgets = model => percentiles.map(chance=>model.cdf.findIndex(probability=>probability>=chance));
assert.deepEqual(budgets(reference),[34,61,67,120,127,130,134]);
const mixed = distribution(1,1);
assert.equal(mixed.expected.toFixed(3),"136.636");
assert.equal(mixed.hardCap,300);
assert.ok(mixed.cdf.every((value,index)=>!index || value>=mixed.cdf[index-1]));
assert.deepEqual(budgets(mixed),[78,112,129,174,187,211,239]);
const completed = (count, probabilityEligible = true) => ({count,probabilityEligible});
const one = {owned:0, target:1, pity:0, state:"normal"};
const skip = {...one, target:0};
const sample = (size, pulls = 50) => Array.from({length:size}, () => completed(pulls));
const budgetFor = history => planBudget([one,skip], [history,[]]);
assert.equal(planBudget([one,one],[[],[]]).recommended, mixed.cdf.findIndex(p => p >= 0.6));
assert.equal(budgetFor([...sample(9),completed(1,false)]).personal, null);
for (const size of [10,20]) {
  assert.equal(budgetFor(sample(size)).personal, 50);
  assert.equal(budgetFor(sample(size)).recommended, reference.cdf.findIndex(p => p >= 0.6));
}
assert.equal(budgetFor([...sample(30), ...Array(20).fill(completed(20))]).recommended, 20);
assert.equal(planBudget([{...one,pity:79,state:"guaranteed"},skip],[sample(21),[]]).recommended,1);
assert.equal(planBudget([skip,{...one,pity:69,state:"guaranteed"}],[[],[]]).recommended,1);
assert.equal(planBudget([skip,skip],[sample(21),[]]).recommended,0);
const losses = Array(21).fill({...completed(110), offRates:[{count:60}]});
assert.equal(planBudget([{...one,pity:30,state:"guaranteed"},skip],[losses,[]]).recommended,20);
assert.equal(planBudget([{...one,pity:30,target:2},skip],[losses,[]]).recommended,190);
const fromEvents = (...upPullDetails) => ({stat:{upPullDetails}});
const ranked = evaluate(fromEvents(completed(1),completed(70,false)),fromEvents(completed(1)));
assert.equal(ranked.title,"番茄大王");
assert.equal(ranked.probability, mixed.cdf[2]);
const sixPlusOne = evaluate(fromEvents(...sample(7, 75)), fromEvents(completed(72)));
assert.equal(sixPlusOne.title, "如期抵達");
assert.equal((sixPlusOne.probability * 100).toFixed(1), "43.9");
assert.equal(evaluate(fromEvents(completed(52),completed(61),completed(45)),fromEvents(completed(48))).title,"傳奇指揮官");
assert.equal(evaluate(fromEvents(completed(160)),fromEvents()).title,"艾默號破產");
assert.equal(evaluate(fromEvents(completed(16,false)),fromEvents()),null);
assert.equal(evaluate(fromEvents(),fromEvents()),null);

const fixture = require("./fixtures/pool-catalog-regression.json");
const now = Date.parse("2026-12-12T12:00:00+08:00");
const intl = forecastLineups(buildCatalog(fixture),"intl",now);
const names = period => period.entries.map(entry => entry.doll);
assert.deepEqual(intl.map(names), [
  ["伊格蕾塔","米蒂爾","瑪綺朵","櫻花"],
  ["希麗雅","芙鈴","維爾德","桑朵萊希"],
  ["代理人","克萊妲","劉蒔","路易士"],
  ["針","阿斯緹亞","六分儀","OTs-14"],
  ["破壞者","伊格蕾塔","索米","索普"],
  ["卡蘿","希麗雅","絳雨","米什緹"],
  ["莉絲貝特","代理人"],
  ["江小愛","針"]
]);
assert.equal(intl[0].date,"2026-12-31");
assert.equal(intl[0].entries[1].confidence,"high");
assert.deepEqual(intl[1].entries.map(entry => entry.kind), ["debut","first-rerun","first-rerun","team-rerun"]);
assert.ok(intl.every(period => period.entries[1].kind === "first-rerun" &&
  period.entries.slice(1).every(entry => entry.reason === "預估復刻")));
assert.equal(intl.at(-1).date,"2027-05-27");
const timeline = planSchedule(buildCatalog(fixture),now);
assert.deepEqual(timeline.get("伊格蕾塔").map(entry=>entry.date),["2026-12-31","2027-03-25"]);
assert.equal(timeline.get("伊格蕾塔")[0].early,null);
assert.equal(timeline.get("希麗雅")[0].early,19);
const midnight = planSchedule(buildCatalog(fixture),Date.parse("2026-12-13T00:00:00+08:00"));
assert.equal(midnight.get("希麗雅")[0].early,18);
assert.equal(planSchedule(buildCatalog(fixture),Date.parse("2026-12-31")).get("伊格蕾塔")[0].status,"awaiting");
const extended = structuredClone(fixture);
extended.forecastData.cnDebuts.push({...extended.forecastData.cnDebuts.at(-1),doll:"測試新角色",start:"2027-01-26"});
assert.deepEqual(names(forecastLineups(buildCatalog(extended),"intl",now).at(-1)),["測試新角色","破壞者"]);
assert.notEqual(intl[3].entries[0].element,intl[3].entries[2].element);
const noTeamData = {...fixture,forecastData:{...fixture.forecastData,teamGroups:undefined}};
assert.equal(forecastLineups(buildCatalog(noTeamData),"intl",now)[1].entries[3].doll,"桑朵萊希");
const duplicate = fixture.entries.find(entry=>entry.server==="cn" && entry.start==="2026-10-13" && entry.doll==="六分儀");
const duplicated = {...fixture,entries:[...fixture.entries,duplicate]};
assert.deepEqual(forecastLineups(buildCatalog(duplicated),"intl",now).map(names),intl.map(names));
const recent = {...fixture,entries:[...fixture.entries,
  {server:"intl",start:"2026-12-10",end:"2026-12-30",doll:"瑪綺朵"},
  {server:"intl",start:"2026-12-10",end:"2026-12-30",doll:"櫻花"}]};
assert.deepEqual(names(forecastLineups(buildCatalog(recent),"intl",now)[0]), ["伊格蕾塔","米蒂爾","瑪綺朵"]);
const cn = forecastLineups(buildCatalog(fixture),"cn",now);
assert.equal(cn[0].entries[0].doll,"針");
assert.ok(cn.every(period => period.entries.every(entry => entry.reason === "預估復刻")));
assert.ok(cn.every(period => period.entries.length && period.entries.every(entry => entry.kind === "first-rerun")));
const following = {...fixture,entries:[...fixture.entries,{server:"intl",start:"2026-12-31",end:"2027-01-20",doll:"米蒂爾"}]};
assert.ok(!forecastLineups(buildCatalog(following),"intl",now).some(period=>period.date==="2026-12-31"));
assert.deepEqual(forecastLineups(buildCatalog(fixture),"unknown",now),[]);
const html = fs.readFileSync("src/index.html","utf8");
assert.match(html, /id="reportNickname">暱稱/);
assert.match(html, /id="reportUid">UID/);
assert.match(html, /id="reportCanvas" width="1200" height="640"/);
assert.doesNotMatch(html,/reportProbabilityTable|report-method/);
assert.ok(!html.includes('id="reportCost"'));

function verifyRankProvenance() {
  const renderer = fs.readFileSync("src/renderer.js","utf8");
  const source = renderer.slice(renderer.indexOf("function computeUpJourneys("),renderer.indexOf("function getAcquisitionStats("));
  const own = (status, confidence = "table", extra = {}) => ({status,confidence,rarity:"橙色",name:"人形",...extra});
  const context = vm.createContext({
    permanentTargetCharacters:["常駐"],permanentWeaponNames:[],
    getPityGroups:()=>[[own("up"),own("off"),own("up"),own("up","mainland-id"),own("up"),
      own("up"),own("up","table",{manual:true}),own("up"),own("up","table",{name:"常駐"})]],
    getRecordPullCount:()=>1,getPeriodKey:()=> '["period","a"]',getUpClassification:record=>record,
    createRecordId:()=>null,hasPreviousPeriodPulls:()=>false,sortByGameOrder:x=>x,
    window:{gf2PoolResolver:{timestamp:()=>null}}
  });
  vm.runInContext(source,context);
  const eligible = source => Array.from(vm.runInContext(`computeUpJourneys("${source}").map(event=>event.probabilityEligible)`,context));
  assert.deepEqual(eligible("定向採購"),[false,true,false,false,true,false,false,false]);
  assert.ok(eligible("自選人形").every(result=>!result));
}
verifyRankProvenance();

function verifyReportArtwork() {
  const code = fs.readFileSync("main.js","utf8");
  const method = code.slice(code.indexOf('ipcMain.handle("load-recruitment-report-art"'),
    code.indexOf('ipcMain.handle("save-recruitment-report"'));
  let handler;
  const lookup = require("../characterArtMap.json");
  const context = vm.createContext({
    ipcMain:{handle(channel,fn){assert.equal(channel,"load-recruitment-report-art");handler=fn;}},
    bundledCharacterArtMapFile:"bundled", userCharacterArtMapFile:"data",
    mergeDataMap:()=>lookup,preferManagedUserCatalog:()=>false,
    reportArtData:asset=>asset || null
  });
  vm.runInContext(method,context);
  const result = handler(null,"阿斯緹亞");
  const suomi = handler(null,"索米");
  assert.equal(suomi.closeup,lookup.roles["索米"].closeup);
  assert.equal(suomi.doll,lookup.roles["索米"].illustration);
  assert.equal(result.doll,lookup.roles["阿斯緹亞"].illustration);
  assert.deepEqual(result.layout,lookup.presentation[result.doll]);
  assert.ok(result.layout.portrait);
  context.reportArtData = asset => asset === result.doll ? null : asset;
  const fallback = handler(null,"阿斯緹亞");
  assert.equal(fallback.doll,lookup.roles["阿斯緹亞"].display);
  assert.equal(fallback.layout,null,"立繪無法讀取時不得套用原圖的裁切座標");
  context.reportArtData = asset => asset || null;
  assert.equal(result.emblem,lookup.profiles.teams.ar.logo);
  assert.equal(result.team,"AR小隊");
  assert.equal(Object.hasOwn(result,"weapon"),false);
  assert.equal(handler(null,"未知").emblem,null);
}
verifyReportArtwork();

async function verifySaveHandler() {
  const code = fs.readFileSync("main.js","utf8");
  const snippet = code.slice(code.indexOf('ipcMain.handle("save-recruitment-report"'),
    code.indexOf('ipcMain.handle("load-outfit-pool-map"'));
  let handler;
  let output;
  let canceled = false;
  const context = vm.createContext({Buffer, Uint8Array,
    ipcMain:{handle(channel,fn){assert.equal(channel,"save-recruitment-report");handler=fn;}},
    dialog:{showSaveDialog:async options=>{
      assert.match(options.defaultPath,/^GF2GT-.*\.png$/);
      return {canceled, filePath:"preview.png"};
    }},
    writeFileAtomic(file,bytes) {output={file,bytes};}
  });
  vm.runInContext(snippet,context);
  const bytes = new Uint8Array(Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==","base64"));
  assert.equal(await handler(null,"角色",bytes),true);
  assert.deepEqual(output,{file:"preview.png",bytes:Buffer.from(bytes)});
  canceled = true;
  output = undefined;
  assert.equal(await handler(null,"角色",bytes),false);
  assert.equal(output,undefined);
  await assert.rejects(handler(null,"角色",new Uint8Array(8)),/格式無效/);
}
verifySaveHandler().then(()=>console.log("Recruitment tools: guarantees, report percentiles and rank, lineup confidence, PNG saving and privacy defaults passed"),
  error=>{console.error(error);process.exitCode=1;});
