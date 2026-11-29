const fs = require("node:fs");
const path = require("node:path");
const protobuf = require("protobufjs/minimal");
const { mergePools, serverKey } = require("../src/pool-resolver");

const FORMAT_FIELDS = {
  old: {characterUp:29, weaponUp:28, allItems:[21,22]},
  new: {characterUp:27, weaponUp:29, allItems:[22,23]}
};
const REGION_DIR = {"dw-cn":"", "dw-us":"us", "hao-asia":"tw", "hao-intl":"intl", "hao-jp":"jp", "hao-kr":"kr"};

function decodeFields(buffer) {
  const reader = protobuf.Reader.create(buffer);
  const result = {};
  while (reader.pos < reader.len) {
    const tag = reader.uint32();
    const field = tag >>> 3;
    const wireType = tag & 7;
    let value;
    if (wireType === 0) {
      const raw = reader.uint64().toString();
      const number = Number(raw);
      value = Number.isSafeInteger(number) ? number : raw;
    }
    else if (wireType === 2) value = Buffer.from(reader.bytes());
    else {
      reader.skipType(wireType);
      continue;
    }
    (result[field] ||= []).push(value);
  }
  return result;
}

function decodeRowBody(body) {
  const reader = protobuf.Reader.create(body);
  const rows = [];
  while (reader.pos < reader.len) {
    const tag = reader.uint32();
    if (!(tag >>> 3)) throw new Error("無效的 Protobuf 標籤");
    if ((tag >>> 3) === 1 && (tag & 7) === 2) rows.push(decodeFields(reader.bytes()));
    else reader.skipType(tag & 7);
  }
  if (!rows.length || rows.some(row => row[1]?.[0] == null)) throw new Error("資料表缺少有效列");
  return rows;
}

function decodeRows(filePath, containerFormat = "auto") {
  const file = fs.readFileSync(filePath);
  const offset = file.length >= 4 ? 4 + file.readUInt32LE(0) : -1;
  if (containerFormat !== "raw" && offset >= 4 && offset < file.length) {
    try { return decodeRowBody(file.subarray(offset)); }
    catch (error) { if (containerFormat === "indexed") throw error; }
  }
  if (containerFormat === "indexed") throw new Error(`${filePath} 的索引長度異常`);
  return decodeRowBody(file);
}

function nestedVarint(buffer) {
  return Buffer.isBuffer(buffer) ? decodeFields(buffer)?.[1]?.[0] ?? null : buffer ?? null;
}

function text(value) {
  return Buffer.isBuffer(value) ? value.toString("utf8") : value == null ? "" : String(value);
}

function isoDate(unixSeconds) {
  return unixSeconds ? new Date(unixSeconds * 1000).toISOString().slice(0, 10) : null;
}

function parseRarityItems(value, itemMap) {
  const result = {};
  for (const part of text(value).split(",")) {
    const [rarity, ...ids] = part.split(":");
    if (!/^[1-5]$/.test(rarity) || !ids.length || ids.some(id => !/^\d+$/.test(id))) continue;
    (result[rarity] ||= []).push(...ids.map(id => ({id,name:itemMap.get(id)?.name || null})));
  }
  return result;
}

function detectGachaFormat(rows, itemMap, requested = "auto") {
  if (requested !== "auto") {
    if (!FORMAT_FIELDS[requested]) throw new Error("格式必須為 auto、old 或 new");
    return requested;
  }
  const scores = Object.entries(FORMAT_FIELDS).map(([format, fields]) => {
    let score = 0;
    for (const row of rows) {
      const type = Number(row[4]?.[0]);
      if (![3,4].includes(type)) continue;
      const field = type === 3 ? fields.characterUp : fields.weaponUp;
      const expected = type === 3 ? "Character" : "Weapon";
      const featured = parseRarityItems(row[field]?.[0], itemMap)[5] || [];
      for (const item of featured) {
        const kind = itemMap.get(item.id)?.kind;
        if (kind === expected) score += 2;
        else if (kind === "Character" || kind === "Weapon") score -= 3;
      }
    }
    return {format,score};
  }).sort((a,b)=>b.score-a.score);
  if (scores[0].score <= 0 || scores[0].score === scores[1].score) {
    throw new Error("無法自動識別 GachaData 新舊格式，請指定 old 或 new");
  }
  return scores[0].format;
}

function stageNumber(asset) {
  return text(asset).match(/(?:Avatar|Weapon|SelectAvatar|SelectWeapon)(\d+)$/)?.[1] || null;
}

