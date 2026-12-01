const HORIZONS = [7, 14, 30, 60, 90];

const FIELDS = {
  horizon_days: { min: 7, max: 90, scale: 1, step: 1 },
  window_seconds: { min: 30, max: 86400, scale: 60, step: 60 },
  min_interval_seconds: { min: 30, max: 86400, scale: 60, step: 60 },
  idle_seconds: { min: 300, max: 604800, scale: 3600, step: 3600 },
  threshold: { min: 1, max: 1000, scale: 1, step: 1 },
};

const FIELD_TEXT = {
  horizon_days: ["自定义天数", "Custom days", "天", "days", "7 至 90 天。", "Enter 7 to 90 days."],
  window_seconds: ["合并窗口", "Batch window", "分", "min", "输入 0.5 至 1440 分钟。", "Enter 0.5 to 1440 minutes."],
  min_interval_seconds: ["最短复盘间隔", "Minimum interval", "分", "min", "输入 0.5 至 1440 分钟。", "Enter 0.5 to 1440 minutes."],
  idle_seconds: ["安静时复盘", "Quiet interval", "时", "hr", "输入 5 分钟至 168 小时。", "Enter between 5 minutes and 168 hours."],
  threshold: ["新版本触发阈值", "Changed-version threshold", "次", "versions", "输入 1 至 1000 之间的整数。", "Enter a whole number from 1 to 1000."],
};

const FIELD_HINTS = {
  window_seconds: ["累积变更后，等待多久再复盘。", "Time to collect changes before a review."],
  min_interval_seconds: ["两次自动复盘至少相隔多久。", "Minimum time between automatic reviews."],
  idle_seconds: ["没有新变更时，再次复盘前的等待时间。", "Wait before another review when nothing changes."],
  threshold: ["累积多少个新版本即可触发复盘。", "Changed versions that can trigger a review."],
};

const ICONS = {
  close: '<path d="m5 5 10 10M15 5 5 15"/>',
  minus: '<path d="M5 10h10"/>',
  plus: '<path d="M5 10h10M10 5v10"/>',
  check: '<path d="m4 10 4 4 8-8"/>',
  space: '<rect x="2.5" y="3" width="15" height="14" rx="2"/><path d="M10 3v14m0-6h7.5"/>',
  river: '<path d="M2.5 6c4.5-6 9.5 6 15 0M2.5 10c4.5-6 9.5 6 15 0m-15 4c4.5-6 9.5 6 15 0"/>',
  drops: '<circle cx="7" cy="10" r="4.5"/><circle cx="14.5" cy="5" r="2.5"/><circle cx="15" cy="14" r="2"/>',
  mosaic: '<rect x="3" y="3" width="4" height="4" rx=".5"/><rect x="10" y="3" width="7" height="4" rx=".5"/><rect x="3" y="10" width="4" height="7" rx=".5"/><rect x="10" y="10" width="3" height="3" rx=".5"/><rect x="14.5" y="10" width="2.5" height="7" rx=".5"/>',
  lineage: '<path d="M4 2.5v15m6-15v15m6-15v15"/><circle fill="var(--surface)" cx="4" cy="8" r="2"/><circle fill="var(--surface)" cx="10" cy="13" r="2"/><circle fill="var(--surface)" cx="16" cy="6" r="2"/>',
  yield: '<path d="M2.5 5h5m5 0h5m-15 5H9m3.5 0h3m-13 5h3m4 0h8"/>',
};

export const viewGlyph = (name) => `<svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ""}</svg>`;
const off = (disabled) => disabled ? " disabled" : "";

function displayValue(value, scale) {
  // Six decimal places retain every whole second, including fractional hours.
  return String(Number((value / scale).toFixed(6)));
}

function initialDraft(preferences, draft) {
  return draft ?? {
    enabled: preferences.enabled,
    customHorizon: !HORIZONS.includes(preferences.horizon_days),
    values: Object.fromEntries(Object.entries(FIELDS).map(([key, { scale }]) => [
      key,
      displayValue(preferences[key], scale),
    ])),
    checkedFields: [],
  };
}

function parsedValue(key, raw) {
  const { min, max, scale } = FIELDS[key];
  const decimal = raw.trim().normalize("NFKC");
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(decimal)) return null;
  const number = Number(decimal) * scale;
  const rounded = Math.round(number);
  if (scale === 1 && number !== rounded) return null;
  if (!Number.isSafeInteger(rounded) || rounded < min || rounded > max) return null;
  return rounded;
}

