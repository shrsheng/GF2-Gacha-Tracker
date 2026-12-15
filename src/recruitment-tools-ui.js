(function (root) {
  "use strict";

  const tools = root.gf2RecruitmentTools;
  const byId = id => document.getElementById(id);
  const number = value => value.toLocaleString("zh-TW");

  function mountPlan({targets, readAccount, readData, readSchedule, onChange, portrait, escape, showPage}) {
    const dialog = byId("recruitmentPlan");
    const doll = byId("planDoll");
    const period = byId("planPeriod");
    const preset = byId("planPreset");
    const tickets = byId("planTickets");
    const pieces = byId("planPieces");
    const banner = byId("recruitmentPlanBanner");
    const summary = byId("planSummary");
    const list = byId("planList");
    const overview = byId("overviewPlan");
    const save = byId("planSave");
    const remove = byId("planRemove");
    const lanes = ["Doll", "Weapon"].map(kind => Object.fromEntries(
      ["Owned", "Target", "Pity", "State", "Result"].map(field => [field.toLowerCase(), byId("plan" + kind + field)])));
    const key = accountPreferenceKeys.plan;
    let options, preference, data, account;
    let schedule = new Map();
    let tracked = new Map();
    let today;

    function readNumber(input, missing = 0) {
      return input.value === "" ? missing : tools.count(input.value, Number(input.max));
    }

    function persist() {
      try {
        byId("planError").textContent = "";
        localStorage.setItem(key(account), JSON.stringify(preference));
        return true;
      } catch {
        byId("planError").textContent = summary.textContent = "無法儲存計畫，請檢查本機儲存空間。";
        return false;
      }
    }

    function timing(name, saved) {
      const periods = schedule.get(name) || [];
      return periods.find(item => item.occurrence === saved?.occurrence) ||
        periods.find(item => item.date === saved?.date) ||
        (saved?.date ? {date:saved.date, status:"awaiting", predicted:true} : periods.find(item => item.status !== "ended"));
    }

    function countdown(item) {
      if (!item) return "期別待定";
      if (item.status === "active") return "現正開放";
      if (item.status === "ended") return "已結束";
      if (item.status === "awaiting") return "待確認";
      const days = (Date.parse(item.date) - Date.parse(today)) / 86400000;
      if (days <= 0) return "今日開放";
      const early = item.early ? " · 最早 " + item.early + " 天" : "";
      return (item.predicted ? "預估還有 " : "還有 ") + days + " 天" + early;
    }

    function dateLabel(item) {
      if (!item) return "期別待定";
      return (item.predicted ? "預估 " : "") + item.date.replaceAll("-", "/");
    }

    function targetLabel(saved) {
      if (Object.hasOwn(tools.presets, saved.preset)) return saved.preset;
      return saved.lanes[0].target + " 隻 / " + saved.lanes[1].target + " 把";
    }

    function accountLane(index, name = doll.value) {
      const unit = index ? options.get(name)?.weapon : name;
      const {owned, pity, state} = data[index];
      return {owned:owned.get(unit) || 0, pity, state};
    }

    function resolvedLane(name, saved, index) {
      const current = accountLane(index, name);
      const prior = saved?.lanes?.[index];
      const shared = preference.counters?.[index];
      if (shared && shared.basePity === current.pity && shared.baseState === current.state &&
          shared.revision === data[index].revision) {
        current.pity = shared.pity;
        current.state = shared.state;
      }
      if (!prior) return current;
      const base = saved.base?.[index];
      const result = {...current, target:prior.target};
      if (!base) return {...prior};
      result.owned = Math.max(0, prior.owned + current.owned - base.owned);
      if (!shared && current.state === base.state && current.pity === base.pity && current.owned === base.owned) {
        result.state = prior.state;
        result.pity = prior.pity;
      }
      return result;
    }

    const available = () => readNumber(tickets) + Math.floor(readNumber(pieces) / 150);
    const pulls = value => number(value) + " 抽";

    function calculate(draft) {
      const records = {...preference.tracked};
      if (draft) records[doll.value] = draft;
      const plans = Object.entries(records).map(([name, saved]) => {
        const item = timing(name, saved);
        const inputs = saved === draft ? saved.lanes : [0,1].map(i => resolvedLane(name, saved, i));
        const done = inputs.every(lane => lane.owned >= lane.target);
        return {name, saved, item, inputs, done, archived:done || item?.status === "ended"};
      });
      plans.sort((a,b) => (a.item?.date || "9999").localeCompare(b.item?.date || "9999") ||
        (a.saved.order || 0) - (b.saved.order || 0));
      const used = [false,false];
      let total = 0;
      for (const plan of plans) {
        if (plan.archived && plan.saved !== draft) continue;
        plan.reserved = [...used];
        const inputs = plan.inputs.map((lane,i) => {
          if (used[i]) return {...lane,pity:0,state:"normal"};
          if (lane.target > lane.owned) used[i] = true;
          return lane;
        });
        plan.budget = probabilityModel.planBudget(inputs, data.map(lane => lane.history));
        plan.result = tools.estimate({doll:inputs[0], weapon:inputs[1], tickets:0, pieces:0});
        plan.balance = Math.max(0,available() - total);
        total += plan.budget.recommended;
        plan.total = total;
      }
      return plans;
    }

    function figure(label, value) {
      return `<div><small>${label}</small><strong>${value}</strong></div>`;
    }

    function progress(plan) {
      const cost = plan.budget.recommended;
      const gap = plan.total - available();
      const ratio = Math.min(100, Math.floor(100 * plan.balance / cost));
      const days = (Date.parse(plan.item?.date) - Date.parse(today)) / 86400000;
      const daily = gap > 0 && days > 0 ? ` · 每日 ${number(Math.ceil(10 * gap / days) / 10)} 抽` : "";
      const status = gap > 0 ? `尚缺 ${pulls(gap)}${daily}` : `預估餘 ${pulls(Math.abs(gap))}`;
      return `<div class="pp-progress${gap <= 0 ? " ready" : ""}">
        <div><span>可用 ${pulls(plan.balance)} · 建議 ${pulls(cost)}</span><b>${status}</b></div>
        <div><progress max="${cost}" value="${Math.min(cost,plan.balance)}"></progress>${ratio}%</div></div>`;
    }

    function card(plan, index, plans) {
      const {name,item,saved,budget,result,inputs,archived} = plan;
      const move = (step,label,icon) => {
        const other = plans[index + step];
        if (archived || !other || other.item?.date !== item?.date) return "";
        return `<button data-move="${step}" aria-label="${label}" title="${label}">${icon}</button>`;
      };
      const state = plan.done ? "已完成" : countdown(item);
      const quantities = inputs.map((lane,i) => lane.target ? `${i ? "專武" : "人形"} ${lane.owned}/${lane.target}` : "").filter(Boolean);
      return `<article class="pp-card" data-name="${escape(name)}">
        <div class="pp-art">${portrait(name)}</div>
        <div class="pp-info">
          <header><h3>${escape(name)} <small>${escape(targetLabel(saved))}</small></h3>
            <div>${move(-1,"提高優先順序","↑")}${move(1,"降低優先順序","↓")}<button data-edit>編輯</button><button data-remove>移除</button></div>
          </header>
          <div class="pp-date">${dateLabel(item)} <b>${state}</b></div>
          ${archived ? "" : `<div class="pp-stats">
            ${figure("建議準備",pulls(budget.recommended))}
            ${figure("理論 60%",pulls(budget.theory))}
            ${figure("保底上限",pulls(result.upper))}
          </div>${progress(plan)}`}
          <footer>${quantities.join(" · ")}${archived ? "" : `<span>累計需求 ${pulls(plan.total)}</span>`}</footer>
        </div></article>`;
    }

    function showTracked() {
      const plans = calculate();
      const active = plans.filter(plan => !plan.archived);
      const past = plans.filter(plan => plan.archived);
      tracked = new Map(active.map(plan => [plan.name,plan.item?.date]));
      const total = active.at(-1)?.total || 0;
      const count = byId("planCount");
      count.hidden = !active.length;
      count.textContent = active.length || "";
      byId("planTotals").innerHTML = figure("現有資源",pulls(available())) + figure("計畫需求",pulls(total)) +
        figure("尚缺抽數",pulls(Math.max(0,total-available()))) + figure("追蹤目標",active.length+" 位");
      list.innerHTML = active.map(card).join("") || '<p>尚無進行中的目標。點選「新增目標」或卡池一覽的 ＋ 加入計畫。</p>';
      byId("planArchive").hidden = !past.length;
      byId("planPast").innerHTML = past.map(card).join("");
      const next = active[0];
      overview.hidden = !next;
      overview.innerHTML = next ? `<span class="pp-art">${portrait(next.name)}</span>
        <span class="pp-next"><small>抽卡計畫 · ${dateLabel(next.item)}</small>
        <strong>${escape(next.name)} · ${escape(targetLabel(next.saved))}</strong>
        <em>${countdown(next.item)}</em></span>${progress(next)}<b>›</b>` : "";
    }

    overview.addEventListener("click", showPage);
    byId("planAdd").addEventListener("click", () => {
      const next = [...options.keys()].find(name => !preference.tracked[name] && timing(name)?.status === "upcoming")
        || [...options.keys()].find(name => !preference.tracked[name]);
      open({doll:next});
    });

    function deletePlan(name) {
      if (!confirm(`移除「${name}」的抽卡計畫？`)) return;
      delete preference.tracked[name];
      delete preference.targets[name];
      if (!Object.keys(preference.tracked).length) delete preference.counters;
      if (!persist()) return refresh();
      showTracked();
      onChange();
      if (dialog.open) dialog.close();
    }

    byId("planPage").addEventListener("click", event => {
      const button = event.target.closest("button");
      const row = button?.closest("[data-name]");
      if (!row) return;
      const name = row.dataset.name;
      if (button.hasAttribute("data-edit")) return open({doll:name});
      if (button.hasAttribute("data-remove")) return deletePlan(name);
      const names = [...tracked.keys()];
      const index = names.indexOf(name);
      const other = index + Number(button.dataset.move);
      [names[index],names[other]] = [names[other],names[index]];
      names.forEach((target,i) => {preference.tracked[target].order = i + 1;});
      if (!persist()) return refresh();
      showTracked();
    });
    function refresh() {
      const current = readAccount();
      if (account !== current && dialog.open) dialog.close();
      account = current;
      let saved;
      try { saved = JSON.parse(localStorage.getItem(key(account))); } catch { saved = null; }
      preference = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
      preference.targets = Object.assign(Object.create(null), preference.targets);
      preference.tracked = Object.assign(Object.create(null), preference.tracked);
      for (const [name, plan] of Object.entries(preference.tracked)) {
        if (!Array.isArray(plan?.lanes) || !plan.lanes[0] || !plan.lanes[1]) delete preference.tracked[name];
      }
      today = root.gf2PoolCatalog.taipeiDay(Date.now());
      data = readData();
      options = new Map(targets().map(target => [target.doll,target]));
      for (const name of Object.keys(preference.tracked)) if (!options.has(name)) options.set(name, {doll:name});
      tickets.value = tools.count(preference.tickets,1000000);
      pieces.value = tools.count(preference.pieces,1000000);
      schedule = readSchedule();
      showTracked();
    }

    function loadPeriods(selected) {
      const all = schedule.get(doll.value) || [];
      const choices = all.filter(item => item.status !== "ended" || item.date === selected?.date);
      if (selected?.date && !choices.some(item => item.date === selected.date)) choices.unshift(selected);
      period.replaceChildren(...choices.map(item => new Option(dateLabel(item), item.date)));
      if (!choices.length) period.add(new Option("期別待定", ""));
      if (selected?.date) period.value = selected.date;
      period.disabled = choices.length < 2;
      updateBanner();
    }

    function updateBanner() {
      const item = schedule.get(doll.value)?.find(item => item.date === period.value);
      banner.textContent = [options.get(doll.value)?.weapon || "人形招募", countdown(item)].join("  ·  ");
    }


    function loadTarget(entry) {
      const target = options.get(doll.value);
      if (!target) return;
      const saved = preference.tracked[doll.value] || preference.targets[doll.value];
      const selected = saved?.preset;
      preset.value = Object.hasOwn(tools.presets, selected) || selected === "custom" ? selected : target.weapon ? "0+1" : "0+0";
      for (const [i, lane] of lanes.entries()) {
        const prior = saved?.lanes?.[i];
        const initial = resolvedLane(doll.value, saved, i);
        lane.owned.value = tools.count(initial.owned, Number(lane.owned.max));
        lane.target.value = tools.presets[preset.value]?.[i] ?? prior?.target ?? 0;
        lane.pity.value = initial.pity == null ? "" : tools.count(initial.pity, Number(lane.pity.max));
        lane.state.value = ["normal", "guaranteed"].includes(initial.state) ? initial.state : "unknown";
      }
      loadPeriods(entry?.date ? entry : timing(doll.value, saved));
      remove.hidden = !preference.tracked[doll.value];
      save.textContent = remove.hidden ? "加入計畫" : "更新計畫";

      update();
    }


    function readInputs() {
      return lanes.map(lane => ({owned:readNumber(lane.owned), target:readNumber(lane.target),
        pity:readNumber(lane.pity, null), state:lane.state.value}));
    }

    function update() {
      const target = options.get(doll.value);
      if (!target) return;
      const weaponEnabled = Boolean(target.weapon);
      for (const field of [lanes[1].owned, lanes[1].target, lanes[1].pity, lanes[1].state]) field.disabled = !weaponEnabled;
      for (const option of preset.options) option.disabled = !weaponEnabled && Boolean(tools.presets[option.value]?.[1]);
      if (preset.selectedOptions[0]?.disabled) preset.value = "0+0";
      if (!weaponEnabled) lanes[1].target.value = 0;
      const inputs = readInputs();
      const draft = {lanes:inputs, date:period.value, order:preference.tracked[doll.value]?.order ?? Number.MAX_SAFE_INTEGER};
      const {result, budget, balance, reserved} = calculate(draft).find(plan => plan.saved === draft);
      [result.character, result.arms].forEach((lane, index) => {
        const output = lanes[index].result;
        lanes[index].state.disabled = lanes[index].pity.disabled = reserved[index] || (index === 1 && !weaponEnabled);
        if (index && !weaponEnabled) {
          output.textContent = "專武資料待補";
          return;
        }
        const next = reserved[index] ? "前序目標已使用墊抽與保底" : lane.eliteIn === null ? "墊抽待確認" : "距菁英保底 " + lane.eliteIn + " 抽";
        output.textContent = lane.remaining ? "尚需 " + lane.remaining + (index ? " 把" : " 隻") + " · " + next
          : inputs[index].target ? "已達成" : "未列入";
      });
      byId("planRecommended").textContent = pulls(budget.recommended);
      byId("planTheory").textContent = pulls(budget.theory);
      byId("planTheory").parentElement.hidden = !budget.usesPersonal;
      byId("planRecommended").previousElementSibling.textContent = budget.usesPersonal ? "建議準備 · 個人" : "建議準備 · 理論 60%";
      byId("planPersonalBox").hidden = budget.personal === null || (budget.usesPersonal && budget.recommended === budget.personal);
      byId("planPersonal").textContent = budget.personal === null ? "" : pulls(budget.personal);
      byId("planCap").textContent = pulls(result.upper);
      byId("planSample").textContent = data.map((lane,i) =>
        (i ? "軍備提升" : "定向採購") + "完整 UP " + lane.history.length + " 次" +
        (budget.samples[i] ? "（採最近 " + budget.samples[i] + " 次）" : "")).join(" · ");
      const gap = budget.recommended - balance;
      summary.textContent = "可用 " + pulls(balance) + (gap > 0 ? " · 尚缺 " + pulls(gap) : " · 餘 " + pulls(Math.abs(gap)));
      save.disabled = !inputs.some(input => input.target);
    }


    doll.addEventListener("change", () => loadTarget());
    period.addEventListener("change", () => { updateBanner(); update(); });
    preset.addEventListener("change", () => {
      if (tools.presets[preset.value]) lanes.forEach((lane,i) => {lane.target.value = tools.presets[preset.value][i];});
      update();
    });
    byId("planUseRecords").addEventListener("click", () => {
      lanes.forEach((lane, i) => {
        const values = accountLane(i);
        for (const field of ["owned","pity","state"]) lane[field].value = values[field] ?? "";
      });
      update();
    });
    for (const lane of lanes) {
      lane.target.addEventListener("input", () => {preset.value = "custom"; update();});
      for (const field of [lane.pity,lane.owned,lane.state]) field.addEventListener("input",update);
    }
    for (const field of [tickets,pieces]) field.addEventListener("input", () => {
      preference.tickets = readNumber(tickets);
      preference.pieces = readNumber(pieces);
      if (persist()) showTracked();
    });
    for (const input of [tickets,pieces,...lanes.flatMap(lane=>[lane.owned,lane.target,lane.pity])]) {
      input.addEventListener("change", () => {
        if (input.value !== "") input.value = readNumber(input);
      });
    }

    save.addEventListener("click", () => {
      const item = schedule.get(doll.value)?.find(item => item.date === period.value);
      const inputs = readInputs();
      const base = lanes.map((_,i) => accountLane(i));
      // A manual pity correction belongs to the pool even if the first target changes.
      preference.counters ??= [null, null];
      inputs.forEach((input,i) => {
        if (lanes[i].pity.disabled || input.target <= input.owned) return;
        preference.counters[i] = {pity:input.pity, state:input.state, revision:data[i].revision,
          basePity:base[i].pity, baseState:base[i].state};
      });
      const nextOrder = Math.max(0, ...Object.values(preference.tracked).map(plan => plan.order || 0)) + 1;
      preference.tracked[doll.value] = {
        order:preference.tracked[doll.value]?.order ?? nextOrder, preset:preset.value, lanes:inputs, base,
        date:period.value, occurrence:item?.occurrence};
      preference.selected = doll.value;
      if (!persist()) return refresh();
      showTracked();
      onChange();
      dialog.close();
    });
    remove.addEventListener("click", () => deletePlan(doll.value));

    function open(entry) {
      refresh();
      if (entry?.doll && !options.has(entry.doll)) options.set(entry.doll, entry);
      doll.replaceChildren(...[...options.values()].sort((a,b)=>a.doll.localeCompare(b.doll,"zh-Hant"))
        .map(target => new Option(target.doll, target.doll)));
      doll.value = entry?.doll || tracked.keys().next().value || preference.selected || doll.options[0]?.value || "";
      if (!options.has(doll.value)) doll.selectedIndex = 0;
      tickets.value = tools.count(preference.tickets,1000000);
      pieces.value = tools.count(preference.pieces,1000000);
      if (!doll.value) return;
      if (!dialog.open) dialog.showModal();
      dialog.scrollTop = 0;
      loadTarget(entry);
    }

    function tick() {
      if (!account) return;
      const now = root.gf2PoolCatalog.taipeiDay(Date.now());
      if (now === today && !dialog.open && !tracked.size) return;
      const latest = readSchedule();
      if (now === today && JSON.stringify([...latest]) === JSON.stringify([...schedule])) return;
      today = now;
      schedule = latest;
      showTracked();
      if (dialog.open) {
        loadPeriods(timing(doll.value, {date:period.value}));
        update();
  
      }
    }
    root.setInterval(tick, 30000);
    root.addEventListener("focus", tick);
    return {open, refresh, isPlanned:entry => tracked.get(entry.doll) === entry.date};
  }

  const probabilityModel = root.gf2RecruitmentProbability;

  function percentage(value) {
    if (value === null) return "—";
    if (value > 0 && value < 0.001) return "<0.1%";
    if (value < 1 && value > 0.999) return ">99.9%";
    return `${(value * 100).toFixed(1)}%`;
  }

  function drawArt(context, image, x, y, width, height, inset) {
    if (!image?.naturalWidth) return;
    const crop = inset?.match(/^inset\(([\d.]+)%\s+([\d.]+)%\s+([\d.]+)%\s+([\d.]+)%\)$/);
    const [top,right,bottom,left] = crop ? crop.slice(1).map(value => Number(value) / 100) : [0,0,0,0];
    const sourceWidth = image.naturalWidth * (1 - left - right);
    const sourceHeight = image.naturalHeight * (1 - top - bottom);
    if (sourceWidth <= 0 || sourceHeight <= 0) return;
    const scale = Math.min(width / sourceWidth, height / sourceHeight);
    const w = sourceWidth * scale;
    const h = sourceHeight * scale;
    context.drawImage(image,image.naturalWidth * left,image.naturalHeight * top,sourceWidth,sourceHeight,
      x+(width-w)/2,y+(height-h)/2,w,h);
  }

  function drawReportPortrait(context, {doll, layout, closeup}) {
    if (closeup) {
      context.drawImage(closeup,680,0);
      return;
    }
    if (!doll) return;
    const {portrait, size} = layout || {};
    if (!portrait || size?.[0] !== doll.naturalWidth || size[1] !== doll.naturalHeight) {
      drawArt(context,doll,680,24,480,592);
      return;
    }
    // Fade only the portrait, leaving the watermark and grid visible behind it.
    const layer = document.createElement("canvas");
    const left = 550;
    layer.width = context.canvas.width - left;
    layer.height = context.canvas.height;
    const art = layer.getContext("2d");
    const scale = layer.height / portrait.height;
    art.imageSmoothingQuality = "high";
    art.drawImage(doll, 920 - left - portrait.centerX * scale, -portrait.top * scale,
      doll.naturalWidth * scale, doll.naturalHeight * scale);
    const fade = art.createLinearGradient(0, 0, 214, 0);
    fade.addColorStop(0, "transparent");
    fade.addColorStop(0.36, "rgba(0,0,0,0.07)");
    fade.addColorStop(1, "black");
    art.globalCompositeOperation = "destination-in";
    art.fillStyle = fade;
    art.fillRect(0, 0, layer.width, layer.height);
    context.drawImage(layer, left, 0);
  }

  function prepareCloseup(image) {
    if (image?.naturalWidth !== 600 || image.naturalHeight !== 800) return null;
    const portrait = document.createElement("canvas");
    portrait.width = 480;
    portrait.height = 640;
    const context = portrait.getContext("2d");
    context.imageSmoothingQuality = "high";
    context.drawImage(image,0,0,portrait.width,portrait.height);
    const edges = context.createLinearGradient(0,0,portrait.width,0);
    edges.addColorStop(0,"transparent");
    edges.addColorStop(0.12,"black");
    edges.addColorStop(0.88,"black");
    edges.addColorStop(1,"transparent");
    context.globalCompositeOperation = "destination-in";
    context.fillStyle = edges;
    context.fillRect(0,0,portrait.width,portrait.height);
    return portrait;
  }

  function drawReportIdentity(context, item, options) {
    const nickname = options.nickname ? String(item.nickname || "") : "";
    const uid = options.uid && item.uid && `UID ${item.uid}`;
    if (!nickname && !uid) return;
    context.save();
    const shade = context.createLinearGradient(0,515,0,640);
    shade.addColorStop(0,"#09141f00");
    shade.addColorStop(1,"#09141ff0");
    context.fillStyle = shade;
    context.fillRect(0,515,1200,125);
    context.textAlign = "right";
    context.fillStyle = "#f2f7fb";
    context.font = '550 21px "Microsoft JhengHei", "Noto Sans CJK TC", sans-serif';
    const suffix = uid ? `${nickname ? "  ·  " : ""}${uid}` : "";
    // Shorten only the name so that even long nicknames leave room for the full UID.
    let displayName = nickname;
    if (context.measureText(nickname + suffix).width > 456) {
      const chars = Array.from(nickname).slice(0,48);
      while (chars.length && context.measureText(chars.join("") + "…" + suffix).width > 456) chars.pop();
      displayName = chars.join("") + "…";
    }
    context.fillText(displayName + suffix,1136,596,456);
    context.restore();
  }

  // Individual bounds keep the crown, salute and ears within the same icon size.
  const reportBadges = {
    "番茄大王": [33, 30, 410, 408],
    "傳奇指揮官": [461, 75, 418, 350],
    "戰術奇蹟": [885, 48, 463, 391],
    "精準招募": [1350, 73, 401, 356],
    "如期抵達": [16, 481, 434, 366],
    "持久作戰": [450, 434, 423, 424],
    "資源告急": [874, 465, 446, 387],
    "艾默號破產": [1320, 465, 441, 388]
  };

  function reportPercentile(rank) {
    return `理論前 ${percentage(rank.probability)}`;
  }

  function drawReportBadge(context, rank, stickers, text) {
    const {title, color} = rank;
    const bounds = reportBadges[title];
    const hasFace = stickers && bounds;
    const labelX = hasFace ? 81 : 14;
    context.save();
    context.translate(56, 420);
    const percentile = reportPercentile(rank);
    context.font = reportFont(700, 27);
    const dividerX = labelX + Math.ceil(context.measureText(title).width) + 16;
    context.font = reportFont(550, 22);
    const end = dividerX + 16 + Math.ceil(context.measureText(percentile).width) + 23;
    const tint = context.createLinearGradient(0, 0, end, 0);
    tint.addColorStop(0, color + "32");
    tint.addColorStop(1, color + "0c");
    context.fillStyle = tint;
    context.fill(new Path2D(`M0 -24H${end}V13L${end - 11} 24H0Z`));
    if (hasFace) {
      const [x, y, width, height] = bounds;
      const scale = 70 / Math.max(width, height);
      const w = width * scale;
      const h = height * scale;
      context.imageSmoothingQuality = "high";
      context.drawImage(stickers, x, y, width, height, 38 - w / 2, -h / 2, w, h);
    }
    text(title, labelX, 10, 27, color, 700);
    context.fillStyle = color + "66";
    context.fillRect(dividerX, -11, 1, 23);
    text(percentile, dividerX + 16, 8, 22, "#c5d9e6", 550);
    context.restore();
  }

  function reportFont(weight, size) {
    return `${weight} ${size}px "Microsoft JhengHei", "Noto Sans CJK TC", sans-serif`;
  }

  function drawReport(canvas, item, options, images) {
    const context = canvas.getContext("2d");
    const {width,height} = canvas;
    const background = context.createLinearGradient(0,0,width,0);
    background.addColorStop(0,"#101922");
    background.addColorStop(0.46,"#152532");
    background.addColorStop(1,"#1a3040");
    context.fillStyle = background;
    context.fillRect(0,0,width,height);

    const spotlight = context.createRadialGradient(943,285,30,943,285,390);
    spotlight.addColorStop(0,"#5373859e");
    spotlight.addColorStop(1,"#53738500");
    context.fillStyle = spotlight;
    context.fillRect(0,0,width,height);

    context.lineWidth = 1;
    context.strokeStyle = "#d6eaff0e";
    context.beginPath();
    for (let x = 688; x < width; x += 40) {
      context.moveTo(x,0);
      context.lineTo(x,height);
    }
    for (let y = 40; y < height; y += 40) {
      context.moveTo(688,y);
      context.lineTo(width,y);
    }
    context.stroke();

    context.save();
    context.globalAlpha = 0.065;
    context.filter = "grayscale(1)";
    drawArt(context, images.emblem, 292, 24, 756, 572, images.inset);
    context.restore();
    drawReportPortrait(context, images);
    drawReportIdentity(context,item,options);

    const text = (value,x,y,size,color="#f3f7fa",weight=650,maxWidth=592) => {
      context.fillStyle = color;
      context.font = reportFont(weight, size);
      context.fillText(String(value),x,y,maxWidth);
    };

    context.strokeStyle = "#9fbbcb5c";
    context.beginPath();
    context.moveTo(1125,44);
    context.lineTo(1156,44);
    context.lineTo(1156,75);
    context.moveTo(1125,height-27);
    context.lineTo(1156,height-27);
    context.lineTo(1156,height-58);
    context.stroke();

    context.fillStyle = "#f49a61";
    context.fillRect(56,56,3,22);
    text("GF2GT　抽卡戰報",68,74,22,"#dce9f1");
    text(item.name,54,156,65,"#f5f9fc",750,590);

    const progress = [];
    if (item.dollOwned) progress.push(`${Math.min(6,item.dollOwned-1)} 椎`);
    if (item.weaponOwned) progress.push(`調校 ${Math.min(6,item.weaponOwned)} 等`);
    text([images.team,...progress].filter(Boolean).join("　·　"),57,203,24,"#b9cedc",550);
    const stats = item.stats;
    text(stats.up && stats.unknown ? "投入合計（已知）" : "投入合計",56,item.rank ? 272 : 296,25,"#c5d9e6",600);
    const amount = stats.up ? number(stats.cost) : "—";
    text(amount,52,item.rank ? 363 : 387,93,"#ffc895",750,512);
    if (stats.up) {
      const unitX = 66 + Math.min(context.measureText(amount).width,512);
      text("抽",unitX,item.rank ? 360 : 384,34,"#ffc895");
    }
    if (item.rank) drawReportBadge(context, item.rank, images.stickers, text);

    context.strokeStyle = "#668394a3";
    context.beginPath();
    context.moveTo(56,478);
    context.lineTo(650,478);
    context.stroke();

    const kpis = [
      ["UP 機率",percentage(stats.upProbability)],
      ["平均 UP 抽數",stats.upAverage === null ? "—" : `${stats.upAverage.toFixed(1)} 抽`],
      ["命中率",percentage(stats.hitRate),`${number(stats.up)} UP／${number(stats.off)} 歪`]
    ];
    for (const [index,[label,value,detail]] of kpis.entries()) {
      const x = 56 + index * 198;
      if (index) {
        context.fillStyle = "#67839460";
        context.fillRect(x-18,505,1,71);
      }
      text(label,x,517,21,"#b9cedc",550,172);
      text(value,x,559,36,"#f3f7fa",700,172);
      if (detail) text(detail,x,585,17,"#b9cedc",500,170);
    }
  }

  function mountReport({readIdentity}) {
    const dialog = byId("recruitmentReport");
    const canvas = byId("reportCanvas");
    const status = byId("reportStatus");
    const save = byId("saveRecruitmentReport");
    const fields = Object.fromEntries(["nickname","uid"].map(name =>
      [name,byId("report"+name[0].toUpperCase()+name.slice(1))]));
    let item;
    let images = {};
    let request = 0;

    function redraw() {
      if (!item) return;
      drawReport(canvas,item,Object.fromEntries(Object.entries(fields).map(([key,field])=>[key,field.checked])),images);
    }

    for (const field of Object.values(fields)) field.addEventListener("change",redraw);
    save.addEventListener("click",async () => {
      if (!root.gf2API?.saveRecruitmentReport || !item) return;
      const current = request;
      const name = item.name;
      save.disabled = true;
      try {
        const blob = await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
        if (!blob) throw new Error("無法輸出圖片");
        const written = await root.gf2API.saveRecruitmentReport(name, new Uint8Array(await blob.arrayBuffer()));
        if (current === request) status.textContent = written ? "PNG 已儲存。" : "";
      } catch (error) {
        if (current === request) status.textContent = "匯出失敗，請再試一次。";
        console.error(error);
      } finally {
        if (current === request) save.disabled = false;
      }
    });

    const loadImage = url => {
      if (!url) return Promise.resolve(null);
      const image = new Image();
      image.src = url;
      return image.decode().then(()=>image,()=>null);
    };

    return async function open(loadout) {
      const current = ++request;
      const {character,signature} = loadout;
      item = {name:loadout.name, dollOwned:character.ownedCount, weaponOwned:signature.ownedCount,
        stats:tools.reportTotals(character,signature),
        rank:probabilityModel.evaluate(character,signature), ...readIdentity()};
      const label = `${item.name} 抽卡戰報`;
      canvas.setAttribute("aria-label", item.rank
        ? `${label}，${item.rank.title}，${reportPercentile(item.rank)}` : label);
      images = {};
      fields.nickname.checked = false;
      fields.uid.checked = false;
      fields.nickname.disabled = !item.nickname;
      fields.uid.disabled = !item.uid;
      save.disabled = true;
      status.textContent = "準備戰報預覽…";
      redraw();
      if (!dialog.open) dialog.showModal();
      try {
        const art = await root.gf2API?.loadRecruitmentReportArt?.(item.name);
        const [portrait, emblem, stickers] = await Promise.all([
          loadImage(art?.closeup),
          loadImage(art?.emblem),
          loadImage(item.rank && "../assets/report-stickers.png")
        ]);
        const closeup = prepareCloseup(portrait);
        const doll = closeup ? null : await loadImage(art?.doll);
        if (current !== request) return;
        images = {doll,closeup,stickers,layout:art?.layout,emblem,team:art?.team,inset:art?.inset};
        status.textContent = "";
      } catch (error) {
        if (current !== request) return;
        status.textContent = "美術讀取失敗，仍可匯出數據。";
        console.error(error);
      }
      redraw();
      save.disabled = !root.gf2API?.saveRecruitmentReport;
    };
  }

  root.gf2RecruitmentToolsUI = {mountPlan,mountReport};
})(window);
