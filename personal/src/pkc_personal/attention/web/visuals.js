import { createRenderer, solveLayout } from "./drop-field.js";

const LEGACY_PALETTE = [
  "#7b79de", "#649bcf", "#54aa98", "#e4a579", "#aa85c8",
  "#659eba", "#cf8399", "#7fa85e", "#cbaa60", "#778dcc",
];
const PALETTE = [
  "#857783", "#5d7490", "#667961", "#b68b63", "#896c6c",
  "#516e70", "#a9805f", "#7b8057", "#a39664", "#837e6c",
];
const rgb = (hex) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const identityColors = new Map();
const hash = (id) => {
  let n = 2166136261;
  for (const c of id) {
    n ^= c.charCodeAt(0);
    n = Math.imul(n, 16777619);
  }
  return n >>> 0;
};
export const color = (id) =>
  identityColors.get(id) || PALETTE[hash(id) % PALETTE.length];
function prepareColors(ctx) {
  const key = "fold-colors-v2:" + ctx.tenant;
  identityColors.clear();
  try {
    for (const [id, value] of Object.entries(
      JSON.parse(localStorage.getItem(key) || "{}"),
    )) {
      if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value)) continue;
      const slot = LEGACY_PALETTE.indexOf(value.toLowerCase());
      identityColors.set(id, slot === -1 ? value : PALETTE[slot]);
    }
  } catch {}
  const ids = new Set((ctx.landscape?.projects || []).map((p) => p.id));
  const visit = (layer) => {
    for (const item of layer?.items || []) {
      ids.add(item.id);
      visit(item.children);
    }
  };
  visit(ctx.state.root);
  for (const frame of ctx.history) visit(frame.state.root);
  const projects = ctx.landscape?.projects || [];
  const priority = [
    ...projects.slice(0, 8).map((p) => p.id),
    ...(projects.length > 8 ? ["__other__"] : []),
    ...projects.slice(8).map((p) => p.id),
    ...[...ids].sort(),
  ];
  const used = new Set(identityColors.values());
  const extra = (index) => {
    const hue = (index * 137.508) % 360,
      saturation = 0.26,
      light = 0.56;
    const f = (n) => {
      const k = (n + hue / 30) % 12,
        a = saturation * Math.min(light, 1 - light);
      return Math.round(
        255 * (light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))),
      )
        .toString(16)
        .padStart(2, "0");
    };
    return "#" + f(0) + f(8) + f(4);
  };
  for (const id of [...new Set(priority)]) {
    let chosen = identityColors.get(id);
    if (!chosen) {
      const start = hash(id) % PALETTE.length;
      chosen = null;
      for (let i = 0; i < PALETTE.length; i++) {
        const value = PALETTE[(start + i) % PALETTE.length];
        if (!used.has(value)) {
          chosen = value;
          break;
        }
      }
      if (!chosen) {
        let n = hash(id) % 360;
        do {
          chosen = extra(n++);
        } while (used.has(chosen));
      }
      identityColors.set(id, chosen);
    }
    used.add(chosen);
  }
  try {
    localStorage.setItem(
      key,
      JSON.stringify(Object.fromEntries(identityColors)),
    );
  } catch {}
}
const fieldHeight = () => Math.max(235, Math.min(336, innerHeight - 350));

const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const short = (s, n = 16) =>
  [...String(s)].length > n ? [...String(s)].slice(0, n - 1).join("") + "…" : s;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const freeId = "__free__";
const priorGeometry = new Map();
export const forms = [
  [
    "space",
    "空间版图",
    "Attention atlas",
    "当前主题与份额",
    "Current themes and shares",
  ],
  [
    "river",
    "时间河流",
    "Project river",
    "按日期比较项目记录",
    "Project records by source date",
  ],
  [
    "drops",
    "流动形态",
    "Living field",
    "主题份额的液滴视图",
    "Theme shares as droplets",
  ],
  [
    "mosaic",
    "轮次方阵",
    "Review mosaics",
    "并排比较历史布局",
    "Compare saved layouts",
  ],
  [
    "lineage",
    "主题脉络",
    "Thread lines",
    "主题的延续、改名与合并",
    "Continuity, renaming and merges",
  ],
  [
    "yield",
    "份额让位",
    "Give & take",
    "相邻复盘的份额增减",
    "Share changes between reviews",
  ],
];
const layerOf = (state, path) => {
  let layer = state.root;
  for (const id of path) {
    const next = layer.items.find((i) => i.id === id)?.children;
    if (!next) return { items: [], used: 0, budget: 64 };
    layer = next;
  }
  return layer;
};
const svgText = (x, y, text, extra = "") =>
  `<text x="${x}" y="${y}" ${extra}>${esc(text)}</text>`;
