const {spawnSync} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const maxBytes = 20 * 1024 * 1024;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// Preserve publisher WebP bytes. Store PNG sources at native resolution with
// lossless WebP encoding when the catalog already points at a .webp file.
function saveRoleArtwork(input, destination) {
  const isPng = input.subarray(0, 8).equals(pngSignature);
  const isWebp = input.toString("ascii", 0, 4) === "RIFF" && input.toString("ascii", 8, 12) === "WEBP";
  const extension = path.extname(destination);
  if (input.length > maxBytes || (!isPng && !isWebp)) throw new Error("角色圖片格式或大小錯誤");
  if (extension === ".webp" && isPng) {
    const result = spawnSync("convert", [
      "-limit", "memory", "256MiB", "-limit", "map", "256MiB", "-limit", "disk", "0",
      "png:-", "-define", "webp:lossless=true", "webp:-"
    ], {input, maxBuffer: maxBytes, timeout: 30000});
    if (result.error) throw result.error;
    if (result.status !== 0 || !result.stdout.length) throw new Error(`圖片轉換失敗 ${destination}: ${result.stderr}`);
    input = result.stdout;
  } else if (extension !== (isPng ? ".png" : ".webp")) {
    throw new Error(`角色圖片副檔名不符 ${destination}`);
  }
  fs.writeFileSync(destination, input);
}

module.exports = {saveRoleArtwork, maxBytes};