function packedVarints(buffer) {
  if (!Buffer.isBuffer(buffer)) return buffer == null ? [] : [buffer];
  const reader = protobuf.Reader.create(buffer);
  const values = [];
  while (reader.pos < reader.len) values.push(reader.uint32());
  return values;
}

function csvCell(value) {
  const source = Array.isArray(value) ? value.join("、") : value ?? "";
  return `"${String(source).replaceAll('"', '""')}"`;
}

function generate(dataDir, server = "", languageTable = "LangPackageTableZhtcData.bytes", requestedFormat = "auto", containerFormat = "auto") {
  const region = server ? serverKey(server) : null;
  if (server && !region) throw new Error("請使用 dw-cn、dw-us、hao-asia、hao-intl、hao-jp 或 hao-kr");
  const regionalDir = region ? path.join(dataDir,REGION_DIR[region]) : dataDir;
  if (region && REGION_DIR[region] && !fs.existsSync(path.join(regionalDir,"GachaData.bytes")) &&
      Object.values(REGION_DIR).filter(Boolean).some(dir=>fs.existsSync(path.join(dataDir,dir,"GachaData.bytes")))) {
    throw new Error(`資料表根目錄缺少 ${region} 的 ${REGION_DIR[region]} 子目錄`);
  }
  const tableDir = fs.existsSync(path.join(regionalDir,"GachaData.bytes")) ? regionalDir : dataDir;
  const dataPath = name => fs.existsSync(path.join(tableDir,name)) ? path.join(tableDir,name) : path.join(dataDir,name);
  const lang = new Map(
    decodeRows(dataPath(languageTable),containerFormat)
      .map(row => [row[1]?.[0], text(row[2]?.[0])])
  );
  const itemMap = new Map(
    decodeRows(dataPath("ItemData.bytes"),containerFormat).map(row => [
      String(row[1]?.[0]),
      {
        name: lang.get(nestedVarint(row[2]?.[0])) || text(row[5]?.[0]) || null,
        kind: text(row[20]?.[0]) || null,
        rarity: row[9]?.[0] || null,
        icon: text(row[8]?.[0]) || null
      }
    ])
  );
  const clothesFile = dataPath("GachaClothesData.bytes");
  const clothes = new Map(
    (fs.existsSync(clothesFile) ? decodeRows(clothesFile,containerFormat) : []).map(row => [
      String(row[1]?.[0]),
      {
        name: lang.get(nestedVarint(row[2]?.[0])) || null,
        featuredItemId: String(row[11]?.[0] || ""),
        characterCode: text(row[14]?.[0]) || null,
        backgroundAsset: text(row[46]?.[0]) || null
      }
    ])
  );
  const typeNames = {
    1: "常規採購",
    2: "新手採購",
    3: "定向採購",
    4: "軍備提升",
    5: "預留／未確認",
    6: "自選人形",
    7: "自選武器",
    8: "神秘箱",
    9: "新裝採購"
  };

  const rows = decodeRows(path.join(tableDir,"GachaData.bytes"),containerFormat);
  const tableFormat = detectGachaFormat(rows,itemMap,requestedFormat);
  const fields = FORMAT_FIELDS[tableFormat];
  const pools = rows.map(row => {
    const poolId = String(row[1]?.[0] ?? "");
    const poolType = Number(row[4]?.[0] ?? 0) || null;
    const categoryName = lang.get(nestedVarint(row[9]?.[0])) || typeNames[poolType] || `未知類型 ${poolType}`;
    const characterRateUp = parseRarityItems(row[fields.characterUp]?.[0], itemMap);
    const weaponRateUp = parseRarityItems(row[fields.weaponUp]?.[0], itemMap);
    const clothesInfo = clothes.get(poolId);
    const directValue = text(row[30]?.[0]);
    const directFeaturedId = (tableFormat === "new" && /^\d+$/.test(directValue) ? directValue : "") || clothesInfo?.featuredItemId || "";
    const directFeatured = directFeaturedId ? itemMap.get(directFeaturedId) : null;
    const featuredFiveStar = [
      ...(characterRateUp[5] || []),
      ...(weaponRateUp[5] || []),
      ...(directFeaturedId && ![...(characterRateUp[5] || []), ...(weaponRateUp[5] || [])].some(item => item.id === directFeaturedId)
        ? [{ id: directFeaturedId, name: directFeatured?.name || null }]
        : [])
    ];
    const featuredFourStar = [...(characterRateUp[4] || []), ...(weaponRateUp[4] || [])];
    const featuredNames = featuredFiveStar.map(item => item.name).filter(Boolean);
    const selectionCandidates = (row[36] || []).flatMap(packedVarints).map(id => ({
      id: String(id),
      name: itemMap.get(String(id))?.name || null
    }));
    const defaultSelectionId = row[37]?.[0] ? String(row[37][0]) : null;
    const phase = stageNumber(row[35]?.[0]);
    let displayName = clothesInfo?.name || categoryName;
    if (!clothesInfo && [3, 4].includes(poolType) && featuredNames.length) displayName = `${categoryName}｜${featuredNames.join("／")}`;

    return {
      poolId,
      poolType,
      ...(region ? {server:region} : {}),
      sources: ["GachaData.bytes"],
      verificationStatus: region ? "regional-table" : "table-region-unspecified",
      tableFormat,
      allItemFields: Object.fromEntries(fields.allItems.map(field => [field,(row[field] || []).map(text)])),
      categoryName: typeNames[poolType] || categoryName,
      sourceTitle: categoryName,
      displayName,
      startDate: isoDate(row[7]?.[0]),
      endDate: isoDate(row[8]?.[0]),
      startTimestamp: Number(row[7]?.[0]) || null,
      endTimestamp: Number(row[8]?.[0]) || null,
      featuredFiveStar,
      featuredFourStar,
      featuredItemId: directFeaturedId || null,
      featuredItemName: directFeatured?.name || featuredFiveStar[0]?.name || (clothesInfo?.featuredItemId ? itemMap.get(clothesInfo.featuredItemId)?.name : null) || null,
      selectionCandidates,
      defaultSelectionId,
      defaultSelectionName: defaultSelectionId ? itemMap.get(defaultSelectionId)?.name || null : null,
      phase: phase ? Number(phase) : null,
      bannerAsset: text(row[35]?.[0]) || null,
      detailAsset: text(row[10]?.[0]) || null,
      characterShowAsset: text(row[32]?.[0]) || null,
      clothes: clothesInfo || null
    };
  }).sort((a, b) => (a.startDate || "0000").localeCompare(b.startDate || "0000") || Number(a.poolId) - Number(b.poolId));

  return {
    schemaVersion: 1,
    tableFormat,
    ...(region ? {sourceServer:region}:{}),
    generatedAt: new Date().toISOString(),
    source: `GachaData.bytes + GachaClothesData.bytes + ItemData.bytes + ${languageTable}`,
    poolTypeNames: typeNames,
    poolCount: pools.length,
    pools
  };
}

