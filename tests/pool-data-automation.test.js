const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {planUpdate, nextVersion, stageUpdate} = require("../tools/stage-pool-data-update");
const {updateProfiles} = require("../tools/role-profiles");
const {parseLatestRoles, downloadAndOptimize} = require("../tools/update-cn-role-assets");
const {previewSources} = require("../tools/tw-pool-previews");
const {reviewSteamFeed} = require("../tools/check-pool-updates");
const catalog = require("../src/pool-catalog");

const root = path.resolve(__dirname, "..");
const base = {calendar: require("./fixtures/pool-catalog-regression.json"),
  artwork: require("../characterArtMap.json"), signatures: require("../signatureMap.json")};
const now = Date.parse("2026-12-10T00:30:00+08:00");
const announcement = "https://steamcommunity.com/games/3308670/announcements/detail/692028372031635522";
const rolePage = "https://gf2.sunborngame.com/main/roleInfo";
const asset = "https://gf2-cn.cdn.sunborngame.com/website/official_zf/pc/image2/sample.png";
const window = {doll: "阿斯緹亞", weapon: "懺悔羅盤", displayedStart: "2026/12/10 11:00", displayedEnd: "2026/12/30 18:59"};
const future = {doll: "伊格蕾塔", weapon: "銀翼匹絲緹", displayedStart: "2026/12/31 09:00", displayedEnd: "2027/1/20 18:59"};
const report = (pending, candidates = [], server = "hao-asia") => ({sources: [
  {server, url: "https://steamcommunity.com/games/3308670/rss/?l=tchinese", candidates: [{sourceUrl: announcement, pending}]},
  {server: "cn", url: rolePage, candidates}
]});

const updated = planUpdate(report([window, future, future]), base, now);
const newPair = {...future, doll:"巡檢測試人形", weapon:"巡檢測試專武"};
assert.equal(planUpdate(report([newPair]), base, now).signatures[newPair.doll], newPair.weapon);
assert.ok(!Object.hasOwn(base.signatures, newPair.doll));
assert.deepEqual(updated.rows.map(({action}) => action), ["更新", "新增"]);
assert.equal(updated.calendar.entries.length, base.calendar.entries.length + 1);
assert.equal(updated.rows[0].startsAt, "2026-12-10T11:00:00+08:00");
assert.equal(updated.rows[0].endsAt, "2026-12-30T19:00:00+08:00");
assert.equal(updated.rows[1].end, "2027-01-20");
assert.deepEqual(updated.calendar.selections, base.calendar.selections);
assert.deepEqual(updated.calendar.forecastData, base.calendar.forecastData);
assert.equal(planUpdate(report([window, future]), {...base, calendar: updated.calendar}, now).rows.length, 0);
assert.equal(planUpdate(report([window], [], "dw-us"), base, now).rows.length, 0);
assert.equal(planUpdate(report([future]), base, Date.parse("2027-01-21")).rows.length, 0);
assert.equal(planUpdate(report([window]), base, Date.parse("2027-01-01")).rows[0].action, "更新");
assert.equal(planUpdate(report([{...future, displayedEnd: "2027/2/30 18:59"}]), base, now).manual.length, 1);
assert.equal(planUpdate(report([{...future, weapon: "錯誤專武"}]), base, now).rows.length, 0);
const conflict = planUpdate(report([window, {...window, displayedStart: "2026/12/10 10:00"}]), base, now);
assert.equal(conflict.rows.length, 0);
assert.equal(conflict.manual.length, 2);
assert.throws(() => planUpdate({sources: [{error: "HTTP 503"}]}, base, now), /停止/);
assert.equal(nextVersion("2026.12.10.4", now), "2026.12.10.5");
assert.equal(nextVersion("2026.12.09.4", now), "2026.12.10.1");
assert.equal(nextVersion("2026.12.11.1", now), "2026.12.11.2");

const officialId = "987654321";
const art = {id: officialId, name: "測試角色", displayUrl: asset, illustrationUrl: asset, sourceUrl: rolePage};
const artwork = structuredClone(base.artwork);
artwork.catalogPreviews[art.name] = artwork.catalogPreviews["莉絲貝特"];
const reportWithArt = report([window, future], [art]);
assert.equal(planUpdate(reportWithArt, {...base, artwork}, now).roles[0].files.length, 2);
assert.equal(planUpdate(report([window], [{...art, displayUrl: "https://example.com/a.png"}]), {...base, artwork}, now).roles.length, 0);
assert.equal(planUpdate(report([window], [{...art, id: "1089"}]), {...base, artwork}, now).roles.length, 0);
assert.equal(planUpdate(reportWithArt, base, now).manual.length, 1);
const existing = {id: "1089", name: "卡蘿", displayUrl: asset, illustrationUrl: asset, sourceUrl: rolePage};
assert.equal(planUpdate(report([], [existing]), base, now).roles.length, 0);