function bind(host, callbacks) {
  host.querySelectorAll("[data-item]").forEach((el) => {
    const act = () => callbacks.select({ kind: "item", id: el.dataset.item }, el);
    el.addEventListener("click", act);
    if (!(el instanceof HTMLButtonElement)) el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        act();
      }
    });
  });
  host.querySelectorAll("[data-project]").forEach((el) => {
    const act = () =>
      callbacks.select({ kind: "project", id: el.dataset.project }, el);
    el.addEventListener("click", act);
    if (!(el instanceof HTMLButtonElement)) el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        act();
      }
    });
  });
  host.querySelectorAll("[data-frame]").forEach((el) => {
    el.addEventListener("click", () =>
      callbacks.frame(Number(el.dataset.frame)),
    );
  });
}
function blank(host, title, body) {
  host.innerHTML = `<div class="visual-empty"><h2>${title}</h2><p>${body}</p></div>`;
}
function legend(items, t) {
  return `<div class="identity-legend">${items.map((i) => `<button data-item="${esc(i.id)}" style="--identity:${color(i.id)}"><i></i>${esc(short(i.title, 22))}</button>`).join("")}<span><i class="free-key"></i>${t("留白", "Unallocated")}</span></div>`;
}

function chartItem({ id, label, value, hint, fill, index = "", kind = "item" }) {
  const attrs = kind === "free"
    ? ""
    : kind === "minor"
      ? "data-minor"
      : `data-${kind}="${esc(id)}"`;
  const tag = kind === "free" ? "div" : "button";
  return `<${tag} ${tag === "button" ? 'type="button"' : ""} class="chart-item ${kind === "free" ? "is-free" : ""}" ${attrs} data-chart-key="${esc(id)}" style="--identity:${fill}${index ? `;--index-ink:${indexInk(fill)}` : ""}">
    <i class="chart-swatch" aria-hidden="true">${index}</i>
    <span class="chart-item-name"><strong>${esc(label)}</strong>${hint ? `<small>${esc(hint)}</small>` : ""}</span>
    <b class="chart-item-value">${esc(value)}</b>
  </${tag}>`;
}

/** The marks and their full-text controls represent the very same data. */
function connectMarks(host) {
  const groups = new Map();
  for (const el of host.querySelectorAll("[data-chart-key]")) {
    const key = el.dataset.chartKey;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(el);
  }
  const sync = () => {
    for (const elements of groups.values()) {
      const selected = elements.some((el) => el.getAttribute("aria-pressed") === "true");
      for (const el of elements) el.classList.toggle("mark-selected", selected);
    }
  };
  const observer = new MutationObserver(sync);
  observer.observe(host, { subtree: true, attributes: true, attributeFilter: ["aria-pressed"] });
  let pointed = null;
  let focused = null;
  const inspect = () => {
    const active = pointed ?? focused;
    host.toggleAttribute("data-inspecting", active != null);
    for (const [key, elements] of groups)
      for (const el of elements) el.classList.toggle("mark-inspected", active === key);
  };
  for (const [key, elements] of groups) {
    const control = elements.find((el) => el instanceof HTMLButtonElement);
    for (const el of elements) {
      el.addEventListener("pointerenter", () => { pointed = key; inspect(); });
      el.addEventListener("pointerleave", () => { pointed = null; inspect(); });
      el.addEventListener("focus", () => { focused = key; inspect(); });
      el.addEventListener("blur", () => { focused = null; inspect(); });
      if (control && el !== control) el.addEventListener("click", () => control.click());
    }
  }
  return () => observer.disconnect();
}

