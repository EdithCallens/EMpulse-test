const TILE_IDS = ["fitness", "fuel", "facts", "focus", "friends"];
const READINESS_INPUTS = [
  { id: "nutrition", max: 40, nl: "Voeding", en: "Nutrition" },
  { id: "hydration", max: 30, nl: "Water", en: "Hydration" },
  { id: "activity", max: 30, nl: "Activiteit", en: "Activity" }
];
let settingsOpen = false;

function appContext() {
  return window.getAppContext?.() || {
    lang: localStorage.getItem("empulse_lang") || "nl",
    date: new Date().toISOString().slice(0, 10),
    userData: window.getSafeUserData?.() || {}
  };
}

function tx(nl, en) {
  return appContext().lang === "en" ? en : nl;
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
  })[char]);
}

function formatNumber(value, lang = appContext().lang) {
  return Math.round(Number(value) || 0).toLocaleString(lang === "en" ? "en-US" : "nl-BE");
}

function pulseTiles() {
  const saved = appContext().userData?.pulseTiles || {};
  return Object.fromEntries(TILE_IDS.map((id) => [id, saved[id] !== false]));
}

function selectedReadinessInputs(userData = appContext().userData || {}) {
  const saved = userData.pulseReadinessInputs;
  const selected = !Array.isArray(saved)
    ? READINESS_INPUTS.map(({ id }) => id)
    : [...new Set(saved.filter((id) => READINESS_INPUTS.some((input) => input.id === id)))];
  return userData.settings?.trackWater === false
    ? selected.filter((id) => id !== "hydration")
    : selected;
}

function getDayMacros() {
  const { date, userData = {} } = appContext();
  const day = userData.days?.[date] || {};
  const meals = day.meals || {};
  const totals = { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 };

  Object.values(meals).forEach((items) => {
    if (!Array.isArray(items)) return;
    items.forEach((item) => {
      totals.kcal += Number(item?.kcal) || 0;
      totals.protein += Number(item?.protein) || 0;
      totals.carbs += Number(item?.carbs) || 0;
      totals.fat += Number(item?.fat) || 0;
      totals.fiber += Number(item?.fiber) || 0;
    });
  });

  const profiles = Array.isArray(userData.macroProfiles) ? userData.macroProfiles : [];
  const weekday = new Date(`${date}T12:00:00`).getDay();
  const profileId = day.profileId || userData.weeklySchedule?.[weekday];
  const profile = profiles.find((item) => item.id === profileId) || profiles[0] || {};
  return { ...totals, targetKcal: Math.max(1, Number(profile.kcal) || 2100) };
}

function getReadiness(userData) {
  const date = appContext().date;
  const summary = window.getPulseDaySummary?.(date) || {};
  const selected = selectedReadinessInputs(userData);
  const maxPoints = selected.reduce((sum, id) => {
    return sum + (READINESS_INPUTS.find((input) => input.id === id)?.max || 0);
  }, 0);
  const earnedPoints = selected.reduce((sum, id) => {
    const key = id === "hydration" ? "waterPts" : id === "activity" ? "sportPts" : "nutritionPts";
    return sum + (Number(summary[key]) || 0);
  }, 0);
  const score = maxPoints ? Math.max(0, Math.min(100, Math.round((earnedPoints / maxPoints) * 100))) : 0;
  const quality = score >= 80
    ? tx("Goed", "Good")
    : score >= 60
      ? tx("Redelijk", "Fair")
      : score > 0
        ? tx("Laag", "Low")
        : selected.length
          ? tx("Begin je dag", "Start your day")
          : tx("Kies score-inputs", "Choose score inputs");

  return { score, quality, selected };
}