function runCli() {
const [dataDir, jsonOutput = "poolMap.generated.json", csvOutput = "poolMap.generated.csv", server = "", languageTable = "LangPackageTableZhtcData.bytes", format = "auto", containerFormat = "auto"] = process.argv.slice(2);
if (!dataDir) {
  console.error("用法：node tools/generatePoolMap.js <資料表目錄> [JSON 輸出] [CSV 輸出] [伺服器] [語系表檔名] [auto|old|new] [auto|indexed|raw]");
  process.exit(1);
}

const generated = generate(path.resolve(dataDir), server, languageTable, format, containerFormat);
const existing = fs.existsSync(jsonOutput) ? JSON.parse(fs.readFileSync(jsonOutput, "utf8")) : {pools: []};
const result = {...generated, ...mergePools(existing, generated)};
fs.writeFileSync(jsonOutput, `${JSON.stringify(result, null, 2)}\n`, "utf8");
const headers = ["pool_id", "pool_type", "卡池分類", "顯示名稱", "開始日期", "結束日期", "五星UP", "四星UP", "主視覺資源",
  "伺服器", "開始Unix時間戳", "結束Unix時間戳", "Table格式", "驗證狀態"];
const csvRows = result.pools.map(pool => [
  pool.poolId,
  pool.poolType,
  pool.categoryName,
  pool.displayName,
  pool.startDate,
  pool.endDate,
  (pool.featuredFiveStar || []).map(item => item.name || item.id),
  (pool.featuredFourStar || []).map(item => item.name || item.id),
  pool.bannerAsset,
  pool.server,
  pool.startTimestamp,
  pool.endTimestamp,
  pool.tableFormat,
  pool.verificationStatus
].map(csvCell).join(","));
fs.writeFileSync(csvOutput, `\uFEFF${headers.map(csvCell).join(",")}\n${csvRows.join("\n")}\n`, "utf8");
console.log(`卡池對照表完成：${result.poolCount} 筆 → ${jsonOutput}、${csvOutput}`);
}

if (require.main === module) runCli();
module.exports = {generate,decodeRows,detectGachaFormat,parseRarityItems,FORMAT_FIELDS,REGION_DIR};