function fieldCopy(key, t) {
  const [label, labelEN, unit, unitEN, error, errorEN] = FIELD_TEXT[key];
  return { label: t(label, labelEN), unit: t(unit, unitEN), error: t(error, errorEN) };
}

function spinbutton(key, draft, t, esc, disabled) {
  const { label, unit, error } = fieldCopy(key, t);
  const { min, max, scale } = FIELDS[key];
  const value = parsedValue(key, draft.values[key]);
  const invalid = value == null && draft.checkedFields.includes(key);
  const id = `preference-${key}`;
  return `<div class="fold-settings-number">
    <div class="fold-settings-stepper">
      <button type="button" tabindex="-1" data-step="-1" data-step-field="${key}" aria-label="${esc(t(`减小${label}`, `Decrease ${label.toLowerCase()}`))}"${off(disabled || value == null || value <= min)}>${viewGlyph("minus")}</button>
      <div class="fold-settings-unit">
        <input id="${id}" name="${key}" type="text" inputmode="${scale === 1 ? "numeric" : "decimal"}" autocomplete="off" spellcheck="false" role="spinbutton" aria-valuemin="${displayValue(min, scale)}" aria-valuemax="${displayValue(max, scale)}"${value == null ? "" : ` aria-valuenow="${displayValue(value, scale)}" aria-valuetext="${esc(`${displayValue(value, scale)} ${unit}`)}"`}${invalid ? ' aria-invalid="true"' : ""} aria-describedby="${id}-error" data-number value="${esc(draft.values[key])}"${off(disabled)}>
        <span aria-hidden="true">${esc(unit)}</span>
      </div>
      <button type="button" tabindex="-1" data-step="1" data-step-field="${key}" aria-label="${esc(t(`增大${label}`, `Increase ${label.toLowerCase()}`))}"${off(disabled || value == null || value >= max)}>${viewGlyph("plus")}</button>
    </div>
    <p id="${id}-error" class="fold-settings-error" ${invalid ? "" : "hidden"}>${esc(error)}</p>
  </div>`;
}

function cadenceRow(key, draft, t, esc, disabled) {
  const { label } = fieldCopy(key, t);
  return `<div class="fold-settings-row">
    <div class="fold-settings-copy">
      <label for="preference-${key}">${esc(label)}</label>
      <p>${esc(t(...FIELD_HINTS[key]))}</p>
    </div>
    ${spinbutton(key, draft, t, esc, disabled)}
  </div>`;
}

