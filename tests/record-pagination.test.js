const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const resolver = require("../src/pool-resolver");
const source = fs.readFileSync("src/renderer.js", "utf8");
const rendererCore = source.slice(0,source.indexOf('document.getElementById("accountSwitcherBtn").addEventListener'));
const recordHandlers = source.slice(source.indexOf('document.getElementById("recordPrevBtn").addEventListener'),source.indexOf("async function startAccountSync("));
const analysisHandlers = source.slice(source.indexOf("function initRecruitmentAnalysisInteractions()"),source.indexOf("function initAppNavigation()"));
const html = fs.readFileSync("src/index.html","utf8");
const key = "gf2.records.pageSize";

function element() {
  const children = [], classes = new Set(), events = new Map();
  return {children, events, dataset:{}, value:"", textContent:"", disabled:false,
    set innerHTML(value){this.markup=value;children.length=0;},
    get innerHTML(){return this.markup||"";},
    classList:{
      add(name){classes.add(name);},
      remove(name){classes.delete(name);},
      contains(name){return classes.has(name);},
      toggle(name,state){state?classes.add(name):classes.delete(name);}
    },
    appendChild(child){children.push(child);},
    querySelectorAll(){return [];},
    addEventListener(name,handler){events.set(name,handler);},
    focus(){this.focused=true;}
  };
}

function harness(storage) {
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id,element());
    return elements.get(id);
  };
  const document = {
    getElementById:get,
    createElement:element,
    querySelector(selector){return [".elite-history-actions",".elite-history-shell","#recordsPage .pagination"].includes(selector)?get(selector):null;},
    querySelectorAll(){return [];}
  };
  const context = vm.createContext({
    window:{gf2PoolResolver:resolver},document,console,requestAnimationFrame:callback=>callback(),
    localStorage:{getItem:name=>storage.get(name)??null,setItem:(name,value)=>storage.set(name,value)}
  });
  const run = code => vm.runInContext(code,context);
  run(rendererCore);
  run(recordHandlers);
  run("initRecordPageSizeControls()");
  const fire = (id,type,event={}) => get(id).events.get(type)({target:get(id),preventDefault(){},...event});
  const select = value => {get("recordPageSizeSelect").value=String(value);fire("recordPageSizeSelect","change");};
  const custom = value => {
    select("custom");
    get("recordCustomPageSizeInput").value=String(value);
    fire("recordCustomPageSizeForm","submit");
  };
  const data = records => {context.fixture=records;run("records=fixture;rawRecords=fixture;currentRecordPage=1;renderRecords()");};
  return {run, get, context, fire, select, custom, data, rowCount:()=>get("recordTable").children.length};
}

const fixture=Array.from({length:43},(_,i)=>({
  id:`draw-${i+1}`,time:`2026-10-10 21:00:${String(i).padStart(2,"0")}`,
  name:i%2?"人形 A":"人形 B",source:"定向採購",rarity:i%2?"橙色":"紫色",type:"人形",itemId:"1077",itemNum:1
}));
fixture.push({id:"summary",summaryOnly:true,pullCount:50,source:"定向採購"});

const storage = new Map();
const h=harness(storage);
const original=JSON.stringify(fixture);
h.data(fixture);
assert.match(html, /id="recordPageSizeSelect"[^>]*>.*value="10">10 筆/);
assert.match(html, /id="recordCustomPageSizeInput" type="number" min="1" max="200" step="1" required/);
assert.equal(h.run("recordsPerPage"),6);
assert.equal(h.rowCount(),6);
assert.equal(h.get("recordPageSizeSelect").value,"6");
assert.equal(h.get("recordFilterSummary").textContent,"43 筆");
assert.equal(h.get("recordPageNumbers").children.length,8);

h.select(10);
assert.equal(h.rowCount(),10);
assert.equal(h.get("recordPageNumbers").children.length,5);
assert.equal(storage.get(key),"10");
h.fire("recordNextBtn","click");
assert.equal(h.run("currentRecordPage"),2);
h.fire("recordLastBtn","click");
assert.equal(h.run("currentRecordPage"),5);
assert.equal(h.rowCount(),3);
assert.equal(h.get("recordNextBtn").disabled,true);
h.fire("recordPrevBtn","click");
assert.equal(h.run("currentRecordPage"),4);
h.fire("recordFirstBtn","click");
assert.equal(h.run("currentRecordPage"),1);

h.fire("recordLastBtn","click");
h.select(20);
assert.equal(h.run("currentRecordPage"),3);
assert.equal(h.rowCount(),3);
h.select("custom");
assert.equal(h.get("recordCustomPageSizeForm").classList.contains("hidden"),false);
assert.equal(h.get("recordCustomPageSizeInput").focused,true);
h.get("recordCustomPageSizeInput").value="13";
h.fire("recordCustomPageSizeForm","submit");
assert.equal(h.run("recordsPerPage"),13);
assert.equal(h.run("currentRecordPage"),4);
assert.equal(h.rowCount(),4);
assert.equal(storage.get(key),"13");

for(const invalid of ["0","-1","2.5","201","","abc"]){
  h.custom(invalid);
  assert.equal(h.run("recordsPerPage"),13);
  assert.equal(storage.get(key),"13");
}
const restored=harness(storage);
restored.data(fixture);
assert.equal(restored.get("recordPageSizeSelect").value,"custom");
assert.equal(restored.get("recordCustomPageSizeInput").value,"13");
assert.equal(restored.rowCount(),13);

restored.select(10);
restored.get("recordRarityFilter").value="橙色";
restored.fire("recordRarityFilter","change");
assert.equal(restored.rowCount(),10);
assert.equal(restored.get("recordFilterSummary").textContent,"21 筆");
restored.fire("recordLastBtn","click");
assert.equal(restored.rowCount(),1);
restored.get("recordSearchInput").value="不存在";
restored.fire("recordSearchInput","input");
assert.equal(restored.rowCount(),0);
assert.equal(restored.get("#recordsPage .pagination").classList.contains("hidden"),true);
restored.fire("emptyClearFiltersBtn","click");
assert.equal(restored.rowCount(),10);
assert.equal(restored.run("recordsPerPage"),10);
assert.equal(JSON.stringify(fixture),original);

// Exercise the existing recruitment-to-record navigation with the chosen page size.
restored.run(analysisHandlers);
restored.run("renderRecruitmentAnalysis=()=>{}; globalThis.navigateToPage=()=>{}; initRecruitmentAnalysisInteractions()");
const selected=fixture[1];
restored.fire(".elite-history-shell","click",{target:{closest:selector=>selector==="[data-open-record]"?{dataset:{openRecord:selected.id}}:null}});
assert.equal(restored.run("currentRecordPage"),3);
assert.equal(restored.rowCount(),1);
assert.equal(restored.get("recordTable").children[0].classList.contains("record-focus-row"),true);

for(const invalid of ["0","NaN","250","2.5"]){
  const invalidStorage=new Map([[key,invalid]]);
  assert.equal(harness(invalidStorage).run("recordsPerPage"),6);
}
console.log("Record page size: presets, custom input, persistence, paging, filters, and record navigation passed");
