const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const map = JSON.parse(fs.readFileSync("characterArtMap.json", "utf8"));
const itemMap = JSON.parse(fs.readFileSync("itemMap.json", "utf8"));
const signatureMap = JSON.parse(fs.readFileSync("signatureMap.json", "utf8"));
const rolesWithHeads = Object.entries(map.roles).filter(([, role]) => role.head);
const {validateCatalogData} = require("../src/catalog-data-format");
validateCatalogData("characterArtMap.json", map);
for (const [name,role] of Object.entries(map.roles)) {
  if (role.closeup) {
    assert.equal(role.closeup, `../assets/roles/closeups/${role.officialId}.webp`);
    assert.ok(fs.existsSync(path.join("src",role.closeup)), `${name} 缺少近景圖`);
  }
  if (!map.presentation[role.illustration]?.portrait) continue;
  assert.ok(map.presentation[role.display]?.portrait, `${name} 缺少對應的 display 特寫設定`);
}
const illustration = map.roles["阿斯緹亞"].illustration;
const layout = map.presentation[illustration];
assert.ok(layout.portrait.height >= 640, "阿斯緹亞戰報裁切後應保有足夠像素");
assert.ok(map.presentation[map.roles["阿斯緹亞"].display].size[1] >= 1158);
assert.ok(map.roles["索米"].closeup);
assert.throws(() => validateCatalogData("characterArtMap.json", {
  roles:{"索米":{...map.roles["索米"],closeup:"https://example.com/art.webp"}}
}), /格式錯誤/);
for (const badCrop of [{height:0}, {top:layout.size[1]}, {centerX:-1}, {height:"100%"}]) {
  const invalid = {...layout, portrait:{...layout.portrait,...badCrop}};
  assert.throws(() => validateCatalogData("characterArtMap.json", {
    roles:{}, presentation:{[illustration]:invalid}
  }), /格式錯誤/);
}

assert.ok(rolesWithHeads.length >= 70, "保留既有 70 位角色的官方獨立頭像");
for (const [name, role] of rolesWithHeads) {
  const localPath = path.join("src", role.head);
  assert.ok(fs.existsSync(localPath), `${name} 的頭像檔案不存在：${localPath}`);
  assert.ok(fs.statSync(localPath).size > 1000, `${name} 的頭像檔案可能下載不完整`);
}

for (const name of ["克羅麗科", "洛塔", "克萊妲", "阿斯緹亞", "伊格蕾塔"]) {
  const role = map.roles[name];
  assert.match(role?.head || "", /\/heads\/\d+\.png$/, `${name} 應使用以官方角色 ID 命名的新版頭像`);
}

for (const name of ["希麗雅", "代理人", "寇爾芙·鏡刻", "針", "破壞者", "卡蘿", "莉絲貝特"]) {
  const role = map.roles[name];
  assert.ok(role?.head && role?.display && role?.illustration, `${name} 必須包含頭像、展示圖與立繪`);
}

for (const [id, name, weapon] of [
  ["1082", "希麗雅", "斯諾特拉"],
  ["1083", "代理人", "惡兆之鑰"],
  ["1084", "寇爾芙·鏡刻", "畢宿五"]
]) {
  assert.equal(itemMap[id]?.name, name, `${name} 必須存在於新版 itemMap`);
  assert.equal(signatureMap[name], weapon, `${name} 必須正確配對專武 ${weapon}`);
}

assert.equal(itemMap["4079"]?.name, "克萊妲心智存檔", "新版語言表必須修正克萊妲心智存檔名稱");
assert.equal(itemMap["178603"]?.name, "木馬協議", "11/19 新增活動道具必須存在");