export function settingsHTML({ preferences, draft, view, forms, t, zh, esc, pending }) {
  const state = initialDraft(preferences, draft);
  const horizon = state.customHorizon ? "custom" : state.values.horizon_days;
  const horizonOptions = [...HORIZONS.map(String), "custom"].map((option) =>
    `<button type="button" role="radio" data-horizon="${option}" aria-checked="${horizon === option}" tabindex="${horizon === option ? 0 : -1}"${option === "custom" ? "" : ` aria-label="${esc(t(`${option} 天`, `${option} days`))}"`}${off(pending)}>${option === "custom" ? t("自定义", "Custom") : option}</button>`,
  ).join("");
  return `<dialog id="fold-settings-dialog" class="fold-settings" aria-labelledby="fold-settings-title" aria-describedby="fold-settings-description">
    <header class="fold-settings-header">
      <div>
        <h2 id="fold-settings-title">${t("设置", "Settings")}</h2>
        <p id="fold-settings-description">${t("选择注意力面板的呈现方式和复盘节奏。", "Choose how the attention board looks and when it reviews.")}</p>
      </div>
      <button id="settings-close" class="fold-settings-close" type="button" aria-label="${t("关闭设置", "Close settings")}" autofocus>${viewGlyph("close")}</button>
    </header>
    <div class="fold-settings-content">
      <section class="fold-settings-gallery" aria-labelledby="fold-settings-views">
        <h3 id="fold-settings-views">${t("面板视图", "Board view")}</h3>
        <p class="fold-settings-intro">${t("选中的视图立即生效。", "View changes apply immediately.")}</p>
        <div class="fold-settings-options" role="radiogroup" aria-labelledby="fold-settings-views">
          ${forms.map(([id, cn, en, desc, enDesc]) => `<button id="style-${esc(id)}" type="button" role="radio" aria-labelledby="style-${esc(id)}-label" aria-describedby="style-${esc(id)}-description" aria-checked="${view === id}" tabindex="${view === id ? 0 : -1}" data-style="${esc(id)}"${off(pending)}>
            <span class="fold-settings-view-icon">${viewGlyph(id)}</span>
            <span class="fold-settings-view-copy"><strong id="style-${esc(id)}-label">${esc(zh ? cn : en)}</strong><span id="style-${esc(id)}-description">${esc(zh ? desc : enDesc)}</span></span>
            <span class="fold-settings-view-check" aria-hidden="true">${viewGlyph("check")}</span>
          </button>`).join("")}
        </div>
      </section>
      <form id="preferences" class="fold-settings-form" novalidate aria-labelledby="fold-settings-rhythm" aria-busy="${!!pending}">
        <h3 id="fold-settings-rhythm">${t("复盘节奏", "Review rhythm")}</h3>
        <div class="fold-settings-rules">
          <div class="fold-settings-row">
            <div class="fold-settings-copy">
              <span id="preference-enabled-label">${t("自动复盘", "Automatic review")}</span>
              <p id="preference-enabled-description">${t("关闭后仍可手动发起。", "Manual reviews remain available when off.")}</p>
            </div>
            <button id="preference-enabled" class="fold-settings-switch" data-switch type="button" role="switch" aria-labelledby="preference-enabled-label" aria-describedby="preference-enabled-description" aria-checked="${!!state.enabled}"${off(pending)}><span aria-hidden="true"></span></button>
          </div>
          <div class="fold-settings-lookback">
            <div class="fold-settings-copy">
              <span id="preference-lookback-label">${t("回看范围（天）", "Look-back range (days)")}</span>
              <p>${t("回看范围在下一轮复盘生效。", "Applies to the next review.")}</p>
            </div>
            <div class="fold-settings-segments" role="radiogroup" aria-labelledby="preference-lookback-label">${horizonOptions}</div>
            <div class="fold-settings-custom" data-custom-horizon ${state.customHorizon ? "" : "hidden"}>
              <label for="preference-horizon_days">${t("自定义天数", "Custom days")}</label>
              ${spinbutton("horizon_days", state, t, esc, pending)}
            </div>
          </div>
          ${Object.keys(FIELD_HINTS).map((key) => cadenceRow(key, state, t, esc, pending)).join("")}
        </div>
      </form>
    </div>
    <footer class="fold-settings-footer">
      <p>${t("时间会按最接近的整秒保存。", "Timing is saved to the nearest second.")}</p>
      <div class="fold-settings-actions">
        <button type="button" data-settings-dismiss>${t("关闭", "Close")}</button>
        <button type="submit" form="preferences" id="preferences-save" class="fold-settings-save"${off(pending)}>${pending ? t("正在处理…", "Working…") : t("保存节奏", "Save rhythm")}</button>
      </div>
    </footer>
  </dialog>`;
}

function wireRadios(buttons, choose) {
  const options = [...buttons];
  options.forEach((button, index) => {
    button.addEventListener("click", () => choose(button));
    button.addEventListener("keydown", (event) => {
      const offsets = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
      let next;
      if (event.key === "Home") next = 0;
      else if (event.key === "End") next = options.length - 1;
      else if (Object.hasOwn(offsets, event.key)) {
        next = (index + offsets[event.key] + options.length) % options.length;
      } else return;
      event.preventDefault();
      if (options[next].disabled) return;
      options[next].focus();
      choose(options[next]);
    });
  });
}

