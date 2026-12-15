const fs = require("fs");
const path = require("path");
const {saveRoleArtwork, maxBytes} = require("./role-artwork");

const projectRoot = path.resolve(__dirname, "..");
const officialPage = "https://gf2.sunborngame.com/main/roleInfo?id=1089";
const roleRoot = path.join(projectRoot, "assets", "roles");
const manifestFile = path.join(projectRoot, "characterArtMap.json");

const traditionalNameMap = {
  "莉丝贝特": "莉絲貝特",
  "卡萝": "卡蘿",
  "伊格蕾塔": "伊格蕾塔",
  "阿斯缇亚": "阿斯緹亞",
  "克莱妲": "克萊妲",
  "芙铃": "芙鈴",
  "维尔德": "維爾德"
};

function extractArray(source, marker) {
  const markerIndex = source.indexOf(marker);
  if (markerIndex < 0) throw new Error(`Unable to locate ${marker}`);
  const start = source.indexOf("[", markerIndex);
  let depth = 0;
  let quoted = false;
  let escaped = false;

  for (let index = start; index < source.length; index++) {
    const character = source[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') quoted = false;
      continue;
    }
    if (character === '"') quoted = true;
    else if (character === "[") depth++;
    else if (character === "]" && --depth === 0) return source.slice(start, index + 1);
  }

  throw new Error(`Unclosed array after ${marker}`);
}

function splitObjects(arrayText) {
  const objects = [];
  let depth = 0;
  let start = -1;
  let quoted = false;
  let escaped = false;

  for (let index = 1; index < arrayText.length - 1; index++) {
    const character = arrayText[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') quoted = false;
      continue;
    }
    if (character === '"') quoted = true;
    else if (character === "{" && depth++ === 0) start = index;
    else if (character === "}" && --depth === 0) objects.push(arrayText.slice(start, index + 1));
  }

  return objects;
}

function parseLatestRoles(bundle) {
  const assetModules = new Map(
    [...bundle.matchAll(/(?:^|[,{}])(\d+):function\(e\)\{e\.exports="(https:[^"]+)"\}/g)]
      .map(match => [match[1], match[2]])
  );
  const list = extractArray(bundle, "mainList:[{id:");

  return splitObjects(list).map(objectText => {
    const id = objectText.match(/^\{id:(\d+)/)?.[1];
    const simplifiedName = objectText.match(/name:"([^"]+)"/)?.[1];
    const headModule = objectText.match(/headImg:__webpack_require__\((\d+)\)/)?.[1];
    const displayModule = objectText.match(/roleImg:__webpack_require__\((\d+)\)/)?.[1];
    const illustrationModule = objectText.match(/ilusUrl:__webpack_require__\((\d+)\)/)?.[1];
    return {
      id,
      name: traditionalNameMap[simplifiedName] || simplifiedName,
      headUrl: assetModules.get(headModule),
      displayUrl: assetModules.get(displayModule),
      illustrationUrl: assetModules.get(illustrationModule)
    };
  }).filter(role => role.id && role.name && (role.headUrl || role.displayUrl || role.illustrationUrl));
}

function officialArtworkUrl(value) {
  return typeof value === "string"
    && /^https:\/\/gf2-cn\.cdn\.sunborngame\.com\/website\/official_zf\/pc\/image2\/[\w-]+\.png$/.test(value);
}

function pngSize(bytes) {
  if (bytes.length < 24 || bytes.subarray(0,8).toString("hex") !== "89504e470d0a1a0a"
      || bytes.toString("ascii",12,16) !== "IHDR") throw new Error("官網圖片格式有誤");
  const size = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  if (size.some(value => value < 1 || value > 8192)) throw new Error("官網圖片尺寸有誤");
  return size;
}

// Read only the PNG header even if the CDN ignores Range.
async function inspectSize(url) {
  if (!officialArtworkUrl(url)) throw new Error("無法驗證官網圖片來源");
  const response = await fetch(url, {headers: {Range: "bytes=0-23"}, redirect: "error", signal: AbortSignal.timeout(15000)});
  if (!response.ok || !response.body) throw new Error("無法讀取官網圖片尺寸");
  const header = Buffer.alloc(24);
  let offset = 0;
  for await (const chunk of response.body) {
    offset += Buffer.from(chunk).copy(header, offset);
    if (offset === header.length) break;
  }
  return pngSize(header.subarray(0,offset));
}

async function downloadAndOptimize(url, destination, expectedSize) {
  if (!officialArtworkUrl(url)) throw new Error("無法驗證官網圖片來源");
  const response = await fetch(url, {redirect: "error", signal: AbortSignal.timeout(30_000)});
  if (!response.ok || !response.body) throw new Error(`${response.status} ${url}`);

  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > maxBytes) throw new Error(`圖片超過 20 MB ${url}`);
    chunks.push(chunk);
  }
  const input = Buffer.concat(chunks, length);
  const [width, height] = pngSize(input);
  if (expectedSize && (width !== expectedSize[0] || height !== expectedSize[1])) {
    throw new Error("官網圖片尺寸已變更，請重新巡檢");
  }
  if (url.includes("/head-") && (width !== height || width < 64 || width > 512)) {
    throw new Error(`官網素材格式無法辨識 ${url}`);
  }

  saveRoleArtwork(input, destination);
}

async function main() {
  const pageResponse = await fetch(officialPage);
  if (!pageResponse.ok) throw new Error(`${pageResponse.status} ${officialPage}`);
  const page = await pageResponse.text();
  const bundleUrl = page.match(/<script defer="defer" src="([^"]+bundle[^"]+\.js)"/)?.[1];
  if (!bundleUrl) throw new Error("Official bundle URL not found");

  const bundleResponse = await fetch(bundleUrl);
  if (!bundleResponse.ok) throw new Error(`${bundleResponse.status} ${bundleUrl}`);
  const roles = parseLatestRoles(await bundleResponse.text());
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  fs.mkdirSync(path.join(roleRoot, "heads"), { recursive: true });
  fs.mkdirSync(path.join(roleRoot, "illustrations"), { recursive: true });
  fs.mkdirSync(path.join(roleRoot, "displays"), { recursive: true });

  for (const role of roles) {
    const known = Object.entries(manifest.roles).find(([, entry]) => String(entry.officialId) === role.id);
    const name = known?.[0] || role.name;
    const entry = {...manifest.roles[name], officialId: Number(role.id)};
    for (const field of ["head", "illustration", "display"]) {
      if (!role[field + "Url"]) continue;
      // Localized releases may already have a larger source for this doll.
      const current = entry[field];
      if (current && fs.existsSync(path.join(projectRoot, "src", current))) continue;
      const relative = field === "head" ? "../assets/roles/heads/" + role.id + ".png" : `../assets/roles/${field}s/cn-${role.id}.webp`;
      await downloadAndOptimize(role[field + "Url"], path.join(projectRoot, "src", relative));
      entry[field] = relative;
    }
    manifest.roles[name] = entry;
  }

  manifest.sources = [...new Set([...(manifest.sources || [manifest.source].filter(Boolean)), officialPage])];
  manifest.generatedAt = new Date().toISOString();
  fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(`Updated ${roles.length} latest official roles.`);
}

module.exports = {parseLatestRoles, officialArtworkUrl, downloadAndOptimize, inspectSize};

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