// A role may already have both large images and still be missing its selector icon.
const cdn = asset.slice(0, asset.lastIndexOf("/") + 1);
const bundle = '{1:function(e){e.exports="' + cdn + 'head-Test_123.png"},2:function(e){e.exports="' + asset
  + '"},mainList:[{id:987654321,name:"測試角色",headImg:__webpack_require__(1),roleImg:__webpack_require__(2),ilusUrl:__webpack_require__(2)}]}';
const [discovered] = parseLatestRoles(bundle);
assert.equal(discovered.headUrl, cdn + "head-Test_123.png");
const oldArt = structuredClone(artwork);
const previous = {officialId:Number(officialId), display:"../assets/roles/displays/cn-987654321.webp",
  illustration:"../assets/roles/illustrations/cn-987654321.webp"};
oldArt.roles[art.name] = previous;
oldArt.presentation[previous.display] = {size:[900,803]};
oldArt.presentation[previous.illustration] = {size:[970,955]};
const inspected = {...discovered, sourceUrl:rolePage, displaySize:[1298,1158], illustrationSize:[820,807]};
const changes = () => planUpdate(report([], [inspected]), {...base, artwork:oldArt}, now).roles;
assert.deepEqual(changes()[0].files.map(file => file.field), ["head","display"]);
previous.head = "../assets/roles/heads/987654321.png";
oldArt.presentation[previous.display].size = inspected.displaySize;
assert.deepEqual(changes(), []);
async function testPreviews() {
  const time = Date.parse("2026-12-24T12:00:00+08:00");
  const broadcast = "艾莫號廣播 | 第二十一期\n本期節目替指揮官帶來新人形「希麗雅」相關資訊與全新主題活動「金翅雀與橄欖枝」的相關消息～";
  const story = {__typename:"Story", creation_time:time / 1000, message:{text:broadcast},
    url:"https://www.facebook.com/EXILIUMTW/posts/pfbidTest"};
  const others = [{...story, url:"https://www.facebook.com/other/posts/test", message:{text:"新人形「針」"}},
    {...story,url:story.url+"2",creation_time:time/1000 - 30 * 86400, message:{text:"新人形「代理人」"}}];
  const html = '<script type="application/json">' + JSON.stringify([story,...others]) + '</script>';
  const [fb, yt, pasted] = previewSources(async () => html, broadcast, time);
  const candidates = await fb.check();
  assert.deepEqual(candidates.map(item => item.doll), ["希麗雅"]);
  assert.equal(candidates[0].start, undefined);
  const channel = yt.url.split("=").at(-1);
  const feed = '<entry><yt:channelId>' + channel + '</yt:channelId><yt:videoId>PLHGZOR5Fls</yt:videoId>'
    + '<title>《少女前線2：追放》人形PV | 希麗雅</title><published>2026-12-23T10:00:00Z</published></entry>';
  const videos = await previewSources(async () => feed, "", time)[1].check();
  assert.equal(videos[0].doll, "希麗雅");
  const sources = [{...fb,candidates}, {...yt,candidates:videos}, {...pasted,candidates:await pasted.check()}];
  const planned = planUpdate({sources}, base, time);
  assert.equal(planned.previews.length, 1);
  assert.equal(planned.rows.length, 0);
  const model = catalog.buildCatalog(planned.calendar);
  const next = catalog.forecastLineups(model, "intl", time, 1)[0];
  assert.equal(next.entries[0].doll, "希麗雅");
  assert.equal(next.entries[0].reason, "已預告 · 日期預估");
  assert.equal(catalog.planSchedule(model,time).get("希麗雅")[0].predicted, true);
  const current = {...base,calendar:planned.calendar};
  assert.deepEqual(planUpdate({sources}, current, time).previews, []);
  const dated = previewSources(null, "新人形「希麗雅」將於12月31日正式登場", time)[2];
  const update = planUpdate({sources:[{...dated,candidates:await dated.check()}, {url:fb.url,error:"HTTP 503"}]}, current, time);
  assert.equal(update.manual.length, 1);
  assert.equal(update.calendar.forecastData.announcements["希麗雅"].start, "2026-12-31");
  assert.ok(!update.calendar.forecastData.previews["希麗雅"]);
  assert.throws(() => previewSources(null,"版本活動日曆 | 金翅雀與橄欖枝",time), /tw_preview/);

  const rss = '<item><title>版本更新</title><link>' + announcement + '</link><pubDate>2026-12-09</pubDate>'
    + '<description>◆自選採購限時開啟<br>▸活動時間：2026/12/31 09:00 ～ 2027/1/20 18:59<br>'
    + '限定精英人形「春田」、「羅蕾萊」以及限定精英武器「潮湧夜曲」、「信仰棘光」將可作為自選機率UP對象。</description></item>';
  const withChoice = report([]);
  withChoice.sources[0].candidates = reviewSteamFeed(rss,{server:"hao-asia",appId:"3308670"},[],time);
  const active = planUpdate(withChoice,base,time);
  assert.equal(active.selections[0].endsAt,"2027-01-20T19:00:00+08:00");
  assert.deepEqual(planUpdate(withChoice,{...base,calendar:active.calendar},time).selections,[]);
}