export function wireSettings({ root, preferences, draft, setDraft, setView, close, save, t }) {
  const dialog = root.querySelector("#fold-settings-dialog");
  if (!dialog) return;
  const form = dialog.querySelector("#preferences");
  const switchButton = dialog.querySelector("[data-switch]");
  const custom = dialog.querySelector("[data-custom-horizon]");
  const radios = [...dialog.querySelectorAll("[data-horizon]")];
  const fields = new Map([...form.querySelectorAll("[data-number]")].map((input) => [input.name, input]));
  const steppers = [...form.querySelectorAll("[data-step-field]")];
  const busy = form.getAttribute("aria-busy") === "true";
  let state = initialDraft(preferences, draft);

  function change(next) {
    state = next;
    setDraft(next);
  }

  function updateField(key) {
    const field = fields.get(key);
    const { min, max, scale } = FIELDS[key];
    const value = parsedValue(key, state.values[key]);
    const invalid = value == null && state.checkedFields.includes(key);
    const feedback = dialog.querySelector(`#preference-${key}-error`);
    feedback.hidden = !invalid;
    if (invalid) field.setAttribute("aria-invalid", "true");
    else field.removeAttribute("aria-invalid");
    if (value == null) {
      field.removeAttribute("aria-valuenow");
      field.removeAttribute("aria-valuetext");
    } else {
      const displayed = displayValue(value, scale);
      field.setAttribute("aria-valuenow", displayed);
      field.setAttribute("aria-valuetext", `${displayed} ${fieldCopy(key, t).unit}`);
    }
    steppers.filter((button) => button.dataset.stepField === key).forEach((button) => {
      const atLimit = Number(button.dataset.step) < 0 ? value <= min : value >= max;
      button.disabled = busy || value == null || atLimit;
    });
    return value;
  }

  function setValue(key, raw) {
    change({ ...state, values: { ...state.values, [key]: raw } });
    updateField(key);
  }

  function step(key, direction, factor = 1) {
    const { min, max, scale, step: amount } = FIELDS[key];
    const value = parsedValue(key, state.values[key]);
    if (value == null) return;
    const next = Math.min(max, Math.max(min, value + direction * amount * factor));
    const raw = displayValue(next, scale);
    fields.get(key).value = raw;
    setValue(key, raw);
  }

  dialog.querySelector("#settings-close").addEventListener("click", close);
  dialog.querySelector("[data-settings-dismiss]").addEventListener("click", close);
  dialog.addEventListener("cancel", (event) => event.preventDefault());
  let backdropDown = false;
  dialog.addEventListener("pointerdown", (event) => { backdropDown = event.target === dialog; });
  dialog.addEventListener("click", (event) => {
    if (!backdropDown || event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom) close();
  });

  wireRadios(dialog.querySelectorAll("[data-style]"), (button) => {
    if (!busy && button.getAttribute("aria-checked") !== "true") setView(button.dataset.style);
  });
  wireRadios(radios, (button) => {
    if (busy) return;
    const next = button.dataset.horizon;
    const customHorizon = next === "custom";
    const valid = parsedValue("horizon_days", state.values.horizon_days) != null;
    const horizonDays = customHorizon && valid ? state.values.horizon_days :
      customHorizon ? String(preferences.horizon_days) : next;
    change({ ...state, customHorizon, values: { ...state.values, horizon_days: horizonDays } });
    radios.forEach((radio) => {
      radio.tabIndex = radio === button ? 0 : -1;
      radio.setAttribute("aria-checked", String(radio === button));
    });
    custom.hidden = !customHorizon;
    fields.get("horizon_days").value = horizonDays;
    updateField("horizon_days");
  });

  switchButton.addEventListener("click", () => {
    if (busy) return;
    change({ ...state, enabled: !state.enabled });
    switchButton.setAttribute("aria-checked", String(state.enabled));
  });

  for (const button of steppers) {
    button.addEventListener("click", () => {
      const key = button.dataset.stepField;
      step(key, Number(button.dataset.step));
      fields.get(key).focus({ preventScroll: true });
    });
  }
  for (const [key, field] of fields) {
    field.addEventListener("input", () => setValue(key, field.value));
    field.addEventListener("blur", () => {
      if (!state.checkedFields.includes(key)) change({ ...state, checkedFields: [...state.checkedFields, key] });
      updateField(key);
    });
    field.addEventListener("keydown", (event) => {
      if (!["ArrowUp", "ArrowDown", "PageUp", "PageDown"].includes(event.key)) return;
      event.preventDefault();
      step(key, event.key.endsWith("Up") ? 1 : -1, event.key.startsWith("Page") ? 5 : 1);
    });
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (busy) return;
    change({ ...state, checkedFields: [...fields.keys()] });
    const validated = { enabled: state.enabled };
    let invalid;
    for (const key of fields.keys()) {
      validated[key] = updateField(key);
      if (validated[key] == null && !invalid) invalid = fields.get(key);
    }
    if (invalid) {
      invalid.focus();
      return;
    }
    save(validated);
  });

  if (!dialog.open) dialog.showModal();
}
