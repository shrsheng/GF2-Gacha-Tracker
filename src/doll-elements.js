(function (root) {
  "use strict";

  // Primary damage phase and class, as listed in the GF2 Tools doll index.
  // https://hycdes.com/gf2/index.html
  const groups = {
    冷凝: {火力:["伊格蕾塔","索普","洛貝拉","瑪綺朵","破壞者"],
      支援:["埃芙","杜莎妮","索米"], 防衛:["海倫"]},
    濁刻: {火力:["米蒂爾","劉蒔","妮基塔","托洛洛","代理人"],
      支援:["芙洛倫","春田","寇爾芙·鏡刻"], 尖兵:["克萊妲","朝暉"], 防衛:["塞布麗娜"]},
    酸蝕: {火力:["芙鈴","翡圖薩","琳德","可露凱","佩里緹亞","納美西絲·衍光"],
      支援:["貝絲蒂","米什緹"], 尖兵:["哈卜茜"], 防衛:["維爾德"]},
    電導: {火力:["萊婭","莫辛納甘","卡蘿"], 支援:["六分儀","絳雨","萊娜"],
      尖兵:["比悠卡"], 防衛:["安朵絲"]},
    燃燒: {火力:["路易士","瓊玖","希麗雅"], 支援:["羅蕾萊","維克托","桑朵萊希"],
      尖兵:["櫻花","秋樺"], 防衛:["佩莉"]},
    物理: {火力:["夏安","威瑪西娜","萊妮","波波沙"], 支援:["阿斯緹亞","幼熙","針","巴希達"],
      尖兵:["黛煙","烏爾麗德","緋","維普蕾"]},
    源諧: {火力:["OTs-14"]}
  };
  const profiles = Object.fromEntries(Object.entries(groups).flatMap(([element, roles]) =>
    Object.entries(roles).flatMap(([role, names]) => names.map(name => [name,{element,role}]))));
  if (typeof module !== "undefined" && module.exports) module.exports = profiles;
  else root.gf2DollElements = profiles;
})(typeof window === "undefined" ? globalThis : window);
