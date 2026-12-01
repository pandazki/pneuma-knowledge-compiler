import { mountVisual, forms, color } from "./visuals.js";
import { settingsHTML, wireSettings } from "./preferences.js";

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
    year: "numeric",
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

const TRANSPORT = {
  previous: '<path d="m11 5-5 5 5 5"/>',
  next: '<path d="m9 5 5 5-5 5"/>',
  play: '<path d="m7 4 9 6-9 6z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M7 5v10m6-10v10" stroke-width="2"/>',
  settings: '<path d="M4 5h12M4 10h12M4 15h12M7 3v4m6 1v4m-5 1v4"/>',
  review: '<path d="M15.5 6.5a6 6 0 1 0 .3 6.5M16 3.5v4.2h-4.2"/>',
  history: '<path d="M3.5 8a6.5 6.5 0 1 1 .4 5M3 4v4.5h4.5M10 6v4l2.5 1.5"/>',
  arrow: '<path d="M5 15 15 5M7 5h8v8"/>',
  back: '<path d="M16 10H4m0 0 5-5m-5 5 5 5"/>',
};
const transportIcon = (name) => `<svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${TRANSPORT[name]}</svg>`;
const activeChart = () => root.querySelector("#view [aria-checked='true']");
const chartNames = {
  space: ["版图", "Atlas"],
  river: ["河流", "River"],
  drops: ["液滴", "Field"],
  mosaic: ["方阵", "Mosaics"],
  lineage: ["脉络", "Threads"],
  yield: ["增减", "Shares"],
};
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
  (root.querySelector(`#visual [data-item="${CSS.escape(id)}"]`) || activeChart())?.focus();
}
function frameId() {
  return selected ?? Math.max(0, ...history.map((f) => f.id));
}
function cutoffHistory() {
  const end = selected === null ? Infinity : selected;
  return history.filter((f) => f.id <= end).sort((a, b) => a.id - b.id);
}

function refsHTML(refs, numbering = Array.from(new Set(refs || []))) {
  return (refs || []).map((ref) => {
    const number = numbering.indexOf(ref) + 1;
    return `<button class="evidence-ref" type="button" data-ref="${esc(ref)}" title="${esc(ref)}">
      <span>${t("依据", "Evidence")}</span><span class="reference-number">[${number}]</span>${transportIcon("arrow")}
    </button>`;
  }).join("");
}

function summaryHTML(text) {
  // A long reflection keeps its complete text. Only its opening sentence takes display type.
  const limit = zh ? 80 : 180;
  if (text.length <= limit) return `<p class="summary-lead">${esc(text)}</p>`;
  if (typeof Intl.Segmenter !== "function") return `<p class="summary-prose">${esc(text)}</p>`;
  const sentences = new Intl.Segmenter(zh ? "zh" : "en", { granularity: "sentence" }).segment(text);
  const opener = sentences[Symbol.iterator]().next().value?.segment ?? "";
  if (!opener.trim() || opener.length > limit || opener.length >= text.length) {
    return `<p class="summary-prose">${esc(text)}</p>`;
  }
  return `<p class="summary-prose"><span class="summary-lead">${esc(opener)}</span>${esc(text.slice(opener.length))}</p>`;
}

