const fs = require("fs");
const {saveRoleArtwork} = require("./role-artwork");
const path = require("path");
const { spawnSync } = require("child_process");

const projectRoot = path.resolve(__dirname, "..");
const pageUrl = "https://gf2.pde.tw/roleinfo/?role=55";
const roleRoot = path.join(projectRoot, "assets", "roles");
const illustrationDir = path.join(roleRoot, "illustrations");
const displayDir = path.join(roleRoot, "displays");
const wallpaperDir = path.join(roleRoot, "wallpapers");
const manifestFile = path.join(projectRoot, "characterArtMap.json");
const missingOnly = process.argv.includes("--missing-only");

const wallpaperUrls = {
  roleBackground: "https://res.17996cdn.net/gf2/kr/images/home/role-bg.png",
  illustrationBackground: "https://res.17996cdn.net/gf2/kr/images/home/ilus-bg.png",
  allRolesBackground: "https://res.17996cdn.net/gf2/kr/images/home/allroles-bg.png",
  allRolesPanel: "https://res.17996cdn.net/gf2/kr/images/home/allroles-roles-bg.png",
  roleDescriptionBackground: "https://res.17996cdn.net/gf2/tw/images/home/role-des-bg.png"
};

function parseRoles(html) {
  return html
    .split(/<div class="swiper-slide swiper-slide[^"]*">/)
    .slice(1)
    .map(body => ({
      name: body.match(/<div class="role-name">([^<]+)</)?.[1]?.trim(),
      illustrationUrl: body.match(/data-src="([^"]*\/ilus-[^"]+)"/)?.[1],
      displayUrl: body.match(/<div class="role-img[^"]*">[\s\S]*?<img class="[^"]*uk-visible@m[^"]*" src="([^"]+)"/)?.[1]
    }))
    .filter(role => role.name && role.illustrationUrl)
    .map(role => ({
      ...role,
      illustrationUrl: role.illustrationUrl.replace(/&amp;/g, "&"),
      displayUrl: role.displayUrl?.replace(/&amp;/g, "&") || null
    }));
}

async function downloadArtwork(url, destination, wallpaper = false) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  const input = Buffer.from(await response.arrayBuffer());
  if (!wallpaper) {
    saveRoleArtwork(input, destination);
    return;
  }
  const result = spawnSync("convert", ["png:-", "-resize", "1920x1920>", "-quality", "80", destination], {input});
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`ImageMagick failed for ${url}: ${result.stderr}`);
}

async function runQueue(tasks, concurrency = 4) {
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < tasks.length) {
      const index = nextIndex++;
      await tasks[index]();
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
}

async function main() {
  fs.mkdirSync(illustrationDir, { recursive: true });
  fs.mkdirSync(displayDir, { recursive: true });
  fs.mkdirSync(wallpaperDir, { recursive: true });

  const response = await fetch(pageUrl);
  if (!response.ok) throw new Error(`Unable to load ${pageUrl}: ${response.status}`);
  const roles = parseRoles(await response.text());
  const existingManifest = fs.existsSync(manifestFile)
    ? JSON.parse(fs.readFileSync(manifestFile, "utf8"))
    : { roles: {}, wallpapers: {} };
  const manifest = {...existingManifest, source:pageUrl, generatedAt:new Date().toISOString()};
  const tasks = [];
  for (const role of roles) {
    const entry = manifest.roles[role.name] || {};
    for (const field of ["illustration", "display"]) {
      const url = role[field + "Url"];
      if (!url) continue;
      const filename = Buffer.from(role.name).toString("hex") + ".webp";
      const relative = entry[field] || `../assets/roles/${field}s/tw-${filename}`;
      const destination = path.resolve(projectRoot, "src", relative);
      if (path.dirname(destination) !== path.join(roleRoot, field + "s")) throw new Error("角色圖片路徑錯誤");
      if (!missingOnly || !fs.statSync(destination, {throwIfNoEntry:false})?.size) {
        tasks.push(() => downloadArtwork(url, destination));
      }
      entry[field] = relative;
    }
    manifest.roles[role.name] = entry;
  }

  Object.entries(wallpaperUrls).forEach(([name, url]) => {
    const relative = `../assets/roles/wallpapers/${name}.webp`;
    manifest.wallpapers[name] = relative;
    const wallpaperFile = path.join(wallpaperDir, `${name}.webp`);
    if (!missingOnly || !fs.existsSync(wallpaperFile) || fs.statSync(wallpaperFile).size === 0) {
      tasks.push(async () => {
        console.log(`[wallpaper] ${name}`);
        await downloadArtwork(url, wallpaperFile, true);
      });
    }
  });

  await runQueue(tasks);
  fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(`Saved ${roles.length} roles to ${manifestFile}`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
