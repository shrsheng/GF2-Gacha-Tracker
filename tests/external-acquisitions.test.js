const assert = require("node:assert/strict");
const fs = require("node:fs");

const main = fs.readFileSync("main.js", "utf8");
const preload = fs.readFileSync("preload.js", "utf8");
const html = fs.readFileSync("src/index.html", "utf8");
const renderer = fs.readFileSync("src/renderer.js", "utf8");
const progress = fs.readFileSync("src/progress-v12.js", "utf8");

assert.match(main, /externalAcquisitions:\s*\[\]/, "新舊帳號都必須具備獨立的額外取得欄位");
assert.match(main, /load-external-acquisitions/);
assert.match(main, /save-external-acquisitions/);
assert.match(main, /version:\s*3[\s\S]*externalAcquisitions/, "v3 備份必須包含額外取得資料");
assert.match(preload, /loadExternalAcquisitions/);
assert.match(preload, /saveExternalAcquisitions/);

assert.match(html, /id="externalAcquisitionModal"/);
assert.match(html, /不會加入抽卡紀錄，也不影響機率、平均成本、命中率或歐非排名/);
assert.match(html, /data-data-action="external"/);
assert.match(renderer, /let externalAcquisitions = \[\]/);
assert.match(renderer, /function getExternalAcquisitionCount/);
assert.match(renderer, /Object\.values\(signatureMap \|\| \{\}\)/, "武器清單應使用專武白名單");
assert.match(renderer, /Object\.keys\(signatureMap \|\| \{\}\)/, "人形清單應使用菁英人形白名單");
assert.match(renderer, /generalSources\.has\(record\.source\)[\s\S]*mappedItem\?\.type === expectedType/, "正式紀錄補充項目仍須限制一般招募來源及正確類型");
assert.match(html, /名稱（僅菁英）/);
assert.match(html, /<select id="externalItemName" required>/, "名稱必須使用可捲動的原生下拉選單");
assert.match(renderer, /saveExternalAcquisitions/);
assert.match(renderer, /parsedData\?\.externalAcquisitions/);

assert.match(progress, /ownedCount=recordedCount\+externalCount/, "持有進度應合併所有正式取得與額外取得");
assert.match(progress, /completed:character\.ownedCount>=7&&signature\.ownedCount>=1/);
assert.match(progress, /sixSix:character\.ownedCount>=7&&signature\.ownedCount>=6/);
assert.match(progress, /function metricValuesV12\(item\)\{const completedCost=item\.acquisitionPulls/, "統計分母仍須使用正式抽卡成本");
assert.doesNotMatch(renderer, /records\.push\([^)]*external/i, "額外取得不得寫入原始抽卡紀錄");

console.log("external acquisitions isolation tests passed");


// The actual import merge must remain idempotent for old backups without IDs.
const vm = require("node:vm");
const context = vm.createContext({window:{}, console,
  itemMap: require("../itemMap.json"),
  signatureMap: require("../signatureMap.json"),
  characterArtMap: require("../characterArtMap.json"),
  weaponArtMap: require("../weaponArtMap.json"),
  records: [], externalAcquisitions: [], externalSourceLabels:{event_gift:"活動贈送",other:"其他"}});
vm.runInContext(renderer.slice(renderer.indexOf("function getExternalItemNames("), renderer.indexOf("function refreshExternalItemOptions(")),context);
const run = code => vm.runInContext(code,context);
assert.ok(run('getExternalItemNames("weapon").includes("妙爾尼爾")'));
assert.ok(run('!getExternalItemNames("character").includes("洛塔")'));
assert.ok(run('!getExternalItemNames("character").includes("火控演化禮盒")'));
assert.ok(run('!getExternalItemNames("character",[{source:"定向採購",itemId:"1041",name:"洛塔",rarity:"橙色"}]).includes("洛塔")'));
assert.ok(run('!getExternalItemNames("character",[{source:"定向採購",itemId:"1067",name:"錯誤名稱",rarity:"橙色"}]).includes("錯誤名稱")'));
context.entry={itemType:"character",itemName:"海倫",quantity:2,sourceType:"event_gift",acquiredAt:"2026-11-29"};
assert.equal(run("mergeImportedExternalAcquisitions([entry],[]).added"),1);
run("externalAcquisitions=mergeImportedExternalAcquisitions([entry],[]).entries");
assert.equal(run("mergeImportedExternalAcquisitions([entry],[]).added"),0);
assert.equal(run("mergeImportedExternalAcquisitions([{...entry,id:'another-acquisition'}],[]).added"),1);
assert.equal(run("mergeImportedExternalAcquisitions([{...entry,itemName:'火控演化禮盒'}],[]).added"),0);
console.log("Legacy ownership import deduplication and elite whitelist passed");