function reflectionHTML() {
  const value = current()?.reflection || {};
  const sections = Object.entries(names).filter(([key]) => value[key]?.text);
  const numbering = Array.from(new Set(sections.flatMap(([key]) => value[key].refs || [])));
  const content = sections.map(([key, name]) => {
    const section = value[key];
    return `<section class="reflection-section" data-reflection="${key}">
      <h3${key === "summary" ? ' class="sr-only"' : ""}>${name}</h3>
      ${key === "summary" ? summaryHTML(section.text) : `<p>${esc(section.text)}</p>`}
      ${section.refs?.length ? `<div class="evidence-links">${refsHTML(section.refs, numbering)}</div>` : ""}
    </section>`;
  }).join("");
  return `<div class="reflection-reading">${content ||
    `<p class="empty-copy">${t("本轮没有复盘正文。", "No written reflection in this review.")}</p>`}</div>`;
}
function readerHTML() {
  if (!reader) return reflectionHTML();
  const back = `<button type="button" data-close-reader>${transportIcon("back")}${t("返回", "Back")}</button>`;
  if (reader.kind === "evidence")
    return `<section class="reading"><div class="reading-head"><h2>${t("依据", "Evidence")}</h2>${back}</div><pre class="source-text" dir="auto">${esc(reader.text ?? t("正在读取…", "Loading…"))}</pre><p class="source-address" dir="auto">${esc(reader.ref)}</p></section>`;
  if (reader.kind === "minor")
    return `<section class="reading"><div class="reading-head"><h2>${t("低份额的支线", "Quieter threads")}</h2>${back}</div>${reader.items.map((i) => `<button class="supporting-thread" data-pick="${esc(i.id)}"><i style="background:${color(i.id)}"></i><span>${esc(i.title)}</span><b>${i.share}</b></button>`).join("")}</section>`;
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
    return `<section class="reading"><div class="reading-head"><h2 style="--identity:${color(reader.id)}">${esc(project?.name || t("其余项目", "Other projects"))}</h2>${back}</div><p class="project-observation">${active.length} ${t("个日期留下参与记录", "days with recorded involvement")} · ${total} ${t("条 Owner 发言", "Owner turns")}</p>${reflectionHTML()}</section>`;
  }
  const activeItem = flatten(current().state.root).find((i) => i.id === reader.id);
  const item = activeItem ||
    cutoffHistory()
      .flatMap((f) => flatten(f.state.root))
      .reverse()
      .find((i) => i.id === reader.id);
  if (!item) return "";
  const notes = current().state.annotations.filter((n) => n.item === item.id);
  return `<section class="reading"><div class="reading-head"><span class="theme-marker" style="--identity:${color(item.id)}"></span><h2>${esc(item.title)}</h2>${back}</div><p class="theme-summary">${esc(item.summary)}</p><p class="quiet-copy">${esc(item.reason)}</p><div class="evidence-links">${refsHTML((item.sources || []).map((s) => s.ref))}</div>${activeItem?.children?.items.length ? `<div class="supporting"><div class="reading-head"><h3>${t("相关主题", "Related themes")}</h3><button data-zoom="${esc(item.id)}">${t("下钻布局", "Zoom in")} ${transportIcon("arrow")}</button></div>${item.children.items.map((i) => `<button class="supporting-thread" data-pick="${esc(i.id)}"><i style="background:${color(i.id)}"></i><span>${esc(i.title)}</span><b>${i.share}</b></button>`).join("")}</div>` : ""}${notes.map((n) => `<p class="saved-note">${esc(n.text)} <small>${n.status === "saved" ? t("待下次复盘", "For the next review") : t("已纳入复盘", "Acknowledged")}</small></p>`).join("")}${selected === null && activeItem ? `<form id="theme-note" data-item="${esc(item.id)}"><label for="note-text">${t("批注", "Note")}</label><textarea aria-describedby="note-hint" id="note-text" maxlength="4000" required>${esc(drafts.get(item.id) || "")}</textarea><p class="note-hint" id="note-hint">${t("批注会留给下一轮复盘。", "This note is for the next review.")}</p><button type="submit">${t("保存批注", "Save note")}</button><span class="note-feedback" role="status" id="note-feedback">${noteFeedback?.item === item.id ? esc(noteFeedback.text) : ""}</span></form>` : `<p class="quiet-copy">${t("历史记录，只读。", "Read-only historical record.")}</p>`}</section>`;
}
function chartTools(view) {
  return `<div id="view" class="chart-options" role="radiogroup" aria-label="${t("复盘视图", "Review view")}">
    ${forms.map(([id, cn, en]) => `<button type="button" id="chart-${id}" data-chart="${id}" role="radio" aria-checked="${id === view}" tabindex="${id === view ? 0 : -1}" title="${esc(zh ? cn : en)}"><span>${t(...chartNames[id])}</span></button>`).join("")}
  </div>`;
}