function tileData(date, loading) {
  const lang = appContext().lang;
  const fitness = window.getFitnessPulseSummary?.(date) || {};
  const facts = window.getFactsPulseSummary?.() || {};
  const focus = window.getFocusPulseSummary?.() || {};

  return [
    {
      id: "fitness",
      icon: fitness.icon || "🏋️",
      tab: "fitness",
      title: "Fitness",
      value: fitness.value || tx("–", "–"),
      detail: fitness.detail || tx("Nog geen workout · Tik om te loggen", "No workout yet · Tap to log"),
      accent: "is-green",
      loading: loading || Boolean(fitness.loading)
    },
    {
      id: "fuel",
      icon: "🥗",
      tab: "fuel",
      title: "Fuel",
      value: `${formatNumber(getDayMacros().kcal, lang)} kcal`,
      detail: tx("Vandaag geconsumeerd", "Consumed today"),
      accent: "is-orange",
      loading
    },
    {
      id: "facts",
      icon: "⚖️",
      tab: "facts",
      title: "Facts",
      value: facts.value || tx("–", "–"),
      detail: facts.detail || tx("Nog geen meting · Tik om toe te voegen", "No measurement · Tap to add"),
      accent: "is-purple",
      loading: loading || Boolean(facts.loading)
    },
    {
      id: "focus",
      icon: "🎯",
      tab: "focus",
      title: "Focus",
      value: focus.value || tx("–", "–"),
      detail: focus.detail || tx("Nog geen doel · Tik om toe te voegen", "No active goal · Tap to add"),
      accent: "is-blue",
      loading: loading || Boolean(focus.loading)
    },
    {
      id: "friends",
      icon: "👥",
      tab: "friends",
      title: "Friends",
      value: tx("Vrienden", "Friends"),
      detail: tx("Bekijk activiteiten", "View activity"),
      accent: "is-navy",
      loading: false
    }
  ];
}

function renderHabitTrackers() {
  const trackers = window.getFocusHabitTrackers?.() || [];
  if (!trackers.length) return "";
  const pending = trackers.filter((tracker) => tracker.due && tracker.current < tracker.target).length;
  const pendingLabel = pending
    ? `${pending} ${tx("te volgen", "due")}`
    : tx("Alles bijgewerkt", "All up to date");

  return `<section class="emp-pulse-trackers" aria-label="${tx("Gewoonte-trackers", "Habit trackers")}">
    <header>
      <strong>${tx("Trackers", "Trackers")}</strong>
      <span class="${pending ? "is-due" : ""}">${esc(pendingLabel)}</span>
    </header>
    <div class="emp-pulse-tracker-list">
      ${trackers.map((tracker) => {
        const current = Math.max(0, Number(tracker.current) || 0);
        const target = Math.max(1, Number(tracker.target) || 1);
        const complete = current >= target;
        const status = complete
          ? tx("Klaar voor deze periode", "Complete for this period")
          : tracker.due
            ? tx("Vandaag te volgen", "Due now")
            : `${tx("Volgende herinnering", "Next reminder")}: ${esc(tracker.label)}`;
        return `<div class="emp-pulse-tracker-row">
          <div class="emp-pulse-tracker-copy">
            <strong>${esc(tracker.title)}</strong>
            <span>${formatNumber(current, appContext().lang)} / ${formatNumber(target, appContext().lang)} ${esc(tracker.unit || "")}</span>
            <small class="${tracker.due && !complete ? "is-due" : ""}">${status}</small>
          </div>
          <div class="emp-pulse-tracker-actions">
            <button type="button" data-pulse-tracker="${esc(tracker.id)}" data-delta="-1"
              aria-label="${tx("Voortgang verlagen", "Decrease progress")}" ${!tracker.due || current <= 0 ? "disabled" : ""}>−</button>
            <button type="button" data-pulse-tracker="${esc(tracker.id)}" data-delta="1"
              aria-label="${tx("Tracker bijwerken", "Update tracker")}" ${!tracker.due || complete ? "disabled" : ""}>+</button>
          </div>
        </div>`;
      }).join("")}
    </div>
  </section>`;
}

function renderSettings() {
  if (!settingsOpen) return "";
  const tiles = pulseTiles();
  const selectedInputs = new Set(selectedReadinessInputs());
  const allTiles = tileData(appContext().date, false);

  return `<div class="emp-pulse-overlay" data-pulse-close="1">
    <section class="emp-pulse-settings" role="dialog" aria-modal="true" aria-labelledby="pulseSettingsTitle">
      <header><div><span aria-hidden="true">⚙</span><h2 id="pulseSettingsTitle">${tx("Pulse aanpassen", "Customize Pulse")}</h2></div>
        <button type="button" data-pulse-action="close-settings" aria-label="${tx("Sluiten", "Close")}" title="${tx("Sluiten", "Close")}">×</button>
      </header>
      <p>${tx("Kies welke modulesamenvattingen zichtbaar zijn.", "Choose which module summaries are visible.")}</p>
      <div class="emp-pulse-settings-grid">
        ${allTiles.map((tile) => `<label class="emp-pulse-setting">
          <input type="checkbox" data-pulse-toggle="${tile.id}" ${tiles[tile.id] ? "checked" : ""}>
          <span aria-hidden="true">${tile.icon}</span><span>${esc(tile.title)}</span>
        </label>`).join("")}
      </div>
      <div class="emp-pulse-readiness-settings">
        <strong>${tx("Readiness-berekening", "Readiness calculation")}</strong>
        <p>${tx("Kies welke bijgehouden gegevens meetellen in je score.", "Choose which tracked inputs contribute to your score.")}</p>
        <div class="emp-pulse-settings-grid">
          ${READINESS_INPUTS.map((input) => `<label class="emp-pulse-setting">
            <input type="checkbox" data-pulse-readiness-input="${input.id}" ${selectedInputs.has(input.id) ? "checked" : ""}>
            <span>${tx(input.nl, input.en)}</span>
          </label>`).join("")}
        </div>
      </div>
      <button type="button" class="emp-pulse-save" data-pulse-action="save-settings">${tx("Opslaan", "Save")}</button>
    </section>
  </div>`;
}

