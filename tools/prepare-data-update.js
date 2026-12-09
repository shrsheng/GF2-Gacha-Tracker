const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {calendarFile, validateCatalogData} = require("../src/catalog-data-format");

const root = path.resolve(__dirname, "..");
const manifestFile = "data-update-manifest.json";
const tables = ["poolHistory.json", "poolMap.generated.json", "itemMap.json", "outfitPoolMap.json",
  "characterArtMap.json", "weaponArtMap.json", "signatureMap.json"];

const readJson = file => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));

function collectArtwork(value, files) {
  if (typeof value === "string" && value.startsWith("../assets/")) files.add(value.slice(3));
  if (value && typeof value === "object") for (const [key, child] of Object.entries(value)) {
    if (key.startsWith("../assets/")) files.add(key.slice(3));
    collectArtwork(child, files);
  }
}

function fileEntry(file, bytes) {
  const limit = (file === calendarFile ? 2 : 50) * 1024 * 1024;
  if (!bytes.length || bytes.length > limit) throw new Error(`更新檔案大小超出範圍 ${file}`);
  return {path: file, sha256: createHash("sha256").update(bytes).digest("hex")};
}

function dateVersion(version) {
  const match = /^(\d{4})\.(\d{2})\.(\d{2})\.([1-9]\d{0,2})$/.exec(version || "");
  if (!match) throw new Error("版本格式為 YYYY.MM.DD.N");
  const date = match.slice(1, 4).join("-");
  const parsed = new Date(date);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error("版本日期無效");
  }
  return Number(match.slice(1, 4).join("") + match[4].padStart(3, "0"));
}

function buildManifest(previous, version) {
  const entries = new Set(tables);
  for (const file of previous.files) entries.add(file.path);
  for (const table of tables) {
    const data = readJson(table);
    validateCatalogData(table, data);
    collectArtwork(data, entries);
  }
  for (const file of entries) {
    if (!tables.includes(file) && !/^assets\/(?:[\w-]+\/)*[\w.-]+\.(?:png|webp|jpe?g)$/i.test(file)) {
      throw new Error(`不支援的更新路徑 ${file}`);
    }
  }
  let size = 0;
  function checkedEntry(file) {
    const bytes = fs.readFileSync(path.join(root, file));
    size += bytes.length;
    if (size > 200 * 1024 * 1024) throw new Error("完整發行包超過一鍵更新的下載上限");
    return fileEntry(file, bytes);
  }
  validateCatalogData(calendarFile, readJson(calendarFile));
  return {
    version,
    baseUrl: previous.baseUrl,
    files: [...entries].map(checkedEntry),
    calendar: checkedEntry(calendarFile)
  };
}

try {
  const [operation, version, extra] = process.argv.slice(2);
  const previous = readJson(manifestFile);
  if (operation === "--check" && !version) {
    dateVersion(previous.version);
    const current = buildManifest(previous, previous.version);
    if (JSON.stringify(previous) !== JSON.stringify(current)) throw new Error("更新清單與資料或圖片不同步");
    console.log(`資料版本 ${current.version} 已核對，共 ${current.files.length + 1} 個檔案。`);
  } else if (operation === "--version" && !extra) {
    if (dateVersion(version) <= dateVersion(previous.version)) throw new Error("資料版本必須比現有版本新");
    const next = buildManifest(previous, version);
    fs.writeFileSync(path.join(root, manifestFile), `${JSON.stringify(next, null, 2)}\n`);
    console.log(`已建立資料版本 ${next.version}，共 ${next.files.length + 1} 個檔案。`);
  } else {
    throw new Error("用法：node tools/prepare-data-update.js --version YYYY.MM.DD.N 或 --check");
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
