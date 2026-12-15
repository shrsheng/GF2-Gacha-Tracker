const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const resolver = require("../src/pool-resolver");
const table = require("../poolMap.generated.json");
const history = require("../poolHistory.json");
const itemMap = require("../itemMap.json");
const map = {...resolver.mergePools(table, history), server:"台港澳服"};
const source = fs.readFileSync("src/renderer.js", "utf8");
const htmlSource = fs.readFileSync("src/index.html", "utf8");
const css = fs.readFileSync("src/style.css", "utf8");
const elements = new Map();
const document = {
  querySelectorAll(){return [];}, querySelector(){return null;},
  getElementById(id){
    if(!elements.has(id)) elements.set(id, {
      innerHTML:"", textContent:"", handlers:{}, dataset:{}, classList:{add(){},remove(){},toggle(){}},
      querySelector(){return {textContent:""};}, querySelectorAll(){return [];}, addEventListener(type, listener){this.handlers[type]=listener;}
    });
    return elements.get(id);
  }
};
const window = {gf2PoolResolver:resolver};
const context = vm.createContext({window, document, console});
vm.runInContext(fs.readFileSync("src/overview-stats.js", "utf8"), context);
vm.runInContext(source.slice(0,source.indexOf('document.getElementById("accountSwitcherBtn").addEventListener')), context);
const run = code => vm.runInContext(code, context);
const plain = value => JSON.parse(JSON.stringify(value));
const sources = {1:"常規採購",2:"新手採購",3:"定向採購",4:"軍備提升",6:"自選人形",7:"自選武器",8:"神秘箱",9:"新裝採購"};

let seq = 0;
function record(poolId, type, time, itemId, extra = {}) {
  const item = itemMap[itemId];
  return {poolId:String(poolId), poolType:type, source:sources[type], time, itemId:String(itemId),
    name:item?.name || "測試道具", rarity:item?.rarity || "藍色", type:item?.type || "武器",
    id:`draw-${++seq}`, ...extra};
}
function draws(poolId,type,date,count,elite = null) {
  return Array.from({length:count},(_,i) => record(poolId,type,
    `${date} 21:${String(Math.floor(i/60)).padStart(2,"0")}:${String(i%60).padStart(2,"0")}`,
    elite && i===count-1 ? elite : "blue"));
}
function setRecords(fixture, useRaw=false) {
  context.fixture = fixture;
  run(useRaw ? "rawRecords=fixture; rebuildRecordViews()" : "records=fixture");
}
function render(poolName) {
  context.poolName = poolName;
  run("renderRecruitmentPeriods(poolName,getOrangeHistory(poolName).history)");
  return elements.get("periodHistoryList").innerHTML;
}
function card(html, name) {
  const result = (html.match(/<details class="period-card"[\s\S]*?<\/details>/g) || []).find(value=>value.includes(`<strong>${name}</strong>`));
  assert.ok(result, `Missing card: ${name}`);
  return result;
}
function rows(html) {
  return [...html.matchAll(/<tr data-period-event="([^"]+)"[^>]*>([\s\S]*?)<\/tr>/g)].map(match=>({
    id:match[1], cells:[...match[2].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(cell=>cell[1].replace(/<[^>]*>/g,""))
  }));
}
function metrics(html) {
  const summary=html.split("</summary>")[0];
  return [...summary.matchAll(/<b>([^<]+)<\/b>/g)].map(match=>match[1]);
}
function crossFixture(extra = 0, type = 3) {
  const [prior,current,off,up] = type===3 ? ["236001","248001","1027","1077"] : ["237001","249001","11038","10773"];
  return [
    ...draws(prior,type,"2026-09-10",20,off),
    ...draws(prior,type,"2026-09-11",16),
    ...draws(current,type,"2026-10-08",50,up),
    ...draws(current,type,"2026-10-09",extra)
  ];
}

let passed = 0;
function test(number, label, fn) {
  context.map=map; context.itemMap=itemMap;
  run("poolMap=map; itemMap=globalThis.itemMap; records=[]; rawRecords=[]; recruitmentAnalysisState.selectedPeriodKey=null; recruitmentAnalysisState.selectedEventId=null");
  fn();
  passed++;
  console.log(`P${String(number).padStart(2,"0")} PASS - ${label}`);
}