function renderBalance({ macros, fitness, readiness, loading }) {
  const targetPercent = Math.min(100, (macros.kcal / macros.targetKcal) * 100);
  const workoutCount = Math.max(0, Number(fitness.workoutCount) || 0);
  const workoutLabel = appContext().lang === "en"
    ? `${workoutCount} workout${workoutCount === 1 ? "" : "s"} completed`
    : `${workoutCount} workout${workoutCount === 1 ? "" : "s"} voltooid`;
  const macrosMarkup = `
    <span title="${tx("Eiwit", "Protein")}">🐟 ${formatNumber(macros.protein)}g</span>
    <span title="${tx("Koolhydraten", "Carbohydrates")}">🌾 ${formatNumber(macros.carbs)}g</span>
    <span title="${tx("Vetten", "Fat")}">🥑 ${formatNumber(macros.fat)}g</span>
    <span title="${tx("Vezels", "Fiber")}">🥦 ${formatNumber(macros.fiber)}g</span>
  `;

  return `<section class="emp-pulse-balance" aria-labelledby="pulseBalanceTitle" aria-busy="${loading}">
    <div class="emp-pulse-balance-heading">
      <strong id="pulseBalanceTitle">${tx("Vandaag in balans", "Today in balance")}</strong>
      ${loading
        ? `<span class="emp-pulse-skeleton emp-pulse-skeleton--readiness" aria-hidden="true"></span>`
        : `<span><b>${readiness.score}%</b> ${tx("Readiness", "Readiness")} · ${esc(readiness.quality)}</span>`}
    </div>
    <div class="emp-pulse-balance-body">
      <div class="emp-pulse-ring" role="img"
        aria-label="${loading ? tx("Readiness wordt geladen", "Readiness loading") : `${readiness.score}% ${tx("readiness", "readiness")}`}"
        style="--pulse-score:${readiness.score}%">
        ${loading
          ? `<span class="emp-pulse-skeleton emp-pulse-skeleton--ring" aria-hidden="true"></span>`
          : `<span>${readiness.score}%</span>`}
      </div>
      <div class="emp-pulse-balance-copy">
        <button type="button" class="emp-pulse-balance-fuel" data-pulse-tab="fuel"
          aria-label="${tx("Open Fuel voor calorieën en macro's", "Open Fuel for calories and macros")}">
          ${loading
            ? `<span class="emp-pulse-skeleton emp-pulse-skeleton--kcal" aria-hidden="true"></span>
               <span class="emp-pulse-skeleton emp-pulse-skeleton--macros" aria-hidden="true"></span>`
            : `<span class="emp-pulse-kcal">${formatNumber(macros.kcal)} / ${formatNumber(macros.targetKcal)} kcal</span>
               <span class="emp-pulse-macro-line" aria-hidden="true"><span style="width:${targetPercent}%"></span></span>
               <span class="emp-pulse-macros">${macrosMarkup}</span>`}
        </button>
        <button type="button" class="emp-pulse-workouts" data-pulse-tab="fitness">
          <span aria-hidden="true">${fitness.icon || "🏋️"}</span>
          <span>${esc(workoutLabel)}</span><span class="emp-pulse-workout-arrow" aria-hidden="true">›</span>
        </button>
      </div>
    </div>
  </section>`;
}