function indexInk(fill, shade = 1) {
  const [r, g, b] = rgb(fill).map((channel) => {
    const value = channel * shade;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
  return r * .2126 + g * .7152 + b * .0722 > .179 ? "#000" : "#fff";
}

function atlas(host, ctx, cb) {
  const { layer, t } = ctx;
  const budget = layer.budget || 64;
  const items = [...layer.items].sort((a, b) => b.share - a.share || a.id.localeCompare(b.id));
  const minor = items.filter((item) => item.share <= 1);
  const nodes = items.filter((item) => item.share > 1).map((item) => ({
    id: item.id,
    label: item.title,
    share: item.share,
    hint: item.children?.items.length
      ? t(`${item.children.items.length} 条支线`, `${item.children.items.length} supporting ${item.children.items.length === 1 ? "thread" : "threads"}`)
      : "",
    kind: "item",
    fill: color(item.id),
  }));
  if (minor.length) nodes.push({
    id: "__minor__",
    label: t(`${minor.length} 条细线`, `${minor.length} smaller ${minor.length === 1 ? "thread" : "threads"}`),
    share: minor.reduce((sum, item) => sum + item.share, 0),
    kind: "minor",
    fill: color("__minor__"),
  });
  if (layer.used < budget) nodes.push({
    id: freeId,
    label: t("未分配", "Unallocated"),
    share: budget - layer.used,
    kind: "free",
    fill: "var(--chart-free)",
  });
  const panelWidth = 384, panelHeight = 320, side = Math.ceil(Math.sqrt(budget));
  const width = panelWidth / side, height = panelHeight / side, gutter = 2.3;
  let cursor = 0;
  const groups = nodes.map((node, index) => {
    const free = node.kind === "free";
    const start = cursor;
    cursor += node.share;
    const cells = Array.from({ length: node.share }, (_, offset) => {
      const slot = start + offset;
      const column = slot % side;
      const x = column * width + gutter / 2;
      const y = Math.floor(slot / side) * height + gutter / 2;
      const folded = column >= Math.floor(side / 2);
      const key = offset === 0 && !free
        ? svgText(x + (width - gutter) / 2, y + (height - gutter) / 2, index + 1,
          `class="atlas-index" text-anchor="middle" dominant-baseline="central" style="--index-ink:${indexInk(node.fill, folded ? .9 : 1)}"`)
        : "";
      return `<rect class="atlas-cell${folded ? " on-fold" : ""}" x="${x}" y="${y}" width="${width - gutter}" height="${height - gutter}"/>${key}`;
    }).join("");
    return `<g class="atlas-block ${free ? "is-free" : ""}" data-chart-key="${esc(node.id)}" data-units="${node.share}" style="--identity:${node.fill}"><title>${esc(node.label)} · ${node.share}/${budget}</title>${cells}</g>`;
  }).join("");
  const rows = nodes.map((node, index) => chartItem({
    ...node,
    value: String(node.share),
    index: node.kind === "free" ? "" : String(index + 1),
  })).join("");
  host.innerHTML = `<div class="atlas">
    <figure class="atlas-plate">
      <div class="atlas-total"><div><strong>${layer.used}</strong><span> / ${budget}</span></div><span>${t("已分配", "Shares allocated")}</span></div>
      <svg class="atlas-field" viewBox="0 0 ${panelWidth} ${panelHeight}" aria-hidden="true">
        <defs><pattern id="atlas-free" width="7" height="7" patternUnits="userSpaceOnUse"><path d="M-1 1L1 -1 M0 7L7 0 M6 8L8 6" class="gap-stroke"/></pattern></defs>
        ${groups}
      </svg>
      <figcaption>${t("每格一份", "One cell per share")}</figcaption>
    </figure>
    <div class="chart-ledger">
      <div class="chart-ledger-head"><span>${t("主题", "Themes")}</span><span>${t("份额", "Shares")}</span></div>
      <div class="chart-ledger-rows">${rows}</div>
    </div>
  </div>`;
  host.querySelector("[data-minor]")?.addEventListener("click", (e) =>
    cb.select({ kind: "minor", items: minor }, e.currentTarget),
  );
  bind(host, cb);
  return connectMarks(host);
}

function river(host, ctx, cb) {
  const { landscape, t } = ctx;
  const days = landscape?.days || [];
  const projects = landscape?.projects || [];
  if (!days.length || !projects.length) return blank(
    host,
    t("暂无日期记录", "No dated records"),
    t("此视图需要带原始日期的项目记录。", "This view requires project records with source dates."),
  );

  const totals = new Map(projects.map((p) => [
    p.id, days.reduce((sum, d) => sum + (d.counts[p.id] || 0), 0),
  ]));
  const ordered = [...projects].sort((a, b) => totals.get(b.id) - totals.get(a.id));
  const top = ordered.slice(0, 8);
  const other = ordered.slice(8);
  if (other.length) {
    top.push({ id: "__other__", name: t("其余项目", "Other projects") });
    totals.set("__other__", other.reduce((sum, p) => sum + totals.get(p.id), 0));
  }
  const count = (day, id) => id === "__other__"
    ? other.reduce((sum, p) => sum + (day.counts[p.id] || 0), 0)
    : day.counts[id] || 0;
  const w = Math.max(240, host.clientWidth);
  const left = 36, topY = 10, plotW = w - 47, h = 176;
  const tickW = plotW / days.length;
  const baseline = topY + h;
  const columns = days.map((day, index) => {
    let y = baseline;
    const start = left + index * tickW;
    return {
      day, start, end: start + tickW, x: start + tickW / 2,
      bands: top.map((p) => {
        const low = y;
        y -= day.total ? (count(day, p.id) / day.total) * h : 0;
        return { high: y, low };
      }),
    };
  });
  const bands = top.map((project, i) => {
    const path = columns.filter(({ bands }) => bands[i].high < bands[i].low)
      .map(({ start, end, bands }) => {
        const { high, low } = bands[i];
        return `M${start},${high}H${end}V${low}H${start}Z`;
      }).join(" ");
    return `<path class="river-band" d="${path}" style="--identity:${color(project.id)}" data-chart-key="${esc(project.id)}"><title>${esc(project.name)} · ${totals.get(project.id)}</title></path>`;
  }).join("");
  const guides = [0, 50, 100].map((percent) => {
    const y = topY + h * (1 - percent / 100);
    return `<line x1="${left}" y1="${y}" x2="${left + plotW}" y2="${y}" class="chart-guide"/>${svgText(left - 7, y + 4, `${percent}%`, 'text-anchor="end" class="svg-small svg-muted"')}`;
  }).join("");
  const dates = columns.map((column, i) => {
    const tick = `<line x1="${column.x}" y1="${baseline}" x2="${column.x}" y2="${baseline + 4}" class="chart-guide"/>`;
    if (i !== 0 && i !== days.length - 1 && i !== Math.floor(days.length / 2)) return tick;
    const align = days.length === 1 ? "middle" : i === 0 ? "start" : i === days.length - 1 ? "end" : "middle";
    return tick + svgText(column.x, baseline + 20, column.day.date.slice(5), `text-anchor="${align}" class="svg-small svg-muted"`);
  }).join("");
  const gaps = columns.filter((c) => !c.day.total).map(({ start, day }) =>
    `<rect x="${start}" width="${tickW}" y="${topY}" height="${h}" fill="url(#river-gap)"><title>${day.date} · ${t("无匹配记录", "No matching records")}</title></rect>`,
  ).join("");
  const weekly = [];
  for (let a = 0; a < days.length; a += 7) {
    const period = days.slice(a, a + 7);
    const total = period.reduce((sum, day) => sum + day.total, 0);
    const active = projects.filter((p) => period.some((day) => day.counts[p.id])).length;
    weekly.push(`<li><span>${period[0].date.slice(5)}–${period.at(-1).date.slice(5)}</span><span>${t(`${active} 个项目 · ${total} 条记录`, `${active} projects · ${total} records`)}</span></li>`);
  }
  const legend = top.map((p) => chartItem({
    id: p.id, label: p.name, value: String(totals.get(p.id)), fill: color(p.id), kind: "project",
  })).join("");
  host.innerHTML = `<div class="river-readout" aria-live="polite"></div>
    <svg class="river-chart" viewBox="0 0 ${w} ${h + 35}" tabindex="0" role="group" aria-label="${t("根据来源日期绘制的项目参与河流，使用方向键查看每日记录", "Project involvement by source date. Use arrow keys to inspect daily records.")}">
      <defs><pattern id="river-gap" width="6" height="6" patternUnits="userSpaceOnUse"><path d="M0 6L6 0" class="gap-stroke"/></pattern></defs>
      <rect x="${left}" y="${topY}" width="${plotW}" height="${h}" class="river-plot"/>
      ${bands}${gaps}${guides}
      <line class="river-cursor" y1="${topY}" y2="${topY + h}" hidden/>
      ${dates}
    </svg>
    <div class="chart-ledger"><div class="chart-ledger-head"><span>${t("项目", "Project")}</span><span>${t("记录", "Records")}</span></div><div class="chart-ledger-rows">${legend}</div></div>
    <details class="chart-note"><summary>${t("每周合计", "Weekly totals")}</summary><ul>${weekly.join("")}</ul></details>
    <p class="visual-caption">${t("带宽是当日记录占比，斜线表示无匹配记录。", "Bands show the daily share of recorded turns. Hatching marks gaps.")}</p>
    ${landscape.coverage?.truncated ? `<p class="coverage-warning">${t("此时段记录超过读取上限，当前河流只覆盖部分资料。", "This interval exceeds the read limit; the river has partial coverage.")}</p>` : ""}`;
  const plot = host.querySelector(".river-chart");
  const cursor = host.querySelector(".river-cursor");
  const readout = host.querySelector(".river-readout");
  let dayIndex = -1;
  function inspect(index) {
    const next = Math.max(0, Math.min(columns.length - 1, index));
    if (next === dayIndex) return;
    dayIndex = next;
    const { day, x } = columns[dayIndex];
    cursor.removeAttribute("hidden");
    cursor.setAttribute("x1", x);
    cursor.setAttribute("x2", x);
    const stats = day.total
      ? t(`${day.total} 条记录`, `${day.total} ${day.total === 1 ? "record" : "records"}`)
      : t("无匹配记录", "No matching records");
    readout.innerHTML = `<time datetime="${esc(day.date)}">${esc(day.date)}</time><strong>${esc(stats)}</strong>`;
  }
  inspect(days.length - 1);
  plot.addEventListener("pointermove", (event) => {
    const rect = plot.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * w;
    inspect(Math.floor((x - left) / tickW));
  });
  plot.addEventListener("keydown", (event) => {
    const target = { ArrowLeft: dayIndex - 1, ArrowRight: dayIndex + 1, Home: 0, End: columns.length - 1 }[event.key];
    if (target == null) return;
    event.preventDefault();
    inspect(target);
  });
  bind(host, cb);
  return connectMarks(host);
}

function drops(host, ctx, cb) {
  const { layer, t } = ctx;
  const w = host.clientWidth,
    h = Math.min(fieldHeight(), Math.max(218, Math.round(w * .57)));
  const large = layer.items.filter((i) => i.share >= 3).slice(0, 24),
    small = layer.items.filter((i) => i.share < 3);
  const beads = small.map((item) => `<button type="button" class="small-drop" data-item="${esc(item.id)}" style="--identity:${color(item.id)}" aria-label="${esc(item.title)} · ${item.share}/64" title="${esc(item.title)}"></button>`).join("");
  host.innerHTML = `<div class="drop-stage" style="height:${h}px"><canvas aria-hidden="true"></canvas><div class="drop-targets"></div></div>
    ${small.length ? `<div class="sediment"><span>${t("低份额主题", "Smaller shares")}</span><div>${beads}</div></div>` : ""}
    ${budgetCells(layer)}<p class="visual-caption">${t("液滴面积：关注份额 · 点选查看详情", "Drop area corresponds to shares. Select a droplet to read about its theme.")}</p>`;
  const canvas = host.querySelector("canvas"),
    render = createRenderer(canvas);
  render.resize(w, h, Math.min(devicePixelRatio, 2));
  const margin = 22;
  const availableRadius = Math.max(0, Math.min(w, h) / 2 - margin);
  const radius = Math.min(availableRadius, Math.sqrt(w * h * .44 / Math.PI));
  const nodes = large.map((item) => ({
    id: item.id,
    share: item.share,
    r: radius * Math.sqrt(item.share / 64),
    label: { w: 0, h: 0, inside: true },
    prev: priorGeometry.get("drop:" + item.id),
  }));
  const placed = solveLayout(nodes, { w, h }, { gap: 14, margin });
  const target = nodes.map((n) => ({
    ...n,
    ...placed.positions.get(n.id),
    color: rgb(color(n.id)),
    alpha: 1,
    ring: 0,
  }));
  const from = target.map((n) => ({
    ...n,
    ...(priorGeometry.get("drop:" + n.id) || {
      x: w / 2,
      y: h / 2,
      r: 0,
      alpha: 0,
    }),
  }));
  const overlay = host.querySelector(".drop-targets");
  overlay.innerHTML = target
    .map((n) => {
      const item = large.find((i) => i.id === n.id);
      return `<button class="drop-hit" data-item="${esc(n.id)}" title="${esc(item.title)} · ${n.share}/64" style="width:${n.r * 1.78}px;height:${n.r * 1.78}px"><b>${n.share}</b><span>${esc(item.title)}</span></button>`;
    })
    .join("");
  const buttons = [...overlay.children];
  let animation = 0,
    start = performance.now();
  const paint = (now) => {
    const f = reduced() ? 1 : Math.min(1, (now - start) / 760),
      ease = 1 - (1 - f) ** 4;
    const bodies = target.map((n, i) => {
      const p = from[i];
      return {
        ...n,
        x: p.x + (n.x - p.x) * ease,
        y: p.y + (n.y - p.y) * ease,
        r: p.r + (n.r - p.r) * ease,
        alpha: p.alpha + (1 - p.alpha) * ease,
      };
    });
    render.render(bodies);
    bodies.forEach((b, i) => {
      buttons[i].style.transform =
        `translate(${b.x - target[i].r * .89}px,${b.y - target[i].r * .89}px)`;
      buttons[i].style.opacity = String(b.alpha);
    });
    if (f < 1) animation = requestAnimationFrame(paint);
  };
  animation = requestAnimationFrame(paint);
  target.forEach((n) =>
    priorGeometry.set("drop:" + n.id, { x: n.x, y: n.y, r: n.r, alpha: 1 }),
  );
  bind(host, cb);
  return () => {
    cancelAnimationFrame(animation);
    render.dispose();
  };
}
function budgetCells(layer, grid = false) {
  const cells = [];
  for (const i of layer.items)
    for (let n = 0; n < i.share; n++)
      cells.push(
        `<i style="--identity:${color(i.id)}" title="${esc(i.title)}"></i>`,
      );
  while (cells.length < 64) cells.push('<i class="blank-cell"></i>');
  const tag = grid ? "span" : "div";
  return `<${tag} class="${grid ? "mosaic-grid" : "budget-cells"}" ${grid ? 'aria-hidden="true"' : `role="img" aria-label="${layer.used}/64"`}>${cells.join("")}</${tag}>`;
}

function frameDate(frame, t, options) {
  return new Date(frame.at).toLocaleDateString(t("zh-CN", "en"), options);
}

function mosaic(host, ctx, cb) {
  const { history, t } = ctx;
  if (!history.length) return blank(host, t("暂无历史复盘", "No saved reviews"), t("首次复盘后显示。", "Available after the first review."));
  const frames = history.map((frame) => {
    const layer = layerOf(frame.state, ctx.path);
    const active = frame.id === ctx.selected;
    return `<button type="button" class="mosaic-frame ${active ? "is-selected" : ""}" data-frame="${frame.id}" aria-current="${active ? "true" : "false"}" title="${esc(frame.at)}">
      <span class="mosaic-frame-date"><time datetime="${esc(frame.at)}">${esc(frameDate(frame, t, { month: "short", day: "numeric" }))}</time>
      <small>${new Date(frame.at).toLocaleTimeString(t("zh-CN", "en"), { hour: "2-digit", minute: "2-digit" })}</small></span>
      ${budgetCells(layer, true)}
      <span class="mosaic-total"><b>${layer.used}</b><small> / 64</small></span>
    </button>`;
  }).join("");
  host.innerHTML = `<div class="mosaic-wall">${frames}</div>${legend(ctx.layer.items, t)}<p class="visual-caption">${t("每格一份，浅色为空余。点选查看该轮复盘。", "One share per cell. Select a review to read its saved layout.")}</p>`;
  bind(host, cb);
}

function lineage(host, ctx, cb) {
  const { history, t } = ctx;
  if (history.length < 2) return blank(host, t("历史记录不足", "More history needed"), t("至少需要两轮已保存的复盘。", "At least two saved reviews are required."));
  const states = history.map((frame) => layerOf(frame.state, ctx.path));
  const subjects = new Map();
  for (const layer of states) {
    for (const item of layer.items) {
      const previous = subjects.get(item.id);
      subjects.set(item.id, { ...item, total: (previous?.total || 0) + item.share });
    }
  }
  const items = [...subjects.values()].sort((a, b) => b.total - a.total).slice(0, 8);
  if (!items.length) return blank(host, t("暂无主题", "No themes yet"), t("此层的已保存复盘尚无主题。", "The saved reviews have no themes in this layer."));
  const labelW = host.clientWidth < 420 ? 99 : 166;
  const width = Math.max(host.clientWidth, labelW + 34 + (history.length - 1) * 46);
  const top = 42;
  const rowH = 49;
  const height = top + items.length * rowH + 15;
  const xAt = (r) => labelW + ((width - labelW - 34) * r) / (history.length - 1);
  const yAt = (series) => top + series * rowH;
  const axis = history.map((frame, index) => {
    const x = xAt(index);
    const date = frameDate(frame, t, { month: "numeric", day: "numeric" });
    const selected = frame.id === ctx.selected;
    return `<g><title>${esc(frame.at)}</title><line x1="${x}" x2="${x}" y1="26" y2="${height - 8}" class="${selected ? "thread-current" : "chart-guide"}"/>
      ${svgText(x, 15, date, `text-anchor="middle" class="svg-small ${selected ? "" : "svg-muted"}"`)}</g>`;
  }).join("");
  let merges = "";
  for (let i = 1; i < history.length; i++) {
    for (const old of history[i].state.not_active || []) {
      const from = items.findIndex((item) => item.id === old.id);
      const to = items.findIndex((item) => item.id === old.merged_into);
      if (from < 0 || to < 0 || history[i - 1].state.not_active?.some((item) => item.id === old.id)) continue;
      const x1 = xAt(i - 1), x2 = xAt(i), mid = (x1 + x2) / 2;
      merges += `<path d="M${x1},${yAt(from)} C${mid},${yAt(from)} ${mid},${yAt(to)} ${x2},${yAt(to)}" class="thread-merge" stroke="${color(old.id)}"><title>${esc(old.title)} → ${esc(items[to].title)}</title></path>`;
    }
  }
  const tracks = items.map((subject, index) => {
    const y = yAt(index), fill = color(subject.id);
    const points = states.map((layer, frame) => ({ frame, item: layer.items.find((item) => item.id === subject.id) }))
      .filter(({ item }) => item);
    let previous = null;
    const values = [];
    const labelIds = [`thread-title-${index}`];
    const mark = points.map(({ frame, item }) => {
      const x = xAt(frame);
      const date = frameDate(history[frame], t, { month: "short", day: "numeric" });
      values.push(`${date}: ${item.title}, ${item.share}/64`);
      const renamed = previous && previous.item.title !== item.title;
      const segment = previous ? `<line x1="${xAt(previous.frame)}" x2="${x}" y1="${y}" y2="${y}" class="thread-trace" stroke="${fill}" stroke-width="${Math.max(1.35, Math.sqrt(item.share) * .58)}" ${frame - previous.frame > 1 ? 'stroke-dasharray="3 4"' : ""}/>` : "";
      const showShare = !previous || previous.item.share !== item.share || history[frame].id === ctx.selected;
      const shareId = `thread-share-${index}-${frame}`;
      const renameId = `thread-rename-${index}-${frame}`;
      if (showShare) labelIds.push(shareId);
      if (renamed) labelIds.push(renameId);
      previous = { frame, item };
      return `${segment}<circle cx="${x}" cy="${y}" r="${2.5 + Math.sqrt(item.share) * .38}" class="thread-dot ${history[frame].id === ctx.selected ? "is-current" : ""}" style="--identity:${fill}"><title>${esc(values.at(-1))}</title></circle>
        ${showShare ? svgText(x, y + 19, item.share, `id="${shareId}" text-anchor="middle" class="svg-small svg-muted"`) : ""}
        ${renamed ? svgText(x + 6, y - 9, short(item.title, 14), `id="${renameId}" class="svg-small"`) : ""}`;
    }).join("");
    const title = short(subject.title, labelW < 100 ? 11 : 23);
    return `<g class="thread-row" tabindex="0" role="button" data-item="${esc(subject.id)}" aria-labelledby="${labelIds.join(" ")}" aria-describedby="thread-description-${index}">
      <rect x="0" y="${y - 14}" width="${width}" height="${rowH - 2}" class="thread-hit"/>
      <rect x="0" y="${y - 1}" width="10" height="2" fill="${fill}"/>
      ${svgText(17, y + 4, title, `id="${labelIds[0]}" class="thread-title"`)}${mark}
      <desc id="thread-description-${index}">${esc(`${subject.title} · ${values.join(" · ")}`)}</desc></g>`;
  }).join("");
  host.innerHTML = `<div class="chart-scroll"><svg viewBox="0 0 ${width} ${height}" style="min-width:${width}px" role="group" aria-label="${t("持续主题的身份与份额变化", "Theme identity and share over reviews")}">${axis}${merges}${tracks}</svg></div>
    <p class="visual-caption">${t("数值为份额。虚线表示期间缺席，斜线表示记录中的合并。", "Numbers are shares. Dashed lines mark absences, and joins show recorded merges.")}</p>`;
  bind(host, cb);
}

function yieldMap(host, ctx, cb) {
  const { history, t } = ctx;
  if (history.length < 2) return blank(host, t("历史记录不足", "More history needed"), t("至少需要两轮已保存的复盘。", "At least two saved reviews are required."));
  const rows = [];
  for (let n = 1; n < history.length; n++) {
    const old = layerOf(history[n - 1].state, ctx.path);
    const next = layerOf(history[n].state, ctx.path);
    const before = new Map(old.items.map((i) => [i.id, i]));
    const after = new Map(next.items.map((i) => [i.id, i]));
    const changes = [...new Set([...before.keys(), ...after.keys()])].map((id) => ({
      id,
      title: (after.get(id) || before.get(id)).title,
      delta: (after.get(id)?.share || 0) - (before.get(id)?.share || 0),
    })).filter((item) => item.delta);
    if (old.used !== next.used) changes.push({
      id: freeId,
      title: t("留白", "Unallocated"),
      delta: old.used - next.used,
    });
    rows.push({
      frame: history[n],
      out: changes.filter((item) => item.delta < 0),
      in: changes.filter((item) => item.delta > 0),
      free: 64 - next.used,
    });
  }
  const total = (items) => items.reduce((sum, item) => sum + Math.abs(item.delta), 0);
  const scale = Math.max(1, ...rows.map((row) => total(row.in)));
  const amount = (item) => `${item.delta > 0 ? "+" : "−"}${Math.abs(item.delta)}`;
  const segment = (item) => `<span style="--portion:${(Math.abs(item.delta) / scale) * 100}%;--identity:${item.id === freeId ? "var(--chart-free)" : color(item.id)}" class="yield-segment ${item.id === freeId ? "is-free" : ""}" title="${esc(item.title)} ${amount(item)}"></span>`;
  const rounds = rows.map((row) => {
    const active = row.frame.id === ctx.selected;
    const details = [...row.out, ...row.in].map((item) => `${item.title} ${amount(item)}`).join(" · ");
    const day = frameDate(row.frame, t, { month: "short", day: "numeric" });
    const clock = new Date(row.frame.at).toLocaleTimeString(t("zh-CN", "en"), { hour: "2-digit", minute: "2-digit" });
    const free = t(`${row.free} 份未分配`, `${row.free} unallocated`);
    return `<button type="button" class="yield-round ${active ? "is-selected" : ""}" data-frame="${row.frame.id}" aria-current="${active ? "true" : "false"}" aria-describedby="yield-detail-${row.frame.id}">
      <time datetime="${esc(row.frame.at)}">${esc(day)}<small>${esc(clock)}</small></time>
      <span class="yield-wing out"><b>${total(row.out) ? `−${total(row.out)}` : "0"}</b><span class="yield-track">${row.out.map(segment).join("")}</span></span>
      <span class="yield-wing"><span class="yield-track">${row.in.map(segment).join("")}</span><b>${total(row.in) ? `+${total(row.in)}` : "0"}</b></span>
      <span class="yield-free"><i aria-hidden="true"></i>${row.free}</span>
    </button><span id="yield-detail-${row.frame.id}" class="sr-only">${esc([free, details].filter(Boolean).join(" · "))}</span>`;
  }).join("");
  host.innerHTML = `<div class="yield-map"><div class="yield-labels"><span>${t("复盘", "Review")}</span><span>${t("让出", "Released")}</span><span>${t("获得", "Gained")}</span><span>${t("留白", "Free")}</span></div>
    ${rounds}</div>${legend(ctx.layer.items, t)}
    <p class="visual-caption">${t(`对照相邻复盘。每侧同一尺度，满格 ${scale} 份。`, `Adjacent reviews use a shared scale of ${scale} shares per side.`)}</p>`;
  bind(host, cb);
}

export function mountVisual(host, context, callbacks) {
  prepareColors(context);
  const ctx = { ...context, layer: layerOf(context.state, context.path || []) };
  if (context.form === "space") return atlas(host, ctx, callbacks);
  if (context.form === "drops") return drops(host, ctx, callbacks);
  if (context.form === "mosaic") return mosaic(host, ctx, callbacks);
  if (context.form === "lineage") return lineage(host, ctx, callbacks);
  if (context.form === "yield") return yieldMap(host, ctx, callbacks);
  return river(host, ctx, callbacks);
}