test(1,"自選及重逢採購官方名稱與版本相容",()=>{
  const selected=table.pools.filter(pool=>[6,7].includes(pool.poolType));
  assert.equal(selected.length,18);
  assert.ok(selected.every(pool=>pool.displayName===pool.sourceTitle && Object.hasOwn(pool,"phase")));
  assert.deepEqual([...new Set(selected.map(p=>p.displayName))].sort(),
    ["自選採購·人形","自選採購·軍備","重逢採購·人形","重逢採購·軍備"].sort());
  const old={...selected.find(pool=>pool.poolId==="252001"),displayName:"自選人形｜第 16 期"};
  const restored=resolver.mergePools(table,{pools:[old]});
  assert.equal(restored.pools.find(p=>p.poolId==="252001").displayName,"重逢採購·人形");
  assert.equal(resolver.poolDisplayName({...old,sourceTitle:undefined}),"自選人形");
  assert.equal(resolver.poolDisplayName(table.pools.find(p=>p.poolId==="236001")),"定向採購｜OTs-14");
  setRecords([record("252001",6,"2026-09-01 21:00:00","1034",{selectedItemId:"1034"}),record("253001",7,"2026-09-01 21:00:00","10343",{selectedItemId:"10343"})]);
  assert.ok(card(render("自選人形"),"重逢採購·人形").includes("2026-08-27 ～ 2026-10-07"));
  assert.ok(card(render("自選武器"),"重逢採購·軍備").includes("2026-08-27 ～ 2026-10-07"));
});

