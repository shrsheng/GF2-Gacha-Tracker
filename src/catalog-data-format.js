const poolCatalog = require("./pool-catalog");
const calendarFile = "poolCatalog.json";

function validateCatalogData(relativePath, data) {
  const object = value => !!value && typeof value === "object" && !Array.isArray(value);
  const string = value => typeof value === "string";
  const optionalArray = value => value == null || Array.isArray(value);
  const artPath = value => string(value) && /^\.\.\/assets\/(?:[\w-]+\/)*[\w.-]+\.(?:png|webp|jpe?g)$/i.test(value);
  const insetValid = value => {
    if (!string(value) || !/^inset\((?:\d+(?:\.\d+)?% ){3}\d+(?:\.\d+)?%\)$/.test(value)) return false;
    const [top, right, bottom, left] = value.match(/\d+(?:\.\d+)?/g).map(Number);
    return top + bottom < 100 && left + right < 100;
  };
  const optionalPreviews = previews => previews == null || object(previews) && Object.values(previews).every(preview =>
    object(preview) && string(preview.path) && /^\.\.\/assets\/catalog\/previews\/[a-z\d_-]+\.webp$/.test(preview.path)
      && string(preview.source) && preview.source.startsWith("https://"));
  // Source pixels. A negative top adds headroom above an edge-to-edge illustration.
  const validPortrait = ({portrait, size}) => portrait == null || object(portrait)
    && Number.isSafeInteger(portrait.centerX) && portrait.centerX >= 0 && portrait.centerX < size[0]
    && Number.isSafeInteger(portrait.top) && portrait.top >= -size[1] / 4 && portrait.top < size[1]
    && Number.isSafeInteger(portrait.height) && portrait.height >= size[1] / 10
    && portrait.top + portrait.height <= size[1] && portrait.top + portrait.height > 0;
  const optionalPresentation = presentation => presentation == null || object(presentation) &&
    Object.entries(presentation).every(([asset, layout]) => artPath(asset) && object(layout) && insetValid(layout.inset)
      && Array.isArray(layout.size) && layout.size.length === 2 && layout.size.every(value => Number.isSafeInteger(value) && value > 0)
      && validPortrait(layout)
      && (layout.drawerClearCorners == null || typeof layout.drawerClearCorners === "boolean"));
  const optionalProfiles = profiles => profiles == null || object(profiles) && object(profiles.roles)
    && object(profiles.professions) && object(profiles.teams) && !Object.hasOwn(profiles.teams,"unknown")
    && Object.values(profiles.professions).every(entry => object(entry) && string(entry.name) && artPath(entry.icon))
    && Object.values(profiles.teams).every(entry => object(entry) && string(entry.name)
      && (entry.logo == null || artPath(entry.logo) && insetValid(entry.inset)))
    && Object.entries(profiles.roles).every(([id, role]) => /^\d+$/.test(id) && object(role) && string(role.name)
      && (role.profession == null || string(role.profession) && Object.hasOwn(profiles.professions, role.profession))
      && (role.team == null || string(role.team) && Object.hasOwn(profiles.teams, role.team)));
  let valid = object(data);
  if (valid && relativePath === "itemMap.json") {
    valid = Object.values(data).every(item => object(item) && string(item.name) &&
      string(item.type) && string(item.rarity));
  } else if (valid && relativePath === "signatureMap.json") {
    valid = Object.values(data).every(string);
  } else if (valid && relativePath === "characterArtMap.json") {
    valid = object(data.roles) && Object.values(data.roles).every(role => object(role) &&
      ["head","display","illustration"].every(field => role[field] == null || artPath(role[field]))
      && (role.closeup == null || artPath(role.closeup))) &&
      (data.wallpapers == null || object(data.wallpapers)) && optionalPreviews(data.catalogPreviews)
      && optionalProfiles(data.profiles) && optionalPresentation(data.presentation);
  } else if (valid && relativePath === "weaponArtMap.json") {
    valid = object(data.weapons) && Object.values(data.weapons).every(artPath) && optionalPreviews(data.catalogPreviews)
      && optionalPresentation(data.presentation);
  } else if (valid && relativePath === "outfitPoolMap.json") {
    const validOutfits = entries => object(entries) && Object.values(entries).every(pool =>
      object(pool) && (pool.image == null || artPath(pool.image))
      && optionalArray(pool.rareItems) && (pool.rareItems || []).every(string));
    valid = validOutfits(data.pools) && (data.itemMatchers == null || validOutfits(data.itemMatchers));
  } else if (valid && relativePath === calendarFile) {
    valid = poolCatalog.validateData(data);
  } else if (valid && ["poolMap.generated.json","poolHistory.json"].includes(relativePath)) {
    valid = Array.isArray(data.pools) && optionalArray(data.externalComparisons) &&
      data.pools.every(pool => object(pool) && pool.poolId != null && String(pool.poolId) !== "" &&
        Number.isInteger(Number(pool.poolType)) && Number(pool.poolType) > 0 &&
        ["featuredFiveStar","featuredFourStar","selectionCandidates","sources","externalSchedules","periodAliases","scheduleRevisions"]
          .every(field => optionalArray(pool[field])) &&
        (pool.featuredFiveStar || []).every(object) &&
        (pool.selectionCandidates || []).every(object));
  }
  if (!valid) throw new Error(`${relativePath} 資料表格式錯誤，現有資料已保留`);
}

module.exports = {calendarFile, validateCatalogData};