function render() {
  const root = document.getElementById("empPulseView");
  if (!root || !document.body.classList.contains("emp-v2027-shell-active") || document.getElementById("tabDashboard")?.classList.contains("hidden")) return;

  const { date, userData = {} } = appContext();
  const facts = window.getFactsPulseSummary?.() || {};
  const focus = window.getFocusPulseSummary?.() || {};
  const loading = Boolean(facts.loading || focus.loading);
  const macros = getDayMacros();
  const readiness = getReadiness(userData);
  const fitness = window.getFitnessPulseSummary?.(date) || {};
  const visible = pulseTiles();
  const tiles = tileData(date, loading);

  root.innerHTML = `<section class="emp-pulse-shell">
    <header class="emp-pulse-header">
      <div class="emp-pulse-title">
        <span aria-hidden="true">⌁</span><h1>Pulse</h1>
        <button type="button" data-pulse-action="settings"
          aria-label="${tx("Pulse aanpassen", "Customize Pulse")}"
          title="${tx("Pulse aanpassen", "Customize Pulse")}">⚙</button>
      </div>
    </header>
    ${renderBalance({ macros, fitness, readiness, loading })}
    <div class="emp-pulse-grid" aria-label="${tx("Pulse-overzicht", "Pulse overview")}">
      ${tiles.filter((tile) => visible[tile.id]).map((tile) => `<button type="button"
        class="emp-pulse-tile ${tile.accent} ${tile.loading ? "is-loading" : ""}"
        data-pulse-tab="${tile.tab}" data-tile="${tile.id}" aria-busy="${tile.loading}">
        <span class="emp-pulse-tile-heading">
          <span class="emp-pulse-tile-icon" aria-hidden="true">${tile.icon}</span>
          <span class="emp-pulse-tile-title">${esc(tile.title)}</span>
        </span>
        ${tile.loading
          ? `<span class="emp-pulse-skeleton emp-pulse-skeleton--value" aria-hidden="true"></span>
             <span class="emp-pulse-skeleton emp-pulse-skeleton--detail" aria-hidden="true"></span>`
          : `<strong class="emp-pulse-tile-value">${esc(tile.value)}</strong>
             <span class="emp-pulse-tile-detail">${esc(tile.detail)}</span>`}
      </button>`).join("")}
    </div>
    ${renderHabitTrackers()}
    ${renderSettings()}
  </section>`;
}

function openFirstModuleScreen(tab) {
  window.switchV2027Tab?.(tab);
  if (tab === "fitness") window.switchFitnessSubtab?.("log");
  else if (tab === "fuel") window.switchFuelSubtab?.("diary");
  else if (tab === "facts") window.openFactsHome?.();
  else if (tab === "focus") window.openFocusHome?.();
}

function handleClick(event) {
  const trackerButton = event.target.closest("[data-pulse-tracker]");
  if (trackerButton) {
    const updateTracker = window.adjustFocusHabitTracker;
    if (typeof updateTracker === "function") {
      void updateTracker(trackerButton.dataset.pulseTracker, Number(trackerButton.dataset.delta) || 0)
        .then(() => render());
    }
    return;
  }
  const action = event.target.closest("[data-pulse-action]")?.dataset.pulseAction;
  if (action === "settings") {
    settingsOpen = true;
    render();
  } else if (action === "close-settings" || event.target.matches("[data-pulse-close]")) {
    settingsOpen = false;
    render();
  } else if (action === "save-settings") {
    const root = document.getElementById("empPulseView");
    const visibility = Object.fromEntries(TILE_IDS.map((id) => [
      id,
      root?.querySelector(`[data-pulse-toggle="${id}"]`)?.checked === true
    ]));
    const inputs = [...(root?.querySelectorAll("[data-pulse-readiness-input]:checked") || [])]
      .map((input) => input.dataset.pulseReadinessInput);
    const save = window.savePulseTiles;
    if (typeof save !== "function") {
      window.showToast?.(tx("Opslaan is niet beschikbaar.", "Saving is unavailable."), "bg-rose-600");
      return;
    }
    void save(visibility, inputs).then(() => {
      settingsOpen = false;
      render();
    }).catch((error) => {
      console.error("[pulse] Could not save settings:", error);
      window.showToast?.(tx("Pulse-instellingen konden niet worden opgeslagen.", "Pulse settings could not be saved."), "bg-rose-600");
    });
  } else {
    const tab = event.target.closest("[data-pulse-tab]")?.dataset.pulseTab;
    if (tab) openFirstModuleScreen(tab);
  }
}

window.renderPulsePage = render;
document.getElementById("empPulseView")?.addEventListener("click", handleClick);
window.addEventListener("empulse:pulse-data-updated", render);