function framePosition() {
  const ordered = [...history].sort((a, b) => a.id - b.id);
  return {
    ordered,
    index: selected === null ? ordered.length : ordered.findIndex((row) => row.id === selected),
  };
}

function controlsHTML() {
  const { ordered, index } = framePosition();
  const total = ordered.length;
  const lastAt = frame?.at ? date(frame.at) : "";
  const caption = selected === null
    ? t(`最新 · ${total} 轮`, `Latest · ${total} ${total === 1 ? "review" : "reviews"}`)
    : `${Math.max(0, index) + 1}/${total} · ${lastAt}`;
  return `<footer id="review-history" class="time-machine" ${total ? "" : "hidden"} aria-label="${t("复盘历史", "Review history")}">
    <div class="time-label">
      <strong>${t("复盘历史", "Review history")}</strong>
      <span>${caption}</span>
    </div>
    <div class="time-controls" aria-label="${t("历史播放", "History playback")}">
      <button type="button" id="previous" aria-label="${t("上一轮复盘", "Previous review")}" ${index <= 0 ? "disabled" : ""}>${transportIcon("previous")}</button>
      <button type="button" id="play" aria-label="${playing ? t("暂停回放", "Pause playback") : t("回放复盘", "Play reviews")}" ${total < 2 ? "disabled" : ""}>${transportIcon(playing ? "pause" : "play")}</button>
      <button type="button" id="next" aria-label="${t("下一轮复盘", "Next review")}" ${selected === null ? "disabled" : ""}>${transportIcon("next")}</button>
    </div>
    <div class="time-slider">
      ${total > 0 && total <= 48 ? `<div class="time-ticks" aria-hidden="true">${"<i></i>".repeat(total + 1)}</div>` : ""}
      <label class="sr-only" for="timeline">${t("实际复盘的时光机", "Time machine of saved reviews")}</label>
      <input id="timeline" type="range" min="0" max="${total}" value="${index}" style="--history-progress:${total ? Math.max(0, index) / total * 100 : 0}%" aria-valuetext="${selected === null ? t("最新复盘", "Latest review") : esc(lastAt)}" ${total ? "" : "disabled"}>
    </div>
    <div class="time-actions">
      <button type="button" id="earlier" ${!total || ordered[0].id === 1 || pending ? "disabled" : ""}>${t("更早", "Earlier")}</button>
      <button type="button" id="latest" ${selected === null ? "disabled" : ""}>${t("回到现在", "Back to now")}</button>
    </div>
  </footer>`;
}
function renderConnectionNotice() {
  const notice = document.querySelector("#connection-notice");
  if (!notice) return;
  notice.textContent = connectionNotice;
  notice.hidden = !connectionNotice;
}
function render() {
  if (!live || !current()?.state) return;
  const active = document.activeElement;
  const focused = active?.id;
  const selection = typeof active?.selectionStart === "number"
    ? [active.selectionStart, active.selectionEnd]
    : null;
  const settingsScroll = root.querySelector(".fold-settings-content")?.scrollTop;
  disposeVisual?.();
  disposeVisual = null;
  dirtyRender = false;
  const f = form();
  const itemLayer = layer();
  const { landscape, at } = current();
  const firstReview = selected === null && !live.frames.length && !at && !itemLayer.items.length;
  const activeView = forms.find(([id]) => id === f);
  const period = landscape?.since && landscape?.until
    ? `${landscape.since.slice(5)}–${landscape.until.slice(5)}` : "";
  const status = live.status.running ? t("正在复盘", "Reviewing")
    : !live.worker_alive ? t("复盘进程未连接", "Review worker disconnected")
    : live.preferences.enabled ? t("自动复盘已开启", "Automatic review on")
    : t("自动复盘已关闭", "Automatic review off");
  const compactStatus = live.status.running ? t("复盘中", "Reviewing")
    : !live.worker_alive ? t("复盘进程离线", "Worker offline")
    : live.preferences.enabled ? t("自动复盘", "Auto on") : t("手动复盘", "Auto off");
  const reviewButton = `<button type="button" id="review" ${pending || live.status.running ? "disabled" : ""}>
    ${transportIcon("review")} ${firstReview ? t("发起首次复盘", "Request first review") : t("重新复盘", "Review again")}
  </button>`;
  root.innerHTML = `<header class="board-header">
    <div class="brand">
      <svg class="fold-mark" viewBox="0 0 50 52" aria-hidden="true">
        <path class="fold-front" d="M2 15 25 3 25 36 2 49Z"/>
        <path class="fold-back" d="M25 3 48 15 48 48 25 36Z"/>
        <path class="fold-edge" d="M2 15 25 24 25 36 2 49Z"/>
        <path class="fold-front" d="m25 24 23-9-12 17-11 4Z"/>
      </svg>
      <h1>Fold</h1>
    </div>
    <span class="library-name" dir="auto">${esc(live.library)}</span>
    <button type="button" id="settings" aria-haspopup="dialog" aria-expanded="${settingsOpen}">
      ${transportIcon("settings")} ${t("设置", "Settings")}
    </button>
  </header>
  <div class="board-body">
    <div class="review-bar">
      <div class="review-date">
        <span class="review-plane ${selected === null ? "" : "is-past"}">${firstReview ? t("首次复盘", "First review") : selected === null ? t("最新复盘", "Latest review") : t("历史复盘", "Past review")}</span>
        ${at ? `<time datetime="${esc(at)}">${date(at)}</time>` : ""}
        ${history.length ? `<button class="history-jump" type="button" id="history-jump" aria-label="${t("查看复盘历史", "Go to review history")}" title="${t("查看复盘历史", "Go to review history")}">${transportIcon("history")}</button>` : ""}
      </div>
      <div class="review-status">
        <span class="review-state" data-state="${live.status.running ? "running" : live.worker_alive ? "ready" : "unavailable"}"><span class="status-full">${status}</span><span class="status-compact">${compactStatus}</span></span>
        ${firstReview ? "" : reviewButton}
      </div>
    </div>
    <p class="notice" id="connection-notice" role="status" hidden></p>
    ${message ? `<p class="notice" role="status">${esc(message)}</p>` : ""}${live.status.error ? `<p class="notice is-error" role="alert">${esc(live.status.error)}</p>` : ""}
    ${firstReview ? `<section class="visual-empty board-empty"><h2>${t("还没有保存的复盘", "Your first reflection")}</h2><p>${t("首轮复盘保存后，可以在这里查看主题、份额和依据。", "Themes, shares and their evidence appear here once the first review is saved.")}</p>${reviewButton}</section>` : `<div class="board-workspace">
      <section class="board-reading" aria-labelledby="reflection-title">
        <h2 id="reflection-title" class="sr-only">${t("本轮复盘", "Reflection")}</h2>
        <div id="reader" tabindex="-1">${readerHTML()}</div>
      </section>
      <section class="board-visual" aria-labelledby="visual-title">
        <header class="chart-heading"><h2 id="visual-title">${esc(activeView?.[zh ? 1 : 2])}</h2></header>
        ${chartTools(f)}
        ${path.length ? `<nav class="zoom-path" aria-label="${t("主题层级", "Theme path")}"><button type="button" id="zoom-out">${transportIcon("back")} ${t("上一级", "Back")}</button><span>${path.map((id) => esc(flatten(current().state.root).find((i) => i.id === id)?.title || id)).join(" / ")}</span></nav>` : ""}
        ${f === "river" && period ? `<p class="chart-period">${t("来源日期", "Source dates")} · ${esc(period)}</p>` : ""}
        <div id="visual" class="visual-surface" data-form="${f}"></div>
      </section>
    </div>`}
    ${controlsHTML()}
  </div>
  ${settingsOpen ? settingsHTML({ preferences: live.preferences, draft: formDraft, view: f, forms, t, zh, esc, pending }) : ""}`;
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
  const settingsContent = root.querySelector(".fold-settings-content");
  if (settingsContent && settingsScroll != null) settingsContent.scrollTop = settingsScroll;
  if (focused) {
    const nextFocus = document.getElementById(focused);
    nextFocus?.focus({ preventScroll: true });
    if (selection) nextFocus?.setSelectionRange?.(...selection);
  }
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
  (target || activeChart())?.focus();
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
  if (!panel) return;
  panel.innerHTML = readerHTML();
  wireReader();
  markSelection();
  if (moveFocus) {
    panel.focus({ preventScroll: true });
    const top = panel.getBoundingClientRect().top;
    if (top < 0 || top > document.documentElement.clientHeight - 80) {
      panel.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    }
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
function closeSettings() {
  settingsOpen = false;
  formDraft = null;
  render();
  document.querySelector("#settings")?.focus();
}

function setBoard(value) {
  if (value === form()) return;
  void action(async () => {
    await api("/preferences", {
      method: "PATCH",
      body: JSON.stringify({ board: value }),
    });
    path = [];
    reader = null;
    await refresh();
  });
}

function wire() {
  const charts = [...root.querySelectorAll("[data-chart]")];
  charts.forEach((button, index) => {
    button.onclick = () => setBoard(button.dataset.chart);
    button.onkeydown = (event) => {
      const offsets = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
      let next;
      if (event.key === "Home") next = 0;
      else if (event.key === "End") next = charts.length - 1;
      else if (Object.hasOwn(offsets, event.key)) next = (index + offsets[event.key] + charts.length) % charts.length;
      else return;
      event.preventDefault();
      if (pending) return;
      charts[next].focus();
      setBoard(charts[next].dataset.chart);
    };
  });
  document.querySelector("#settings").onclick = () => {
    settingsOpen = true;
    render();
  };
  if (settingsOpen) wireSettings({
    root,
    preferences: live.preferences,
    draft: formDraft,
    setDraft: (next) => { formDraft = next; },
    setView: setBoard,
    close: closeSettings,
    save: (values) => void action(async () => {
      await api("/preferences", { method: "PATCH", body: JSON.stringify(values) });
      formDraft = null;
      message = t(
        "复盘设置已保存。回看范围在下一轮复盘生效。",
        "Saved. The look-back range applies to the next review.",
      );
      await refresh();
      closeSettings();
    }),
    t,
  });
  document.querySelector("#history-jump")?.addEventListener("click", () => {
    const control = document.querySelector("#timeline");
    control?.focus({ preventScroll: true });
    control?.scrollIntoView({ block: "center" });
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
  const { ordered, index } = framePosition();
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
  const timeline = document.querySelector("#timeline");
  timeline.oninput = (event) => {
    const value = Number(event.target.value);
    timeline.style.setProperty("--history-progress", `${ordered.length ? value / ordered.length * 100 : 0}%`);
    timeline.setAttribute("aria-valuetext", ordered[value]?.at ? date(ordered[value].at) : t("最新复盘", "Latest review"));
  };
  timeline.onchange = (event) => {
    stop();
    void choose(ordered[Number(event.target.value)]?.id ?? null);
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
      !force && lastPaint &&
      (settingsOpen || document.activeElement?.matches("textarea,input") || formDraft)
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
    settingsOpen || e.isComposing || e.keyCode === 229 || e.defaultPrevented ||
    e.target?.closest?.(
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
    if (settingsOpen) closeSettings();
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