const weaponMap = JSON.parse(fs.readFileSync("weaponArtMap.json", "utf8"));
assert.equal(map.roles.莉絲貝特.head, "../assets/roles/heads/1090.png");
assert.equal(signatureMap.莉絲貝特, "告死鳥");
assert.match(weaponMap.weapons.告死鳥, /^\.\.\/assets\/weapons\/Weapon_Lisbeth_5\.webp$/);
assert.ok(map.presentation[map.roles.莉絲貝特.display].size[1] >= 1158);
assert.ok(map.presentation[map.roles.莉絲貝特.illustration].size[1] >= 955);
const presentation = {...map.presentation, ...weaponMap.presentation};
const clearCorners = Object.keys(map.presentation).filter(key => map.presentation[key].drawerClearCorners);
const illustrations = new Set(Object.values(map.roles).map(role=>role.illustration).filter(Boolean));
assert.ok(Array.isArray(clearCorners) && clearCorners.length > 0 && clearCorners.length < illustrations.size);
assert.ok(clearCorners.every(path=>illustrations.has(path)));
assert.ok(clearCorners.includes(map.roles["海倫"].illustration),"海倫的立繪可使用整合主視覺");
const artworkPaths = new Set([
  ...Object.values(map.roles).flatMap(role => [role.display, role.illustration]),
  ...Object.values(weaponMap.weapons)
].filter(Boolean));
assert.equal(Object.keys(presentation).length, artworkPaths.size, "每張既有角色／武器美術應有對應顯示範圍");
for (const artworkPath of artworkPaths) {
  const {inset, size} = presentation[artworkPath];
  assert.match(inset, /^inset\((?:\d+(?:\.\d+)?% ){3}\d+(?:\.\d+)?%\)$/);
  const [top, right, bottom, left] = inset.match(/\d+(?:\.\d+)?/g).map(Number);
  assert.ok(top + bottom < 100 && right + left < 100, `${artworkPath} 必須保留有效圖片範圍`);
  assert.ok(fs.existsSync(path.join("src", artworkPath)));
  assert.ok(size.length === 2 && size.every(value=>Number.isInteger(value)&&value>0));
}

const renderer = fs.readFileSync("src/renderer.js", "utf8");
const css = fs.readFileSync("src/style.css", "utf8");
const html = fs.readFileSync("src/index.html", "utf8");
assert.match(renderer, /<span class="visual-art-crop" style="[^"]*"><img class="visual-art-source"/,
  "角色美術應直接呈現原始圖檔並保留既有裁切");
assert.match(css, /\.visual-art-frame \.visual-art-crop > img\.visual-art-source \{[^}]*object-fit: contain;[^}]*image-rendering: auto;/,
  "原圖應由原生圖片渲染保持比例及自然取樣");
assert.doesNotMatch(renderer + css + html, /visual-art-sample|art-sampled|art-sampler\.js|gf2ArtSampler/,
  "角色圖片不得再經由 Canvas 取樣與銳化流程");

console.log("character art asset tests passed");

const profiles = map.profiles;
assert.ok(Object.keys(profiles.roles).length >= 70, "保留既有角色檔案");
assert.equal(Object.keys(profiles.professions).length, 4);
for (const [id, profile] of Object.entries(profiles.roles)) {
  const {name} = profile;
  assert.equal(String(map.roles[name]?.officialId), id, `${name} 的角色檔案應對應正確 ID`);
  assert.ok(profiles.professions[profile.profession], `${name} 缺少職業`);
  assert.ok(profiles.teams[profile.team], `${name} 缺少小隊`);
  assert.match(profile.source, /^https:\/\/iopwiki\.com\/wiki\/.+/);
  assert.ok(profile.sourceName && profile.sourceAffiliation);
}
for (const profession of Object.values(profiles.professions)) {
  assert.ok(fs.existsSync(path.join("src", profession.icon)));
}
for (const team of Object.values(profiles.teams)) {
  assert.ok(fs.existsSync(path.join("src", team.logo)));
  assert.match(team.inset, /^inset\((?:\d+(?:\.\d+)?% ){3}\d+(?:\.\d+)?%\)$/);
}
for (const [name, profession, team] of [
  ["海倫", "bulwark", "elmo-combined"], ["可露凱", "sentinel", "404-a"],
  ["索米", "support", "community"], ["克萊妲", "vanguard", "defy"],
  ["OTs-14", "sentinel", "elmo-third"], ["春田", "support", "zucchero"],
  ["萊婭", "sentinel", "404-hq"], ["萊娜", "support", "404-hq"],
  ["羅蕾萊", "support", "statesec"], ["幼熙", "support", "elmo-sparkle"],
  ["代理人", "sentinel", "elmo-sangvis"], ["破壞者", "sentinel", "elmo-sangvis"],
  ["卡蘿", "sentinel", "elmo-combined"], ["莉絲貝特", "sentinel", "statesec"]
]) {
  const profile = profiles.roles[map.roles[name].officialId];
  assert.equal(profile.profession, profession);
  assert.equal(profile.team, team);
}
console.log(`${Object.keys(profiles.roles).length} character profiles, professions and squad assets passed`);