test(2,"本期實際抽數及未出貨墊抽",()=>{
  setRecords(crossFixture(7));
  assert.deepEqual(metrics(card(render("定向採購"),"定向採購｜米蒂爾")),["57","1","1／0"]);
});
test(3,"本期菁英與 UP／歪獨立統計",()=>{
  setRecords(crossFixture());
  const html=render("定向採購");
  assert.deepEqual(metrics(card(html,"定向採購｜米蒂爾")),["50","1","1／0"]);
  assert.deepEqual(metrics(card(html,"定向採購｜OTs-14")),["36","1","0／1"]);
});
test(4,"以事件 ID 合併出貨與取得成本",()=>{
  setRecords([...draws("236001",3,"2026-09-01",7,"1074"),...draws("236001",3,"2026-09-02",3,"1074")]);
  const events=plain(run('getOrangeHistory("定向採購").history'));
  const journeys=plain(run('getUpJourneys("定向採購")'));
  context.events=events;context.journeys=journeys.reverse();
  const result=run('renderPeriodEventTable(events,new Map(journeys.map(journey=>[journey.eventId,journey])),new Map(events.map(event=>[event.eventId,event])),true)');
  assert.deepEqual(rows(result).map(row=>[row.id,row.cells[2],row.cells[3]]),
    [[events[0].eventId,"7 抽","7 抽"],[events[1].eventId,"3 抽","3 抽"]]);
});
test(5,"先歪後 UP 完整成本與 Tooltip",()=>{
  setRecords([...draws("236001",3,"2026-09-02",61,"1027"),...draws("236001",3,"2026-09-03",66,"1074")]);
  const html=render("定向採購");
  assert.deepEqual(rows(html).map(row=>row.cells.slice(0,4)),[["瓊玖","歪","61 抽","—"],["OTs-14","UP","66 抽","127 抽"]]);
  assert.match(html,/瓊玖（歪）：61 抽\nOTs-14（UP）：66 抽\n合計：127 抽/);
  assert.doesNotMatch(html,/class="period-cost-note"/);
});
test(6,"跨期保底：本期 50／菁英 66／UP 86",()=>{
  for(const [type,name] of [[3,"定向採購｜米蒂爾"],[4,"軍備提升｜絨鼠新星"]]){
    setRecords(crossFixture(0,type));
    const html=card(render(sources[type]),name);
    assert.deepEqual(metrics(html),["50","1","1／0"]);
    assert.deepEqual(rows(html)[0].cells.slice(1,4),["UP","66 抽＊","86 抽＊"]);
    assert.equal((html.match(/class="period-cost-note"/g)||[]).length,1);
    assert.equal(run("getPoolStats(poolName).total"),86);
    const drawer = run('renderRecordedPeriodEvents(poolName, getPeriodKey(records.at(-1)), {compact:true})');
    assert.match(drawer, /period-event-table is-compact/);
    assert.match(drawer, /<small class="period-event-time">2026-10-08 21:00:49<\/small>/);
    assert.deepEqual(rows(drawer).map(row=>row.cells.slice(1)),[["UP","66 抽＊","86 抽＊"]]);
  }
});
test(7,"同秒多次同名出貨依遊戲原始順序",()=>{
  const time="2026-09-01 21:00:00";
  const fixture=[
    record("236001",3,time,"1074",{id:"same",pageIndex:0}),
    record("236001",3,time,"blue",{pageIndex:1}),
    record("236001",3,time,"1074",{id:"same",pageIndex:2}),
    ...draws("236001",3,"2026-08-31",4)
  ];
  setRecords(fixture,true);
  const html=render("定向採購");
  assert.deepEqual(rows(html).map(row=>[row.id,row.cells[2],row.cells[3],row.cells[4]]),
    [["same#1","5 抽","5 抽",time],["same","2 抽","2 抽",time]]);
  assert.equal(new Set(rows(html).map(row=>row.id)).size,2);
  // Pre-existing suffixed IDs and generated duplicate suffixes also remain unique.
  const existingSuffix=record("236001",3,time,"1074",{id:"same#1",pageIndex:3});
  setRecords([...fixture,existingSuffix],true);
  assert.equal(new Set(rows(render("定向採購")).map(row=>row.id)).size,3);
});
test(8,"跨期符號由事件來源決定，獨立標記",()=>{
  setRecords(crossFixture(100));
  const cardHtml=card(render("定向採購"),"定向採購｜米蒂爾");
  assert.deepEqual(metrics(cardHtml),["150","1","1／0"]);
  assert.deepEqual(rows(cardHtml)[0].cells.slice(2,4),["66 抽＊","86 抽＊"]);
  setRecords([...draws("236001",3,"2026-09-10",20,"1027"),...draws("248001",3,"2026-10-08",50,"1077")]);
  assert.deepEqual(rows(card(render("定向採購"),"定向採購｜米蒂爾"))[0].cells.slice(2,4),["50 抽","70 抽＊"]);
  setRecords([...draws("252001",6,"2026-09-10",10),...draws("2210011",6,"2026-11-20",5,"1034")]);
  const selectedHtml=render("自選人形");
  assert.doesNotMatch(selectedHtml,/抽＊/);
  assert.deepEqual(rows(selectedHtml)[0].cells.slice(2,4),["5 抽","5 抽"]);
});
test(9,"無重複常駐備註，統一行高及抽數說明",()=>{
  setRecords(crossFixture());
  const html=card(render("定向採購"),"定向採購｜米蒂爾");
  const visible=html.replace(/<[^>]*>/g,"");
  assert.equal((visible.match(/含前期累積抽數/g)||[]).length,1);
  assert.doesNotMatch(visible,/本期獲取(?!明細)|含抽歪成本/);
  assert.match(html,/popovertarget="periodCostHelp"/);
  assert.match(htmlSource,/id="periodCostHelp" popover/);
  assert.match(css,/\.period-event-table th,\.period-event-table td \{[^}]*height: 28px/);
});
test(10,"常規與新手隱藏不適用欄位",()=>{
  for(const [id,type] of [["1001",1],["1101",2]]){
    setRecords(draws(id,type,"2026-09-01",8,"1027"));
    const html=render(sources[type]);
    assert.deepEqual([...html.matchAll(/<th scope="col">([^<]+)<\/th>/g)].map(match=>match[1]),["獲取物件","菁英獲取間隔","獲取時間"]);
    assert.equal(rows(html)[0].cells.length,3);
  }
});
test(11,"未識別、未知 UP、未出貨及未取得 UP",()=>{
  setRecords([record("missing",3,"2026-09-10 21:00:00","1074"),record("236001",3,"2026-09-11 21:00:00","1074")]);
  const html=render("定向採購");
  const missing=card(html,"定向採購（未識別期別）");
  assert.deepEqual(rows(missing)[0].cells.slice(1,4),["未知","1 抽","未知"]);
  assert.deepEqual(rows(card(html,"定向採購｜OTs-14"))[0].cells.slice(1,4),["UP","1 抽","未知"]);
  assert.doesNotMatch(html,/抽＊/);
  setRecords([record("missing",6,"2026-09-10 21:00:00","1074"),record("252001",6,"2026-09-11 21:00:00","1025")]);
  const selectedRows=rows(render("自選人形"));
  assert.deepEqual(selectedRows.map(row=>row.cells.slice(1,4)),[["歪","1 抽","—"],["未知","1 抽","未知"]]);
  // A permanent item that is also selectable cannot be classified without
  // the player's actual selection.
  context.customMap={...resolver.mergePools({pools:[{poolId:"selectable",poolType:6,sourceTitle:"自選採購·人形",startDate:"2026-09-01",endDate:"2026-09-30",selectionCandidates:[{id:"1025"}]}]}),server:"台港澳服"};
  run("poolMap=customMap");
  setRecords([record("selectable",6,"2026-09-10 21:00:00","1025")]);
  assert.deepEqual(rows(render("自選人形"))[0].cells.slice(1,4),["未知","1 抽","未知"]);
  run("poolMap=map");
  setRecords(draws("236001",3,"2026-09-10",20));
  assert.match(render("定向採購"),/本期尚無菁英獲取/);
  assert.equal(rows(render("定向採購")).length,0);
  setRecords(draws("236001",3,"2026-09-10",20,"1027"));
  assert.equal(rows(render("定向採購"))[0].cells[3],"—");
});
test(12,"展開／收合狀態與切換期別",()=>{
  setRecords(crossFixture());
  run(source.slice(source.indexOf("function initRecruitmentAnalysisInteractions()"),source.indexOf("function initAppNavigation()")));
  run("initRecruitmentAnalysisInteractions()");
  const toggle=elements.get("periodHistoryList").handlers.toggle;
  const key=run('getPeriodKey(records.at(-1))');
  const fakeCard={open:true,dataset:{periodKey:key}};
  toggle({target:{closest(){return fakeCard;}}});
  assert.match(card(render("定向採購"),"定向採購｜米蒂爾"),/<details[^>]* open>/);
  fakeCard.open=false;
  toggle({target:{closest(){return fakeCard;}}});
  assert.doesNotMatch(card(render("定向採購"),"定向採購｜米蒂爾"),/<details[^>]* open>/);
});
test(13,"特殊招募維持專用頁面",()=>{
  elements.get("periodHistoryList").innerHTML="original";
  elements.get("recruitmentSpecialAnalysis").innerHTML="special";
  for(const poolName of ["新裝採購","神秘箱"]){
    context.poolName=poolName;
    run('recruitmentAnalysisState.category="special"; recruitmentAnalysisState.poolName=poolName; renderRecruitmentAnalysis()');
    assert.equal(elements.get("periodHistoryList").innerHTML,"original");
    assert.equal(elements.get("recruitmentSpecialAnalysis").innerHTML,"special");
  }
  run('recruitmentAnalysisState.category="limited"; recruitmentAnalysisState.poolName="定向採購"');
});
test(14,"原始紀錄與總抽數保持一致，摘要相容",()=>{
  const fixture=[...crossFixture(7),record("248001",3,"2026-10-15 21:00:00","1077",{summaryOnly:true,manual:true,pullCount:9})];
  const snapshot=plain(fixture);
  setRecords(fixture,true);
  const before=plain(run('getPoolStats("定向採購")'));
  render("定向採購");
  assert.deepEqual(plain(run('getPoolStats("定向採購")')),before);
  assert.equal(before.total,102);
  assert.deepEqual(plain(run("rawRecords")),snapshot);
  assert.deepEqual(fixture,snapshot);
  assert.equal(plain(run('getOrangeHistory("定向採購").history')).at(-1).count,9);
  // A summary-only elite supplies an interval, not its individual pulls.
  // Do not invent an off-rate breakdown when the source intervals cannot add up.
  setRecords([...draws("236001",3,"2026-09-01",7),
    record("236001",3,"2026-09-02 21:00:00","1027",{summaryOnly:true,manual:true,pullCount:9}),
    ...draws("236001",3,"2026-09-03",4,"1074")]);
  const summaryHtml=render("定向採購");
  assert.deepEqual(rows(summaryHtml).map(row=>row.cells.slice(2,4)),[["9 抽","—"],["4 抽","20 抽"]]);
  assert.match(summaryHtml,/已記錄 UP 獲取成本：20 抽/);
  assert.doesNotMatch(summaryHtml,/瓊玖（歪）：16 抽/);
});
assert.equal(passed,14);
console.log("Period history: 14/14 passed");