function wikiFixture(affiliation = "Statesec", job = "Sentinel", duplicate = false) {
  return async url => {
    if (url.endsWith("Category:GFL2_Dolls")) return '<div id="mw-pages"><li><a href="/wiki/Test">' +
      (duplicate ? '<li><a href="/wiki/Other">' : "");
    if (url.endsWith("Crew_Deck")) return '<a href="/wiki/File:GFL2_Team_SSAOU.png">';
    return '<table class="floatright profiletable">' +
      Object.entries({"Full name":"Test", "Released on":"CN&#160;(測試角色)", Affiliation:affiliation, Role:job})
        .map(([key, value]) => `<tr><th>${key}</th><td>${value}</td></tr>`).join("") + "</table>";
  };
}
const identity = value => value;
async function testProfiles() {
  const fresh = structuredClone(oldArt);
  const added = await updateProfiles(root, fresh, base.calendar, [], wikiFixture(), identity);
  assert.deepEqual(added.map(p => [p.name,p.team,p.profession]), [[art.name,"國安局","火力"]]);
  assert.equal(fresh.profiles.teams[fresh.profiles.roles[officialId].team].logo,
    "../assets/roles/squads/GFL2_Team_SSAOU.png");
  assert.match(fresh.profiles.professions[fresh.profiles.roles[officialId].profession].icon, /Sentinel\.png$/);
  for (const read of [wikiFixture("Unknown"), wikiFixture("Statesec","Unknown"),
      wikiFixture("Statesec","Sentinel",true), async () => {throw new Error("offline");}]) {
    const copy = structuredClone(oldArt);
    const manual = [];
    assert.deepEqual(await updateProfiles(root, copy, base.calendar, manual, read, identity), []);
    assert.ok(manual.some(row => row.item === art.name));
    assert.deepEqual(copy, oldArt);
  }
  const copy = structuredClone(oldArt);
  const conflict = {name:art.name, profession:"support"};
  copy.profiles.roles[officialId] = {...conflict};
  const manual = [];
  await updateProfiles(root, copy, base.calendar, manual, wikiFixture(), identity);
  assert.deepEqual(copy.profiles.roles[officialId], conflict);
  assert.match(manual.find(row => row.item === art.name).reason, /衝突/);
}

