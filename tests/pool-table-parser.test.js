const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {Writer} = require("protobufjs/minimal");
const {generate,decodeRows,detectGachaFormat,FORMAT_FIELDS} = require("../tools/generatePoolMap");
const {mergePools} = require("../src/pool-resolver");

function encodeFields(fields) {
  const writer = Writer.create();
  for (const [key,value] of Object.entries(fields)) {
    const values = Array.isArray(value) ? value : [value];
    for (const entry of values) {
      if (typeof entry === "number") writer.uint32(Number(key)*8).uint64(entry);
      else writer.uint32(Number(key)*8+2).bytes(Buffer.isBuffer(entry)?entry:Buffer.from(entry));
    }
  }
  return Buffer.from(writer.finish());
}
function table(rows,indexed) {
  const writer = Writer.create();
  for (const row of rows) writer.uint32(10).bytes(encodeFields(row));
  const body = Buffer.from(writer.finish());
  return indexed ? Buffer.concat([Buffer.alloc(4),body]) : body;
}

const directory = fs.mkdtempSync(path.join(os.tmpdir(),"gf2-table-format-"));
try {
  const itemRows = [
    {1:1034,2:encodeFields({1:100}),5:"瑪綺朵",9:5,20:"Character"},
    {1:10343,2:encodeFields({1:101}),5:"苦澀焦糖",9:5,20:"Weapon"}
  ];
  const langRows = [{1:100,2:"瑪綺朵"},{1:101,2:"苦澀焦糖"},
    {1:102,2:"自選採購·人形"},{1:103,2:"重逢採購·軍備"}];
  const start=1735689600,end=1737503999;
  for (const [format,region,subdir,indexed] of [
    ["old","dw-us","us",false],["new","hao-asia","tw",true]
  ]) {
    const location=path.join(directory,subdir);
    fs.mkdirSync(location);
    const layout=FORMAT_FIELDS[format];
    const rows=[
      {1:100,4:3,7:start,8:end,[layout.characterUp]:"5:1034",[layout.allItems[0]]:"5:1034"},
      {1:101,4:4,7:start,8:end,[layout.weaponUp]:"5:10343",[layout.allItems[1]]:"5:10343"},
      {1:102,4:6,7:start,8:end,9:encodeFields({1:102}),35:"Img_GashaponMainTab_SelectAvatar5"},
      {1:103,4:7,7:start,8:end,9:encodeFields({1:103}),35:"Img_GashaponMainTab_SelectWeapon16"}
    ];
    fs.writeFileSync(path.join(location,"GachaData.bytes"),table(rows,indexed));
    fs.writeFileSync(path.join(location,"ItemData.bytes"),table(itemRows,indexed));
    fs.writeFileSync(path.join(location,"LangPackageTableZhtcData.bytes"),table(langRows,indexed));
    assert.equal(decodeRows(path.join(location,"GachaData.bytes")).length,4);
    const result=generate(directory,region);
    assert.equal(result.tableFormat,format);
    assert.equal(result.poolCount,4);
    assert.equal(result.pools[0].server,region);
    assert.equal(result.pools[0].startTimestamp,start);
    assert.equal(result.pools[0].endTimestamp,end);
    assert.equal(result.pools[0].featuredFiveStar[0].id,"1034");
    assert.equal(result.pools[1].featuredFiveStar[0].id,"10343");
    assert.ok(Object.hasOwn(result.pools[0].allItemFields,String(layout.allItems[0])));
    assert.equal(result.pools[2].displayName,"自選採購·人形");
    assert.equal(result.pools[2].phase,5);
    assert.equal(result.pools[3].displayName,"重逢採購·軍備");
    assert.equal(result.pools[3].phase,16);
    const previous=mergePools(result);
    const next=mergePools(previous,{pools:[{...result.pools[0],startDate:"2026-01-01",endDate:"2026-01-20",
      startTimestamp:1767225600,endTimestamp:1768953599}]});
    assert.equal(next.poolCount,5);
    console.log(`${format} format fixture passed (${region}, ${indexed?"indexed":"raw"})`);
  }
  assert.throws(()=>detectGachaFormat([{4:[3]}],new Map()),/無法自動識別/);
} finally {
  fs.rmSync(directory,{recursive:true,force:true});
}
console.log("regional Table + legacy/current Protobuf fixture tests passed");
