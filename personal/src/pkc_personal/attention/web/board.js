import { mountVisual, forms, color } from "./visuals.js";

const root = document.querySelector("#board"),
  params = new URLSearchParams(location.search);
const zh = (params.get("locale") || navigator.language).startsWith("zh");
const t = (cn, en) => (zh ? cn : en),
  esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
document.documentElement.lang = zh ? "zh-CN" : "en";
if (["light", "dark"].includes(params.get("theme")))
  document.documentElement.dataset.theme = params.get("theme");
const date = (value) =>
  new Date(value).toLocaleString(zh ? "zh-CN" : "en", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const names = {
  summary: t("阶段总结", "Summary"),
  direction: t("方向变化", "Changes"),
  tensions: t("未解问题", "Open questions"),
  next_focus: t("后续考虑", "Outlook"),
};
let live = null,
  history = [],
  selected = null,
  frame = null,
  path = [],
  reader = null,
  settingsOpen = params.get("settings") === "1";
let pending = false,
  message = "",
  noteFeedback = null,
  connectionNotice = "",
  playing = null,
  requestVersion = 0,
  refreshVersion = 0,
  disposeVisual = null,
  formDraft = null,
  dirtyRender = false,
  lastPaint = "";
const drafts = new Map(),
  noteRequests = new Map();
const current = () =>
  selected === null
    ? {
        state: live?.state,
        reflection: live?.reflection,
        landscape: live?.landscape,
        at: live?.status.last_run
          ? new Date(live.status.last_run * 1000).toISOString()
          : null,
      }
    : frame;
const form = () =>
  live?.preferences.board === "home"
    ? "space"
    : live?.preferences.board || "space";
async function api(path, options = {}) {
  const response = await fetch("/home/attention" + path, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  if (!response.ok) {
    let value;
    try {
      value = await response.json();
    } catch {}
    const error = new Error(
      typeof value?.detail === "string"
        ? value.detail
        : `${t("请求失败", "Request failed")} (${response.status})`,
    );
    error.status = response.status;
    throw error;
  }
  return response.json();
}
function flatten(layer, result = []) {
  for (const item of layer?.items || []) {
    result.push(item);
    flatten(item.children, result);
  }
  return result;
}
function layer() {
  let next = current().state.root;
  for (let i = 0; i < path.length; i++) {
    const child = next.items.find((item) => item.id === path[i])?.children;
    if (!child) {
      path = path.slice(0, i);
      break;
    }
    next = child;
  }
  return next;
}
function ancestry(parent, id) {
  for (const item of parent.items) {
    if (item.id === id) return [id];
    const tail = item.children && ancestry(item.children, id);
    if (tail) return [item.id, ...tail];
  }
  return null;
}
function zoomOut() {
  const id = path.pop();
  reader = null;
  render();
  (root.querySelector(`#visual [data-item="${CSS.escape(id)}"]`) || document.querySelector("#view"))?.focus();
}
function frameId() {
  return selected ?? Math.max(0, ...history.map((f) => f.id));
}
function cutoffHistory() {
  const end = selected === null ? Infinity : selected;
  return history.filter((f) => f.id <= end).sort((a, b) => a.id - b.id);
}

function refsHTML(refs) {
  return (refs || [])
    .map(
      (ref, i) =>
        `<button class="evidence-ref" data-ref="${esc(ref)}">${t("依据", "Evidence")} ${i + 1} <span>↗</span></button>`,
    )
    .join("");
}
function reflectionHTML() {
  const value = current()?.reflection || {};
  return `<div class="reflection-reading">${
    Object.entries(names)
      .filter(([key]) => value[key])
      .map(
        ([key, name]) =>
          `<section class="reflection-section"><h3>${name}</h3><p>${esc(value[key].text)}</p><div class="evidence-links">${refsHTML(value[key].refs)}</div></section>`,
      )
      .join("") ||
    `<p class="empty-copy">${t("本轮没有复盘正文。", "No written reflection in this review.")}</p>`
  }</div>`;
}
function readerHTML() {
  if (!reader)
    return `<section class="reading"><div class="reading-head"><h2>${t("复盘", "Reflection")}</h2></div>${reflectionHTML()}</section>`;
  if (reader.kind === "evidence")
    return `<section class="reading"><div class="reading-head"><h2>${t("依据", "Evidence")}</h2><button data-close-reader>${t("返回", "Back")}</button></div><p class="source-address" dir="auto">${esc(reader.ref)}</p><pre class="source-text">${esc(reader.text ?? t("正在读取…", "Loading…"))}</pre></section>`;
  if (reader.kind === "minor")
    return `<section class="reading"><div class="reading-head"><h2>${t("低份额的支线", "Quieter threads")}</h2><button data-close-reader>${t("返回", "Back")}</button></div>${reader.items.map((i) => `<button class="supporting-thread" data-pick="${esc(i.id)}"><i style="background:${color(i.id)}"></i><span>${esc(i.title)}</span><b>${i.share}</b></button>`).join("")}</section>`;
  if (reader.kind === "project") {
    const landscape = current().landscape,
      project = landscape?.projects?.find((p) => p.id === reader.id);
    const days = landscape?.days || [],
      others = (landscape?.projects || []).slice(8).map((p) => p.id),
      count = (d) =>
        reader.id === "__other__"
          ? others.reduce((sum, id) => sum + (d.counts[id] || 0), 0)
          : d.counts[reader.id] || 0,
      active = days.filter((d) => count(d)),
      total = active.reduce((sum, d) => sum + count(d), 0);
    return `<section class="reading"><div class="reading-head"><h2 style="--identity:${color(reader.id)}">${esc(project?.name || t("其余项目", "Other projects"))}</h2><button data-close-reader>${t("返回", "Back")}</button></div><p class="project-observation">${active.length} ${t("个日期留下参与记录", "days with recorded involvement")} · ${total} ${t("条 Owner 发言", "Owner turns")}</p>${reflectionHTML()}</section>`;
  }
  const activeItem = flatten(current().state.root).find((i) => i.id === reader.id);
  const item = activeItem ||
    cutoffHistory()
      .flatMap((f) => flatten(f.state.root))
      .reverse()
      .find((i) => i.id === reader.id);
  if (!item) return "";
  const notes = current().state.annotations.filter((n) => n.item === item.id);
  return `<section class="reading"><div class="reading-head"><span class="theme-marker" style="--identity:${color(item.id)}"></span><h2>${esc(item.title)}</h2><button data-close-reader>${t("返回", "Back")}</button></div><p class="theme-summary">${esc(item.summary)}</p><p class="quiet-copy">${esc(item.reason)}</p><div class="evidence-links">${refsHTML((item.sources || []).map((s) => s.ref))}</div>${activeItem?.children?.items.length ? `<div class="supporting"><div class="reading-head"><h3>${t("相关主题", "Related themes")}</h3><button data-zoom="${esc(item.id)}">${t("下钻布局", "Zoom in")} ↗</button></div>${item.children.items.map((i) => `<button class="supporting-thread" data-pick="${esc(i.id)}"><i style="background:${color(i.id)}"></i><span>${esc(i.title)}</span><b>${i.share}</b></button>`).join("")}</div>` : ""}${notes.map((n) => `<p class="saved-note">${esc(n.text)} <small>${n.status === "saved" ? t("待下次复盘", "For the next review") : t("已纳入复盘", "Acknowledged")}</small></p>`).join("")}${selected === null && activeItem ? `<form id="theme-note" data-item="${esc(item.id)}"><label for="note-text">${t("批注", "Note")}</label><textarea aria-describedby="note-hint" id="note-text" maxlength="4000" required>${esc(drafts.get(item.id) || "")}</textarea><p class="note-hint" id="note-hint">${t("批注会留给下一轮复盘。", "This note is for the next review.")}</p><button type="submit">${t("保存批注", "Save note")}</button><span class="note-feedback" role="status" id="note-feedback">${noteFeedback?.item === item.id ? esc(noteFeedback.text) : ""}</span></form>` : `<p class="quiet-copy">${t("历史记录，只读。", "Read-only historical record.")}</p>`}</section>`;
}
function sketch(name) {
  const colors = ["#5a9b8e", "#c88d65", "#a9a05b"];
  if (name === "river")
    return `<svg viewBox="0 0 100 44"><path d="M0 7C30 7 40 20 60 8S80 18 100 4V17C80 24 65 17 60 21S30 18 0 22Z" fill="${colors[0]}"/><path d="M0 25C30 22 45 33 60 24S80 30 100 21V36C80 42 65 32 60 38S30 33 0 40Z" fill="${colors[1]}"/></svg>`;
  if (name === "space")
    return `<svg viewBox="0 0 100 44"><path d="M0 0H49V44H0Z" fill="${colors[0]}"/><path d="M51 0H100V25H51Z" fill="${colors[1]}"/><path d="M51 27H78V44H51Z" fill="${colors[2]}"/><path d="M80 27H100V44H80Z" fill="none" stroke="currentColor" stroke-dasharray="2 2"/></svg>`;
  if (name === "drops")
    return `<svg viewBox="0 0 100 44"><circle cx="36" cy="23" r="19" fill="${colors[0]}"/><circle cx="70" cy="16" r="12" fill="${colors[1]}"/><circle cx="77" cy="36" r="6" fill="${colors[2]}"/></svg>`;
  if (name === "mosaic")
    return `<svg viewBox="0 0 100 44">${Array.from({ length: 32 }, (_, n) => `<rect x="${(n % 8) * 12}" y="${Math.floor(n / 8) * 10}" width="9" height="7" fill="${n > 25 ? "none" : colors[Math.floor(n / 7) % 3]}" stroke="${n > 25 ? "currentColor" : "none"}"/>`).join("")}</svg>`;
  if (name === "lineage")
    return `<svg viewBox="0 0 100 44">${colors.map((c, i) => `<path d="M${20 + i * 30} 2V42" stroke="${c}" stroke-width="${3 + i * 2}"/><circle cx="${20 + i * 30}" cy="${12 + i * 10}" r="4" fill="currentColor"/>`).join("")}</svg>`;
  return `<svg viewBox="0 0 100 44">${colors.map((c, i) => `<path d="M${10 + i * 7} ${8 + i * 14}H45 M55 ${8 + i * 14}H${90 - i * 7}" stroke="${c}" stroke-width="8"/>`).join("")}</svg>`;
}
function settingsHTML() {
  const p = formDraft || live.preferences;
  return `<section class="settings-panel"><div class="reading-head"><h2>${t("视图", "Views")}</h2><button id="settings-close">${t("完成", "Done")}</button></div><div class="form-gallery" role="radiogroup" aria-label="${t("复盘视图", "Review view")}">${forms.map(([id, cn, en, desc, enDesc]) => `<button id="style-${id}" role="radio" aria-checked="${form() === id}" tabindex="${form() === id ? 0 : -1}" data-style="${id}">${sketch(id)}<strong>${zh ? cn : en}</strong><span>${zh ? desc : enDesc}</span></button>`).join("")}</div><form id="preferences"><h3>${t("复盘节奏", "Review rhythm")}</h3><label class="setting">${t("自动复盘", "Automatic review")}<input type="checkbox" name="enabled" ${p.enabled ? "checked" : ""}></label><label class="setting">${t("回看范围", "Look back")}<select name="horizon_days">${[7, 14, 30, 60, 90].map((n) => `<option value="${n}" ${n === p.horizon_days ? "selected" : ""}>${n} ${t("天", "days")}</option>`).join("")}</select></label>${[
    [
      "window_seconds",
      t("新知识合并窗口（分钟）", "Batch window (minutes)"),
      30,
      86400,
    ],
    [
      "min_interval_seconds",
      t("最短复盘间隔（分钟）", "Minimum review interval (minutes)"),
      30,
      86400,
    ],
    [
      "idle_seconds",
      t("安静时复盘（小时）", "Quiet review interval (hours)"),
      300,
      604800,
    ],
    ["threshold", t("新版本触发阈值", "Changed-version threshold"), 1, 1000],
  ]
    .map(([key, label, min, max]) => {
      const scale =
        key === "idle_seconds" ? 3600 : key.endsWith("seconds") ? 60 : 1;
      return `<label class="setting">${label}<input name="${key}" type="number" min="${min / scale}" max="${max / scale}" step="any" value="${p[key] / scale}" data-scale="${scale}" required></label>`;
    })
    .join(
      "",
    )}<p class="quiet-copy">${t("没有新材料时，仍按安静间隔复盘。", "Quiet reviews run even when no new material arrives.")}</p><button type="submit">${t("保存复盘设置", "Save review settings")}</button></form></section>`;
}
function controlsHTML() {
  const ordered = [...history].sort((a, b) => a.id - b.id),
    index =
      selected === null
        ? ordered.length
        : ordered.findIndex((f) => f.id === selected);
  return `<footer class="time-machine"><p id="connection-notice" role="status" hidden></p><div class="time-caption"><button id="previous" aria-label="${t("上一轮复盘", "Previous review")}" ${index <= 0 ? "disabled" : ""}>←</button><button id="play" ${ordered.length < 2 ? "disabled" : ""}>${playing ? t("暂停", "Pause") : t("回放", "Play")}</button><button id="next" aria-label="${t("下一轮复盘", "Next review")}" ${selected === null ? "disabled" : ""}>→</button><span><b>${t("已保存的复盘", "Saved reviews")}</b> · ${selected === null ? t(`最新 · ${ordered.length} 轮`, `Latest · ${ordered.length} reviews`) : `${Math.max(0, index) + 1}/${ordered.length} · ${date(frame.at)}`}</span><button id="latest" ${selected === null ? "disabled" : ""}>${t("回到现在", "Back to now")}</button><button id="earlier" ${!ordered.length || ordered[0].id === 1 ? "disabled" : ""}>${t("更早", "Earlier")}</button></div><label class="sr-only" for="timeline">${t("实际复盘的时光机", "Time machine of saved reviews")}</label><input id="timeline" type="range" min="0" max="${ordered.length}" value="${index}" aria-valuetext="${selected === null ? t("最新复盘", "Latest review") : date(frame.at)}" ${!ordered.length ? "disabled" : ""}></footer>`;
}
function renderConnectionNotice() {
  const notice = document.querySelector("#connection-notice");
  if (!notice) return;
  notice.textContent = connectionNotice;
  notice.hidden = !connectionNotice;
}
function render() {
  if (!live || !current()?.state) return;
  const focused = document.activeElement?.id;
  disposeVisual?.();
  disposeVisual = null;
  dirtyRender = false;
  const f = form(),
    itemLayer = layer(),
    landscape = current().landscape;
  const period =
    landscape?.since && landscape?.until
      ? `${landscape.since.slice(5)}—${landscape.until.slice(5)}`
      : "";
  const firstReview = selected === null && !live.frames.length && !current().at && !itemLayer.items.length;
  const days = landscape?.days?.length;
  const measure = firstReview ? "" : f === "river"
    ? (days ? `${days} ${t("天", "days")}` : "")
    : `${itemLayer.used} / ${itemLayer.budget} · ${t("留白", "free")} ${itemLayer.budget - itemLayer.used}`;
  root.innerHTML = `<header class="board-header"><div class="brand"><h1>Fold</h1><span>${esc(live.library)}</span></div><div class="header-actions"><span class="review-age">${current().at ? `<time datetime="${esc(current().at)}">${date(current().at)}</time>` : t("尚无复盘", "No reviews yet")}</span><button id="settings" aria-expanded="${settingsOpen}">${t("设置", "Settings")}</button></div></header>${settingsOpen ? settingsHTML() : ""}
 <div class="view-tools"><label class="view-select"><span class="sr-only">${t("复盘视图", "Review view")}</span><select id="view">${forms.map(([id, cn, en]) => `<option value="${id}" ${id === f ? "selected" : ""}>${zh ? cn : en}</option>`).join("")}</select></label><span class="view-period">${f === "river" && period ? t("来源日期 ", "Source dates ") + esc(period) : ""}</span>${measure ? `<span class="view-measure">${measure}</span>` : ""}</div>
 ${message ? `<p class="notice" role="status">${esc(message)}</p>` : ""}${live.status.error ? `<p class="notice">${esc(live.status.error)}</p>` : ""}${selected !== null ? `<p class="historical-mark">${t("历史复盘", "Past review")} · ${date(frame.at)}</p>` : ""}
 ${path.length ? `<nav class="zoom-path"><button id="zoom-out">← ${t("上一级", "Back")}</button><span>${path.map((id) => esc(flatten(current().state.root).find((i) => i.id === id)?.title || id)).join(" / ")}</span></nav>` : ""}
 <div id="visual" class="visual-surface" data-form="${f}">${firstReview ? `<section class="visual-empty"><h2>${t("等待首次复盘", "Waiting for the first review")}</h2><p>${t("首轮复盘保存后，可以在这里查看主题、份额和依据。", "Themes, shares and their evidence appear here once the first review is saved.")}</p></section>` : ""}</div><div id="reader" tabindex="-1">${firstReview ? "" : readerHTML()}</div>
 <div class="review-status"><span>${live.status.running ? t("复盘中…", "Reviewing…") : live.worker_alive ? (live.preferences.enabled ? t("自动复盘已开启", "Automatic review on") : t("自动复盘已关闭", "Automatic review off")) : t("复盘进程未连接", "Review worker disconnected")}</span><button id="review" ${pending || live.status.running ? "disabled" : ""}>${firstReview ? t("发起首次复盘", "Request first review") : t("重新复盘", "Review again")}</button></div>${controlsHTML()}`;
  disposeVisual = firstReview ? null :
    mountVisual(
      document.querySelector("#visual"),
      {
        form: f,
        tenant: live.tenant,
        state: current().state,
        landscape: current().landscape,
        history: cutoffHistory(),
        path,
        selected: frameId(),
        t,
      },
      {
        select: (value, trigger) => openReader(value, trigger),
        frame: (id) => { stop(); void choose(id); },
      },
    ) || null;
  renderConnectionNotice();
  wire();
  markSelection();
  if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
  root.setAttribute("aria-busy", "false");
  lastPaint = paintKey(live);
}
const readerAttributes = ["data-item", "data-minor", "data-project", "data-ref", "data-pick"];
function openReader(next, trigger) {
  const attribute = readerAttributes.find((name) => trigger?.hasAttribute(name));
  const selector = attribute && `[${attribute}="${CSS.escape(trigger.getAttribute(attribute))}"]`;
  next.returnTo = trigger?.closest("#reader") ? reader : null;
  next.trigger = selector && { selector, index: [...root.querySelectorAll(selector)].indexOf(trigger) };
  reader = next;
  renderReader(true);
}
function closeReader() {
  const trigger = reader?.trigger;
  reader = reader?.returnTo ?? null;
  renderReader();
  const target = trigger && root.querySelectorAll(trigger.selector)[trigger.index];
  (target || document.querySelector("#view"))?.focus();
}
function markSelection() {
  const selectedTheme = reader?.kind === "evidence" ? reader.returnTo : reader;
  for (const el of root.querySelectorAll("#visual [data-item], #visual [data-project], #visual [data-minor]")) {
    const active = selectedTheme?.kind === "minor" ? el.hasAttribute("data-minor") :
      selectedTheme?.id != null && (el.dataset.item === selectedTheme.id || el.dataset.project === selectedTheme.id);
    el.setAttribute("aria-pressed", String(active));
  }
}
function renderReader(moveFocus = false) {
  const panel = document.querySelector("#reader");
  panel.innerHTML = readerHTML();
  wireReader();
  markSelection();
  if (moveFocus) {
    panel.focus({ preventScroll: true });
    panel.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }
}
function wireReader() {
  root.querySelectorAll("[data-close-reader]").forEach((b) => b.onclick = closeReader);
  root.querySelectorAll("[data-pick]").forEach((b) =>
    b.onclick = () => openReader({ kind: "item", id: b.dataset.pick }, b),
  );
  root.querySelectorAll("[data-zoom]").forEach(
    (b) =>
      (b.onclick = () => {
        const nextPath = ancestry(current().state.root, b.dataset.zoom);
        if (!nextPath) return;
        path = nextPath;
        reader = null;
        render();
      }),
  );
  root.querySelectorAll("[data-ref]").forEach(
    (b) =>
      (b.onclick = async () => {
        const evidence = { kind: "evidence", ref: b.dataset.ref, text: null };
        openReader(evidence, b);
        try {
          const value = await api(
            "/evidence?ref=" + encodeURIComponent(b.dataset.ref),
          );
          if (reader === evidence) {
            reader.text = value.text;
            root.querySelector(".source-text").textContent = reader.text;
          }
        } catch (e) {
          if (reader === evidence) {
            reader.text = String(e);
            root.querySelector(".source-text").textContent = reader.text;
          }
        }
      }),
  );
  const note = root.querySelector("#theme-note");
  if (note) {
    note.querySelector("textarea").oninput = (e) => {
      drafts.set(note.dataset.item, e.target.value);
      noteFeedback = null;
      note.querySelector("#note-feedback").textContent = "";
    };
    note.onsubmit = (e) => {
      e.preventDefault();
      const item = note.dataset.item,
        text = note.querySelector("textarea").value.trim();
      if (!text || pending) return;
      let request = noteRequests.get(item);
      if (request?.text !== text) {
        request = {
          item,
          text,
          event_seq: live.state.last_event_seq,
          batch_id: "note-" + crypto.randomUUID(),
        };
        noteRequests.set(item, request);
      }
      note.querySelector("button[type=submit]").disabled = true;
      note.querySelector("#note-feedback").textContent = t("正在保存…", "Saving…");
      void action(async () => {
        await api("/annotations", {
          method: "POST",
          body: JSON.stringify(request),
        });
        if (drafts.get(item)?.trim() === text) drafts.delete(item);
        noteRequests.delete(item);
        noteFeedback = { item, text: t("批注已保存。", "Note saved.") };
        await refresh(true);
      }, (error) => { noteFeedback = { item, text: String(error) }; });
    };
  }
}
function readPreferences(form) {
  const d = new FormData(form),
    value = {
      enabled: d.has("enabled"),
      horizon_days: Number(d.get("horizon_days")),
    };
  for (const input of form.querySelectorAll("input[data-scale]"))
    value[input.name] = Math.round(
      Number(input.value) * Number(input.dataset.scale),
    );
  return value;
}
function wire() {
  const setForm = (value) =>
    action(async () => {
      await api("/preferences", {
        method: "PATCH",
        body: JSON.stringify({ board: value }),
      });
      path = [];
      reader = null;
      await refresh(true);
    });
  document.querySelector("#view").onchange = (e) =>
    void setForm(e.target.value);
  const styles = [...document.querySelectorAll("[data-style]")];
  styles.forEach((button, index) => {
    button.onclick = () => {
      if (button.dataset.style !== form()) void setForm(button.dataset.style);
    };
    button.onkeydown = (event) => {
      const offsets = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
      if (!(event.key in offsets)) return;
      event.preventDefault();
      if (pending) return;
      const next = styles[(index + offsets[event.key] + styles.length) % styles.length];
      next.focus();
      next.click();
    };
  });
  document.querySelector("#settings").onclick = () => {
    settingsOpen = !settingsOpen;
    if (!settingsOpen) formDraft = null;
    render();
    if (settingsOpen) document.querySelector("#settings-close")?.focus();
  };
  document.querySelector("#settings-close")?.addEventListener("click", () => {
    settingsOpen = false;
    formDraft = null;
    render();
    document.querySelector("#settings")?.focus();
  });
  document.querySelector("#preferences")?.addEventListener("input", (e) => {
    formDraft = { ...live.preferences, ...readPreferences(e.currentTarget) };
  });
  document.querySelector("#preferences")?.addEventListener("submit", (e) => {
    e.preventDefault();
    void action(async () => {
      await api("/preferences", {
        method: "PATCH",
        body: JSON.stringify(readPreferences(e.target)),
      });
      formDraft = null;
      message = t(
        "复盘设置已保存。回看范围在下一轮复盘生效。",
        "Saved. The look-back range applies to the next review.",
      );
      await refresh(true);
    });
  });
  document.querySelector("#zoom-out")?.addEventListener("click", zoomOut);
  document.querySelector("#review").onclick = () =>
    void action(async () => {
      await api("/review", { method: "POST" });
      message = t(
        "已排队，将在下个可用时段复盘。",
        "Queued for the next available review slot.",
      );
    });
  const ordered = [...history].sort((a, b) => a.id - b.id),
    index =
      selected === null
        ? ordered.length
        : ordered.findIndex((f) => f.id === selected);
  document.querySelector("#previous").onclick = () => {
    stop();
    void choose(ordered[Math.max(0, index - 1)]?.id ?? null);
  };
  document.querySelector("#next").onclick = () => {
    stop();
    void choose(ordered[index + 1]?.id ?? null);
  };
  document.querySelector("#latest").onclick = () => {
    stop();
    void choose(null);
  };
  document.querySelector("#timeline").onchange = (e) => {
    stop();
    void choose(ordered[Number(e.target.value)]?.id ?? null);
  };
  document.querySelector("#play").onclick = () => {
    if (playing) {
      stop();
      render();
      return;
    }
    let n = index >= ordered.length - 1 ? 0 : index;
    playing = setInterval(() => {
      n++;
      if (n >= ordered.length) {
        stop();
        void choose(null);
      } else void choose(ordered[n].id);
    }, 2200);
    render();
    void choose(ordered[n]?.id ?? null);
  };
  document.querySelector("#earlier").onclick = () =>
    void action(async () => {
      const older = await api(
        "/history?before=" + Math.min(...history.map((f) => f.id)),
      );
      history = [
        ...new Map([...history, ...older].map((f) => [f.id, f])).values(),
      ];
    });
  wireReader();
}
function stop() {
  ++requestVersion;
  clearInterval(playing);
  playing = null;
}
async function choose(id) {
  const token = ++requestVersion;
  try {
    const next = id === null ? null : await api("/frames/" + id);
    if (token !== requestVersion) return;
    selected = id;
    frame = next;
    reader = null;
    render();
  } catch (e) {
    if (token !== requestVersion) return;
    stop();
    message = String(e);
    render();
  }
}
async function action(operation, onError) {
  if (pending) return;
  pending = true;
  ++refreshVersion;
  try {
    await operation();
  } catch (e) {
    if (onError) onError(e);
    else message = String(e);
    if (e.status === 409) {
      noteRequests.clear();
      await refresh(true).catch(() => {});
    }
  } finally {
    pending = false;
    render();
  }
}
function paintKey(data) {
  return JSON.stringify([
    data.state.last_event_seq,
    data.frames[0]?.id,
    data.preferences,
    data.status.running,
    data.status.error,
    data.worker_alive,
  ]);
}
async function refresh(force = false) {
  const version = ++refreshVersion;
  const next = await api("/state");
  if (version !== refreshVersion) return;
  if (!live || next.frames[0]?.id !== live.frames[0]?.id) {
    const newest = Math.max(0, ...history.map((f) => f.id));
    let page = await api("/history");
    const rows = [...page];
    while (newest && page.length && Math.min(...page.map((f) => f.id)) > newest) {
      page = await api("/history?before=" + Math.min(...page.map((f) => f.id)));
      rows.push(...page);
    }
    if (version !== refreshVersion) return;
    history = [
      ...new Map([...history, ...rows].map((f) => [f.id, f])).values(),
    ];
  }
  live = next;
  connectionNotice = "";
  renderConnectionNotice();
  if (force || lastPaint !== paintKey(next) || dirtyRender) {
    if (
      !force &&
      (document.activeElement?.matches("textarea,input,select") || formDraft)
    ) {
      dirtyRender = true;
      return;
    }
    render();
  }
}
let resizing;
window.addEventListener("resize", () => {
  clearTimeout(resizing);
  resizing = setTimeout(() => {
    if (live) render();
  }, 120);
});
root.addEventListener("focusout", () =>
  setTimeout(() => {
    if (dirtyRender) poll();
  }, 0),
);
window.addEventListener("keydown", (e) => {
  if (
    e.isComposing || e.keyCode === 229 || e.defaultPrevented ||
    e.target.closest(
      "input,textarea,select,button,[role=button],[role=radio]",
    ) ||
    e.metaKey ||
    e.ctrlKey ||
    e.altKey
  )
    return;
  if (e.key === "ArrowLeft") {
    e.preventDefault();
    document.querySelector("#previous")?.click();
  }
  if (e.key === "ArrowRight") {
    e.preventDefault();
    document.querySelector("#next")?.click();
  }
  if (e.key === " ") {
    e.preventDefault();
    document.querySelector("#play")?.click();
  }

});
refresh().catch((e) => {
  root.setAttribute("aria-busy", "false");
  root.innerHTML = `<div class="visual-empty"><h1>${t("暂时无法读取复盘", "Review unavailable")}</h1><p>${esc(String(e))}</p><button id="retry">${t("重试", "Retry")}</button></div>`;
  document.querySelector("#retry").onclick = () => location.reload();
});
function poll() {
  const version = refreshVersion + 1;
  void refresh().catch(() => {
    if (version !== refreshVersion) return;
    connectionNotice = t("连接中断，保留当前复盘。", "Connection lost; keeping this review.");
    renderConnectionNotice();
  });
}
setInterval(() => {
  if (!document.hidden && !pending) poll();
}, 10000);
window.addEventListener("keydown", (event) => {
  if (event.isComposing || event.defaultPrevented || event.keyCode === 229) return;
  const dismiss = event.key === "Escape";
  if (dismiss && (settingsOpen || reader || path.length)) {
    event.preventDefault();
    if (settingsOpen) document.querySelector("#settings-close")?.click();
    else if (reader) closeReader();
    else zoomOut();
    return;
  }
  if (params.get("embed") !== "tray" || window.parent === window) return;
  const search = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k";
  if (search || dismiss) {
    event.preventDefault();
    window.parent.postMessage({ type: "pkc:tray-shortcut", key: search ? "search" : "dismiss" }, "*");
  }
});
window.addEventListener("pagehide", () => {
  stop();
  disposeVisual?.();
});