async function testStaging() {
  await testProfiles();
  await testPreviews();
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "gf2gt-data-test-"));
  const topFiles = ["poolCatalog.json", "characterArtMap.json", "weaponArtMap.json", "data-update-manifest.json"];
  try {
    for (const file of [...topFiles, "signatureMap.json", "poolHistory.json", "poolMap.generated.json",
      "itemMap.json", "outfitPoolMap.json"]) {
      fs.copyFileSync(path.join(root, file), path.join(temporary, file));
    }
    // Keep both the script root and the relative artwork paths in the test checkout.
    fs.mkdirSync(path.join(temporary, "src"));
    for (const entry of fs.readdirSync(path.join(root, "src"))) {
      fs.symlinkSync(path.join(root, "src", entry), path.join(temporary, "src", entry));
    }
    fs.mkdirSync(path.join(temporary, "tools"));
    for (const tool of ["prepare-data-update.js", "generateArtInsets.py"]) {
      fs.copyFileSync(path.join(root, "tools", tool), path.join(temporary, "tools", tool));
    }
    for (const dir of ["assets", "assets/roles", "assets/roles/displays", "assets/roles/illustrations"]) {
      fs.mkdirSync(path.join(temporary, dir), {recursive: true});
    }
    for (const dir of ["assets", "assets/roles", "assets/roles/displays", "assets/roles/illustrations"]) {
      for (const entry of fs.readdirSync(path.join(root, dir), {withFileTypes: true})) {
        const relative = path.join(dir, entry.name);
        const target = path.join(temporary, relative);
        if (!fs.existsSync(target)) fs.symlinkSync(path.join(root, relative), target, entry.isDirectory() ? "dir" : "file");
      }
    }
    fs.writeFileSync(path.join(temporary, "characterArtMap.json"), JSON.stringify(artwork));
    // Verify against a fixed calendar; live data can contain later dates.
    fs.copyFileSync(path.join(root, "tests/fixtures/pool-catalog-regression.json"), path.join(temporary, "poolCatalog.json"));
    // Make the snapshot consistent with its artwork override before staging.
    const manifestPath = path.join(temporary, "data-update-manifest.json");
    const previous = JSON.parse(fs.readFileSync(manifestPath));
    const sha = file => createHash("sha256").update(fs.readFileSync(path.join(temporary, file))).digest("hex");
    previous.calendar.sha256 = sha("poolCatalog.json");
    previous.files.find(entry => entry.path === "characterArtMap.json").sha256 = sha("characterArtMap.json");
    fs.writeFileSync(manifestPath, JSON.stringify(previous));

    const originalFetch = global.fetch;
    const mockDownload = async (url, target) => {
      try {
        global.fetch = async (request, options) => {
          assert.equal(request, asset);
          assert.equal(options.redirect, "error");
          return new Response(fs.readFileSync(path.join(root, "assets/roles/displays/official-1082.png")));
        };
        await downloadAndOptimize(url, target);
      } finally {
        global.fetch = originalFetch;
      }
    };
    const result = await stageUpdate(temporary, reportWithArt, now, mockDownload, wikiFixture("New faction"), identity);
    assert.ok(result.manual.some(row => row.item === art.name && row.reason.includes("陣營")));
    const staged = JSON.parse(fs.readFileSync(manifestPath));
    assert.equal(result.version, nextVersion(previous.version, now));
    assert.equal(staged.calendar.sha256, sha(staged.calendar.path));
    for (const file of result.files.filter(file => file.endsWith(".webp"))) {
      assert.equal(staged.files.find(entry => entry.path === file).sha256, sha(file));
    }
    const stagedArt = JSON.parse(fs.readFileSync(path.join(temporary, "characterArtMap.json")));
    for (const field of ["display","illustration"]) {
      const path = stagedArt.roles[art.name][field];
      assert.deepEqual(stagedArt.presentation[path].size, [1071,1158], "官網圖片應保留原始解析度");
    }
    for (const {display, illustration} of Object.values(base.artwork.roles)) {
      for (const asset of [display, illustration]) {
        const previousCrop = base.artwork.presentation[asset]?.portrait;
        if (previousCrop) assert.deepEqual(stagedArt.presentation[asset].portrait, previousCrop);
      }
    }
    // The official feed no longer includes this doll. Retry using the saved official ID.
    const retry = await stageUpdate(temporary, report([], []), now, assert.fail, wikiFixture(), identity);
    assert.deepEqual(retry.files, ["characterArtMap.json","data-update-manifest.json"]);
    assert.equal(retry.profiles[0].name, art.name);
    const filled = JSON.parse(fs.readFileSync(path.join(temporary, "characterArtMap.json")));
    assert.equal(filled.profiles.roles[officialId].team, "statesec");
    assert.equal(filled.profiles.roles[officialId].profession, "sentinel");
    assert.equal(JSON.parse(fs.readFileSync(manifestPath)).files.find(f=>f.path==="characterArtMap.json").sha256,
      sha("characterArtMap.json"));
    const again = await stageUpdate(temporary, reportWithArt, now, mockDownload, assert.fail);
    assert.deepEqual(again.files, []);
    assert.equal(JSON.parse(fs.readFileSync(manifestPath)).version, retry.version);
  } finally {
    fs.rmSync(temporary, {recursive: true, force: true});
  }
}

testStaging().then(() => console.log("Daily data automation: source validation, staged artwork, hashes and repeat runs passed"), error => {
  console.error(error);
  process.exitCode = 1;
});
