import { auth, db, collection, deleteDoc, doc, getDocs, setDoc } from "./config/firebase.js";

const GOAL_TYPES = ["weight", "fitness", "nutrition", "cardio", "habit"];
let context = null;
let ownerKey = "";
let goals = [];
let factsWeightDoc = { activeGoal: null, goalHistory: [] };
let latestFactsWeight = null;
let settings = { defaultVisibility: "private", sort: "deadline" };
let activeTab = "active";
let sortMode = "deadline";
let filterMode = "all";
let settingsOpen = false;
let formDraft = null;
let editingId = "";
let loading = false;
let loadGeneration = 0;
let lastLoadedAt = 0;

function lang() {
  return context?.lang === "en" ? "en" : "nl";
}

function text(nl, en) {
  return lang() === "en" ? en : nl;
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
  })[char]);
}

function todayKey() {
  return context?.date || new Date().toISOString().slice(0, 10);
}

function ownerId() {
  return context?.userId || auth.currentUser?.uid || null;
}

function cacheKey() {
  return `empulse_focus_v1_${ownerId() || "local"}`;
}

function toast(message, color) {
  context?.showToast?.(message, color || "bg-emerald-600");
}

function docId(value) {
  return String(value || "").replaceAll("/", "_") || `goal-${Date.now()}`;
}

function createId() {
  return globalThis.crypto?.randomUUID?.() || `goal-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeGoal(raw, fallbackId) {
  const goal = raw && typeof raw === "object" ? raw : {};
  const status = goal.status === "achieved" || goal.completed ? "achieved" : "active";
  return {
    ...goal,
    id: docId(goal.id || fallbackId || createId()),
    goalType: GOAL_TYPES.includes(goal.goalType) ? goal.goalType : "habit",
    title: String(goal.title || ""),
    currentVal: Number(goal.currentVal ?? goal.startVal ?? 0) || 0,
    startVal: Number(goal.startVal ?? goal.currentVal ?? 0) || 0,
    targetVal: Number(goal.targetVal ?? 1) || 1,
    unit: String(goal.unit || ""),
    targetDate: String(goal.targetDate || ""),
    freq: String(goal.freq || "weekly"),
    timelineMode: goal.timelineMode === "recurring"
      || (!goal.timelineMode && ["daily", "weekly", "monthly"].includes(goal.freq) && !["weight", "waist", "exercise"].includes(goal.goalType))
      ? "recurring"
      : "deadline",
    visibility: goal.visibility === "friends" ? "friends" : "private",
    status,
    completed: status === "achieved",
    createdAt: goal.createdAt || new Date().toISOString()
  };
}

function localState() {
  try {
    const raw = localStorage.getItem(cacheKey());
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    console.error("[focus] Could not read local Focus cache:", error);
    return null;
  }
}

function saveLocalState() {
  try {
    localStorage.setItem(cacheKey(), JSON.stringify({ goals, factsWeightDoc, latestFactsWeight, settings }));
  } catch (error) {
    console.error("[focus] Could not save local Focus cache:", error);
    toast(text("Focus kon niet lokaal worden opgeslagen.", "Focus could not be saved locally."), "bg-rose-600");
  }
  window.dispatchEvent(new CustomEvent("empulse:pulse-data-updated"));
}

function formatDate(value) {
  if (!value) return text("Geen deadline", "No deadline");
  const date = new Date(`${value}T12:00:00`);
  if (Number.isNaN(date.getTime())) return esc(value);
  return date.toLocaleDateString(lang() === "en" ? "en-GB" : "nl-BE", {
    day: "numeric", month: "short", year: "numeric"
  });
}

function typeLabel(type) {
  const labels = {
    weight: ["Gewicht", "Weight"],
    fitness: ["Fitness", "Fitness"],
    nutrition: ["Voeding", "Nutrition"],
    cardio: ["Cardio", "Cardio"],
    habit: ["Gewoonte", "Habit"]
  };
  return labels[type]?.[lang() === "en" ? 1 : 0] || type;
}

function typeIcon(type) {
  return { weight: "⚖️", fitness: "🏋️", nutrition: "🍏", cardio: "🏃", habit: "🎯" }[type] || "🎯";
}

function normalizedLegacyGoals() {
  return (Array.isArray(context?.userData?.goals) ? context.userData.goals : [])
    .filter((goal) => goal && String(goal.id) !== "weight")
    .map((goal, index) => normalizeGoal(goal, `legacy-${index}`));
}

function factsWeightGoal() {
  const goal = factsWeightDoc?.activeGoal;
  if (!goal) return null;
  return normalizeGoal({
    id: "weight",
    goalType: "weight",
    title: goal.title || `${text("Gewichtsdoel naar", "Weight goal to")} ${goal.targetWeightKg} kg`,
    startVal: goal.startWeightKg,
    currentVal: latestFactsWeight?.value ?? goal.startWeightKg,
    targetVal: goal.targetWeightKg,
    unit: "kg",
    targetDate: goal.targetDate,
    visibility: goal.visibility,
    status: goal.status || "active",
    timelineMode: "deadline",
    syncWithFacts: true,
    factsLinked: true,
    createdAt: goal.startDate || new Date().toISOString()
  }, "weight");
}

function factHistoryGoals() {
  return (Array.isArray(factsWeightDoc?.goalHistory) ? factsWeightDoc.goalHistory : [])
    .map((goal, index) => normalizeGoal({
      ...goal,
      id: `facts-weight-${goal.achievedDate || index}`,
      goalType: "weight",
      title: goal.title || `${text("Gewichtsdoel naar", "Weight goal to")} ${goal.targetWeightKg} kg`,
      startVal: goal.startWeightKg,
      currentVal: goal.targetWeightKg,
      targetVal: goal.targetWeightKg,
      unit: "kg",
      targetDate: goal.targetDate,
      achievedDate: goal.achievedDate,
      status: "achieved",
      completed: true,
      factsLinked: true
    }, `facts-weight-${index}`));
}

function allGoals() {
  const weight = factsWeightGoal();
  return [...(weight ? [weight] : []), ...goals];
}

function mirrorGoals() {
  return allGoals().filter((goal) => goal.status === "active").map((goal) => ({ ...goal }));
}

function dispatchWeightGoalChange() {
  window.dispatchEvent(new CustomEvent("empulse:weight-goal-changed", {
    detail: {
      userId: ownerId(),
      activeGoal: factsWeightDoc.activeGoal || null,
      goalHistory: Array.isArray(factsWeightDoc.goalHistory) ? factsWeightDoc.goalHistory : []
    }
  }));
}

async function syncLegacyGoals(periodProgress = null) {
  await context?.syncUserGoals?.(mirrorGoals(), periodProgress);
}

async function loadRemoteState(uid, generation) {
  try {
    const [goalsSnapshot, settingsSnapshot, logsSnapshot] = await Promise.all([
      getDocs(collection(db, "users", uid, "goals")),
      getDocs(collection(db, "users", uid, "factsLogs")),
      getDocs(collection(db, "users", uid, "settings"))
    ]);
    if (generation !== loadGeneration) return;

    const remoteGoals = new Map(goalsSnapshot.docs.map((entry) => [entry.id, entry.data()]));
    factsWeightDoc = remoteGoals.has("weight")
      ? { activeGoal: null, goalHistory: [], ...remoteGoals.get("weight") }
      : { activeGoal: null, goalHistory: [] };

    const weightReadings = logsSnapshot.docs
      .map((entry) => ({ date: entry.id, ...entry.data() }))
      .filter((entry) => Number.isFinite(Number(entry.weightKg)))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    latestFactsWeight = weightReadings.length
      ? { date: weightReadings[0].date, value: Number(weightReadings[0].weightKg) }
      : null;

    const focusSettings = settingsSnapshot.docs.find((entry) => entry.id === "focus")?.data();
    const profileVisibility = context?.userData?.profile?.defaultVisibility === "friends" ? "friends" : "private";
    settings = {
      defaultVisibility: focusSettings?.defaultVisibility === "friends" ? "friends"
        : focusSettings?.defaultVisibility === "private" ? "private" : profileVisibility,
      sort: ["deadline", "recent", "progress"].includes(focusSettings?.sort) ? focusSettings.sort : "deadline"
    };
    sortMode = settings.sort;

    const legacy = normalizedLegacyGoals();
    const missingLegacy = legacy.filter((goal) => !remoteGoals.has(goal.id));
    if (missingLegacy.length) {
      await Promise.all(missingLegacy.map((goal) => setDoc(
        doc(db, "users", uid, "goals", goal.id),
        { ...goal, ownerId: uid, updatedAt: new Date().toISOString() },
        { merge: true }
      )));
      for (const goal of missingLegacy) remoteGoals.set(goal.id, goal);
    }

    goals = [...remoteGoals.entries()]
      .filter(([id]) => id !== "weight")
      .map(([id, data]) => normalizeGoal({ ...data, id }, id));
    lastLoadedAt = Date.now();
    saveLocalState();
    render();
    if (missingLegacy.length) await syncLegacyGoals();
  } catch (error) {
    console.error("[focus] Could not load Focus goals:", error);
    lastLoadedAt = Date.now();
    toast(text("Doelen konden niet volledig uit de cloud worden geladen; lokale gegevens worden getoond.", "Goals could not fully load from the cloud; showing local data."), "bg-amber-600");
    render();
  } finally {
    if (generation === loadGeneration) {
      loading = false;
      render();
      window.dispatchEvent(new CustomEvent("empulse:pulse-data-updated"));
    }
  }
}

function ensureOwnerState() {
  const nextOwner = ownerId() || "local";
  if (ownerKey === nextOwner) return;
  ownerKey = nextOwner;
  loadGeneration += 1;
  loading = Boolean(ownerId());
  lastLoadedAt = 0;
  const cached = localState();
  goals = (cached?.goals || normalizedLegacyGoals()).map((goal) => normalizeGoal(goal));
  factsWeightDoc = cached?.factsWeightDoc || { activeGoal: null, goalHistory: [] };
  latestFactsWeight = cached?.latestFactsWeight || null;
  settings = {
    defaultVisibility: cached?.settings?.defaultVisibility === "friends" ? "friends"
      : cached?.settings?.defaultVisibility === "private" ? "private"
        : (context?.userData?.profile?.defaultVisibility === "friends" ? "friends" : "private"),
    sort: ["deadline", "recent", "progress"].includes(cached?.settings?.sort) ? cached.settings.sort : "deadline"
  };
  sortMode = settings.sort;
  if (ownerId()) {
    const generation = loadGeneration;
    void loadRemoteState(ownerId(), generation);
  }
}

function goalProgress(goal) {
  const current = goal.factsLinked
    ? (latestFactsWeight?.value ?? Number(goal.currentVal || goal.startVal || 0))
    : goal.timelineMode === "recurring"
      ? currentPeriodProgress(goal)
      : Number(goal.currentVal || 0);
  const target = Number(goal.targetVal || 0);
  const start = Number(goal.startVal ?? current);
  const distance = Math.abs(target - start);
  const progressed = target < start ? start - current : current - start;
  const percent = distance > 0 ? Math.max(0, Math.min(100, Math.round((progressed / distance) * 100))) : (current >= target ? 100 : 0);
  return { current, target, percent };
}

function currentPeriodKey(goal) {
  const date = new Date(`${todayKey()}T12:00:00`);
  if (goal.freq === "monthly") return todayKey().slice(0, 7);
  if (goal.freq === "weekly") {
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    return date.toISOString().slice(0, 10);
  }
  return todayKey();
}

function currentPeriodProgress(goal) {
  const dayProgress = context?.userData?.days?.[todayKey()]?.dailyGoalsProgress?.[goal.id];
  if (goal.freq === "daily" && dayProgress !== undefined) {
    if (dayProgress && typeof dayProgress === "object") {
      return Math.max(Number(dayProgress.value) || 0, dayProgress.done ? Number(goal.targetVal || 1) : 0);
    }
    return dayProgress ? Number(goal.targetVal || 1) : 0;
  }
  const key = currentPeriodKey(goal);
  return Number(goal.progressByPeriod?.[key] || 0);
}

function visibleGoals(status) {
  let list = allGoals().filter((goal) => goal.status === status);
  if (status === "active" && filterMode === "shared") list = list.filter((goal) => goal.visibility === "friends");
  if (sortMode === "recent") list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  else if (sortMode === "progress") list.sort((a, b) => goalProgress(b).percent - goalProgress(a).percent);
  else list.sort((a, b) => String(a.targetDate || "9999-99-99").localeCompare(String(b.targetDate || "9999-99-99")));
  return list;
}

function renderHeader() {
  const tabs = [
    ["active", "◎", ["Actief", "Active"]],
    ["new", "+", ["Nieuw doel", "New goal"]],
    ["shared", "👥", ["Gedeeld", "Shared"]],
    ["achieved", "🏆", ["Behaald", "Achieved"]]
  ];
  const settingsLabel = text("Focus-instellingen", "Focus settings");
  const newLabel = text("Nieuw doel", "New goal");
  return `<header class="emp-focus-header">
    <div class="emp-focus-title-row">
      <div class="emp-focus-title">
        <span class="emp-focus-badge" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1" fill="currentColor"/></svg></span>
        <h1>Focus</h1>
      </div>
      <nav class="emp-focus-subnav" role="tablist" aria-label="${text("Focus-onderdelen", "Focus sections")}">
        ${tabs.map(([id, icon, label]) => `<button type="button" class="emp-focus-tab ${activeTab === id ? "is-active" : ""}" role="tab" data-focus-tab="${id}" aria-selected="${activeTab === id}" aria-label="${label[lang() === "en" ? 1 : 0]}" title="${label[lang() === "en" ? 1 : 0]}"><span aria-hidden="true">${icon}</span></button>`).join("")}
      </nav>
      <button type="button" class="emp-focus-icon-btn" data-focus-action="settings" aria-label="${settingsLabel}" title="${settingsLabel}">⚙</button>
      ${activeTab === "new"
        ? `<button type="button" class="emp-focus-icon-btn" data-focus-action="close-new" aria-label="${text("Terug naar actieve doelen", "Back to active goals")}" title="${text("Sluiten", "Close")}">×</button>`
        : `<button type="button" class="emp-focus-plus" data-focus-action="new" aria-label="${newLabel}" title="${newLabel}">+</button>`}
    </div>
  </header>`;
}

function sortLabel() {
  return {
    deadline: text("Sorteer op deadline", "Sort by deadline"),
    recent: text("Sorteer op recent", "Sort by newest"),
    progress: text("Sorteer op voortgang", "Sort by progress")
  }[sortMode];
}

function renderMeta(goal) {
  const privateLabel = text("Privé", "Private");
  const sharedLabel = text("Gedeeld met vrienden", "Shared with friends");
  const visibility = goal.visibility === "friends"
    ? `<span class="emp-focus-tag" title="${sharedLabel}" aria-label="${sharedLabel}">👥</span>`
    : `<span class="emp-focus-tag" title="${privateLabel}" aria-label="${privateLabel}">🔒</span>`;
  const factsSync = goal.factsLinked
    ? `<span class="emp-focus-tag emp-focus-sync" title="${text("Gekoppeld aan Facts", "Synced with Facts")}" aria-label="${text("Gekoppeld aan Facts", "Synced with Facts")}">↔ Facts</span>`
    : "";
  return `${visibility}${factsSync}`;
}

function renderGoalCard(goal, achieved = false) {
  const { current, target, percent } = goalProgress(goal);
  const title = esc(goal.title || typeLabel(goal.goalType));
  const unit = esc(goal.unit || (goal.goalType === "weight" ? "kg" : ""));
  const deadline = goal.timelineMode === "recurring"
    ? `${text("Herhaalt", "Repeats")}: ${({
      daily: text("dagelijks", "daily"),
      weekly: text("wekelijks", "weekly"),
      monthly: text("maandelijks", "monthly")
    })[goal.freq] || esc(goal.freq)}`
    : `${text("Deadline", "Deadline")}: ${formatDate(goal.achievedDate || goal.targetDate)}`;
  const id = esc(goal.id);
  const dateText = `${text("Nu", "Now")}: ${current} ${unit} · ${text("Doel", "Target")}: ${target} ${unit}`;
  const completeLabel = goal.timelineMode === "recurring"
    ? text("Rond deze periode af", "Complete this period")
    : text("Markeer als behaald", "Mark as achieved");
  const actions = achieved
    ? `<button type="button" class="emp-focus-card-action" data-focus-action="repeat" data-id="${id}" aria-label="${text("Nieuw doel op basis hiervan", "Create a follow-up goal")}" title="${text("Nieuw doel", "New goal")}">＋</button>`
    : `<button type="button" class="emp-focus-card-action" data-focus-action="complete" data-id="${id}" aria-label="${completeLabel}" title="${completeLabel}">✓</button>
       <button type="button" class="emp-focus-card-action" data-focus-action="edit" data-id="${id}" aria-label="${text("Doel bewerken", "Edit goal")}" title="${text("Bewerken", "Edit")}">✎</button>
       <button type="button" class="emp-focus-card-action is-danger" data-focus-action="delete" data-id="${id}" aria-label="${text("Doel verwijderen", "Delete goal")}" title="${text("Verwijderen", "Delete")}">⌫</button>`;
  const progressControls = !achieved && !goal.factsLinked
    ? `<div class="emp-focus-progress-actions">
        <button type="button" data-focus-action="adjust" data-id="${id}" data-delta="-1" aria-label="${text("Voortgang verlagen", "Decrease progress")}" title="${text("Verlaag voortgang", "Decrease progress")}">−</button>
        <button type="button" data-focus-action="adjust" data-id="${id}" data-delta="1" aria-label="${text("Voortgang verhogen", "Increase progress")}" title="${text("Voeg voortgang toe", "Add progress")}">+</button>
      </div>`
    : "";
  return `<article class="emp-focus-card ${achieved ? "is-achieved" : ""}">
    <div class="emp-focus-card-heading">
      <div class="emp-focus-card-title">
        <span aria-hidden="true">${achieved ? "🏆" : typeIcon(goal.goalType)}</span>
        <div><h3>${title}</h3><p>${esc(typeLabel(goal.goalType))}</p></div>
      </div>
      <div class="emp-focus-card-actions">${renderMeta(goal)}${actions}</div>
    </div>
    <div class="emp-focus-progress" role="progressbar" aria-valuenow="${percent}" aria-valuemin="0" aria-valuemax="100" aria-label="${text("Doelvoortgang", "Goal progress")}">
      <span style="width:${percent}%"></span>
    </div>
    <div class="emp-focus-card-meta">
      <span>${esc(dateText)} <strong>(${percent}%)</strong></span>
      <span>${deadline}</span>
    </div>
    ${progressControls}
  </article>`;
}

function renderListHeading(title, count, options = {}) {
  const filterTitle = sortLabel();
  const filterModeLabel = filterMode === "shared"
    ? text("Toon alle doelen", "Show all goals")
    : text("Toon gedeelde doelen", "Show shared goals");
  return `<div class="emp-focus-list-heading">
    <div><h2>${title}</h2><span>${count}</span></div>
    <div class="emp-focus-heading-actions">
      ${options.filter ? `<button type="button" data-focus-action="filter" aria-label="${filterModeLabel}" title="${filterModeLabel}">☷</button>` : ""}
      <button type="button" data-focus-action="sort" aria-label="${filterTitle}" title="${filterTitle}">⇅</button>
    </div>
  </div>`;
}

function renderEmpty(title, description) {
  return `<section class="emp-focus-empty"><span aria-hidden="true">◎</span><h3>${title}</h3><p>${description}</p></section>`;
}

function renderActive() {
  const list = visibleGoals("active");
  const count = allGoals().filter((goal) => goal.status === "active").length;
  const title = text("Mijn doelen", "My goals");
  const countLabel = `${count} ${text("actieve doelen", "active goals")}`;
  const cards = list.map((goal) => renderGoalCard(goal)).join("");
  return `<section class="emp-focus-content">
    ${renderListHeading(title, countLabel, { filter: true })}
    ${cards || renderEmpty(text("Nog geen actieve doelen", "No active goals yet"), text("Maak een doel aan om je voortgang hier te volgen.", "Create a goal to track your progress here."))}
  </section>`;
}

function renderNewGoal() {
  const draft = formDraft || createDraft();
  const isWeight = draft.goalType === "weight";
  const unitOptions = {
    weight: "kg",
    fitness: "kg",
    nutrition: "g / dag",
    cardio: "km",
    habit: text("keer / week", "times / week")
  };
  const labels = {
    title: text("Doelnaam", "Goal name"),
    current: isWeight ? text("Huidig gewicht (kg)", "Current weight (kg)") : text("Huidige voortgang", "Current progress"),
    target: isWeight ? text("Streefgewicht (kg)", "Target weight (kg)") : text("Doelwaarde", "Target value"),
    date: text("Streefdatum / deadline", "Target date / deadline"),
    exercise: text("Oefening", "Exercise"),
    unit: text("Eenheid", "Unit"),
    timeline: text("Tijdlijn", "Timeline"),
    deadline: text("Deadline", "Deadline"),
    recurring: text("Herhalend", "Recurring"),
    daily: text("Dagelijks", "Daily"),
    weekly: text("Wekelijks", "Weekly"),
    monthly: text("Maandelijks", "Monthly")
  };
  const sharedChoice = text("Gedeeld met vrienden", "Shared with friends");
  return `<section class="emp-focus-content">
    <form class="emp-focus-form-card" data-focus-form="goal">
      <div class="emp-focus-form-heading"><h2>${text("Nieuw doel aanmaken", "Create a new goal")}</h2></div>
      <fieldset class="emp-focus-type-fieldset">
        <legend>${text("Type doel kiezen", "Choose a goal type")}</legend>
        <div class="emp-focus-type-pills">
          ${GOAL_TYPES.map((type) => `<button type="button" class="emp-focus-type-pill ${draft.goalType === type ? "is-active" : ""}" data-focus-type="${type}" aria-pressed="${draft.goalType === type}" ${editingId ? "disabled" : ""}><span aria-hidden="true">${typeIcon(type)}</span>${esc(typeLabel(type))}</button>`).join("")}
        </div>
      </fieldset>
      <label class="emp-focus-field">${labels.title}<input type="text" name="title" maxlength="100" required value="${esc(draft.title)}" placeholder="${text("Bijv. 5 km lopen binnen 25 min", "e.g. Run 5 km in under 25 min")}"></label>
      ${draft.goalType === "fitness" ? `<label class="emp-focus-field">${labels.exercise}<input type="text" name="exercise" maxlength="80" value="${esc(draft.exercise || "")}" placeholder="${text("Bijv. Deadlift", "e.g. Deadlift")}"></label>` : ""}
      <div class="emp-focus-value-grid">
        <label class="emp-focus-field">${labels.current}<input type="number" name="currentVal" min="0" step="${isWeight ? "0.1" : "1"}" required value="${esc(draft.currentVal)}"></label>
        <label class="emp-focus-field">${labels.target}<input type="number" name="targetVal" min="${isWeight ? "20" : "0.1"}" step="${isWeight ? "0.1" : "1"}" required value="${esc(draft.targetVal)}"></label>
      </div>
      ${!isWeight ? `<label class="emp-focus-field">${labels.unit}<input type="text" name="unit" maxlength="24" value="${esc(draft.unit || unitOptions[draft.goalType])}" placeholder="${esc(unitOptions[draft.goalType])}"></label>` : ""}
      <div class="emp-focus-sync-note">
        <span class="emp-focus-toggle ${isWeight ? "is-on" : "is-off"}" role="switch" aria-checked="${isWeight}" aria-disabled="true" aria-label="${text("Synchroniseren met Facts", "Sync with Facts")}" title="${text("Synchronisatie voor gewicht is automatisch", "Weight synchronization is automatic")}"><i></i></span>
        <span>${isWeight ? text("Gewichtsdoelen gebruiken automatisch dezelfde bron als Facts.", "Weight goals automatically use the same source as Facts.") : text("Facts-synchronisatie is beschikbaar voor gewichtsdoelen.", "Facts sync is available for weight goals.")}</span>
        ${isWeight ? `<span class="emp-focus-sync-badge">↔ Facts</span>` : ""}
      </div>
      ${draft.timelineMode === "recurring" || draft.goalType === "habit" ? `<label class="emp-focus-field">${text("Frequentie", "Frequency")}<select name="freq"><option value="daily" ${draft.freq === "daily" ? "selected" : ""}>${labels.daily}</option><option value="weekly" ${draft.freq === "weekly" ? "selected" : ""}>${labels.weekly}</option><option value="monthly" ${draft.freq === "monthly" ? "selected" : ""}>${labels.monthly}</option></select></label>` : ""}
      <fieldset class="emp-focus-choice-fieldset">
        <legend>${text("Zichtbaarheid", "Visibility")}</legend>
        <label><input type="radio" name="visibility" value="private" ${draft.visibility === "private" ? "checked" : ""}><span>🔒</span>${text("Privé", "Private")}</label>
        <label><input type="radio" name="visibility" value="friends" ${draft.visibility === "friends" ? "checked" : ""}><span>👥</span>${sharedChoice}</label>
        <p>${text("Gedeelde doelen blijven privé totdat er een vriendenlijst beschikbaar is.", "Shared goals stay private until a friends list is available.")}</p>
      </fieldset>
      <fieldset class="emp-focus-choice-fieldset">
        <legend>${labels.timeline}</legend>
        <label><input type="radio" name="timelineMode" value="deadline" ${draft.timelineMode !== "recurring" ? "checked" : ""}><span>▣</span>${labels.deadline}</label>
        <label><input type="radio" name="timelineMode" value="recurring" ${draft.timelineMode === "recurring" ? "checked" : ""} ${isWeight ? "disabled" : ""}><span>↻</span>${labels.recurring}</label>
      </fieldset>
      ${draft.timelineMode === "recurring" && !isWeight ? "" : `<label class="emp-focus-field">${labels.date}<input type="date" name="targetDate" ${isWeight ? "required" : ""} value="${esc(draft.targetDate || todayKey())}"></label>`}
      <div class="emp-focus-form-actions">
        <button type="button" class="emp-focus-secondary-btn" data-focus-action="close-new" aria-label="${text("Annuleren", "Cancel")}" title="${text("Annuleren", "Cancel")}">×</button>
        <button type="submit" class="emp-focus-primary-btn"><span aria-hidden="true">✓</span>${text("Doel aanmaken", "Create goal")}</button>
      </div>
    </form>
  </section>`;
}

function renderShared() {
  window.ensureFriendFeedForFocus?.();
  const myShared = allGoals().filter((goal) => goal.status === "active" && goal.visibility === "friends" && goal.goalType !== "weight");
  const friendsShared = window.getFriendSharedGoals?.() || [];
  const friendCards = friendsShared.map((item) => {
    const payload = item.summaryPayload || {};
    const author = window.getFriendDisplayName?.(item.authorId) || text("Vriend", "Friend");
    return `<article class="emp-focus-card emp-focus-friend-goal">
      <div class="emp-focus-card-heading"><div class="emp-focus-card-title"><span aria-hidden="true">🎯</span><div><h3>${esc(payload.title || text("Gedeeld doel", "Shared goal"))}</h3><p>${esc(author)} · ${esc(payload.category || payload.goalType || text("Focus-doel", "Focus goal"))}</p></div></div><span class="emp-focus-tag" title="${text("Gedeeld met vrienden", "Shared with friends")}" aria-label="${text("Gedeeld met vrienden", "Shared with friends")}">👥</span></div>
      <p class="emp-focus-friend-summary">${esc(payload.summary || "")}</p>
      <div class="emp-focus-form-actions"><button type="button" class="emp-focus-primary-btn" data-focus-open-friend-activity="${esc(item.id)}">👏 ${text("Kudo of reactie", "Kudos or comment")}</button></div>
    </article>`;
  });
  return `<section class="emp-focus-content">
    ${renderListHeading(text("Gedeelde doelen", "Shared goals"), `${myShared.length + friendsShared.length} ${text("gedeeld", "shared")}`, { filter: false })}
    <div class="emp-focus-sharing-note"><span aria-hidden="true">👥</span><p>${text("Alleen doelen die expliciet met vrienden zijn gedeeld verschijnen hier. Gewicht en andere Facts-gegevens blijven privé.", "Only goals explicitly shared with friends appear here. Weight and other Facts data remain private.")}</p></div>
    ${myShared.length ? `<h3 class="emp-focus-social-heading">${text("Door jou gedeeld", "Shared by you")}</h3>${myShared.map((goal) => renderGoalCard(goal)).join("")}` : ""}
    ${friendCards.length ? `<h3 class="emp-focus-social-heading">${text("Gedeeld door vrienden", "Shared by friends")}</h3>${friendCards.join("")}` : ""}
    ${myShared.length + friendCards.length ? "" : renderEmpty(text("Nog geen gedeelde doelen", "No shared goals yet"), text("Deel een Focus-doel met vrienden of bekijk de Friends-tijdlijn.", "Share a Focus goal with friends or check the Friends timeline."))}
  </section>`;
}

function renderAchieved() {
  const archived = [
    ...allGoals().filter((goal) => goal.status === "achieved"),
    ...factHistoryGoals()
  ].sort((a, b) => String(b.achievedDate || b.updatedAt || "").localeCompare(String(a.achievedDate || a.updatedAt || "")));
  const countLabel = `${archived.length} ${text("mijlpalen behaald 🏆", "milestones achieved 🏆")}`;
  return `<section class="emp-focus-content">
    ${renderListHeading(text("Behaalde doelen", "Achieved goals"), countLabel, { filter: false })}
    ${archived.map((goal) => renderGoalCard(goal, true)).join("") || renderEmpty(text("Nog geen mijlpalen", "No milestones yet"), text("Behaalde doelen verschijnen hier als motivatie.", "Completed goals will appear here as motivation."))}
  </section>`;
}

function renderSettings() {
  const sortOptions = [
    ["deadline", text("Deadline", "Deadline")],
    ["recent", text("Nieuwste eerst", "Newest first")],
    ["progress", text("Meeste voortgang", "Most progress")]
  ];
  return `<div class="emp-focus-overlay" data-focus-overlay="settings">
    <section class="emp-focus-dialog" role="dialog" aria-modal="true" aria-labelledby="focusSettingsTitle">
      <div class="emp-focus-dialog-heading"><div><span aria-hidden="true">⚙</span><h2 id="focusSettingsTitle">${text("Focus-instellingen", "Focus settings")}</h2></div><button type="button" data-focus-action="close-settings" aria-label="${text("Sluiten", "Close")}">×</button></div>
      <label class="emp-focus-field">${text("Standaard zichtbaarheid", "Default visibility")}<select data-focus-setting="defaultVisibility"><option value="private" ${settings.defaultVisibility === "private" ? "selected" : ""}>🔒 ${text("Privé", "Private")}</option><option value="friends" ${settings.defaultVisibility === "friends" ? "selected" : ""}>👥 ${text("Gedeeld met vrienden", "Shared with friends")}</option></select></label>
      <label class="emp-focus-field">${text("Standaard sortering", "Default sort order")}<select data-focus-setting="sort">${sortOptions.map(([id, label]) => `<option value="${id}" ${settings.sort === id ? "selected" : ""}>${label}</option>`).join("")}</select></label>
      <p class="emp-focus-settings-note">${text("Gedeelde doelen worden pas zichtbaar voor anderen zodra de vriendenlijst beschikbaar is.", "Shared goals will only become visible to others once the friends list is available.")}</p>
      <div class="emp-focus-form-actions"><button type="button" class="emp-focus-primary-btn" data-focus-action="save-settings">${text("Opslaan", "Save")}</button></div>
    </section>
  </div>`;
}

function createDraft(goal = null) {
  const goalType = goal?.goalType || "weight";
  const weightCurrent = latestFactsWeight?.value
    ?? [...(context?.userData?.bodyMeasurements || [])].sort((a, b) => String(b.date).localeCompare(String(a.date))).find((item) => item.weight != null)?.weight
    ?? "";
  return {
    goalType,
    title: goal?.title || "",
    exercise: goal?.exercise || "",
    currentVal: goal?.currentVal ?? (goalType === "weight" ? weightCurrent : 0),
    targetVal: goal?.targetVal ?? "",
    unit: goal?.unit || "",
    targetDate: goal?.targetDate || todayKey(),
    freq: goal?.freq || "weekly",
    timelineMode: goal?.timelineMode || (goalType === "habit" ? "recurring" : "deadline"),
    visibility: goal?.visibility || settings.defaultVisibility
  };
}

function render() {
  const root = document.getElementById("empFocusView");
  if (!root || root.closest("#tabProgress")?.classList.contains("hidden")) return;
  const content = activeTab === "new" ? renderNewGoal()
    : activeTab === "shared" ? renderShared()
      : activeTab === "achieved" ? renderAchieved()
        : renderActive();
  root.innerHTML = `${renderHeader()}${loading ? `<div class="emp-focus-loading" role="status">${text("Doelen laden…", "Loading goals…")}</div>` : ""}${content}${settingsOpen ? renderSettings() : ""}`;
}

function bindRoot(root) {
  if (root.dataset.focusBound) return;
  root.dataset.focusBound = "true";
  root.addEventListener("click", handleClick);
  root.addEventListener("change", handleChange);
  root.addEventListener("submit", handleSubmit);
}

export function renderFocusPage(nextContext) {
  if (nextContext) context = nextContext;
  const root = document.getElementById("empFocusView");
  if (!root || root.closest("#tabProgress")?.classList.contains("hidden")) return;
  bindRoot(root);
  ensureOwnerState();
  if (ownerId() && !loading && Date.now() - lastLoadedAt > 30_000) {
    loading = true;
    const generation = ++loadGeneration;
    void loadRemoteState(ownerId(), generation);
  }
  render();
}

function updateDraftFromForm(form) {
  const read = (name) => form.querySelector(`[name="${name}"]`)?.value;
  formDraft = {
    ...(formDraft || createDraft()),
    title: read("title") ?? formDraft?.title ?? "",
    exercise: read("exercise") ?? formDraft?.exercise ?? "",
    currentVal: read("currentVal") ?? formDraft?.currentVal ?? 0,
    targetVal: read("targetVal") ?? formDraft?.targetVal ?? "",
    unit: read("unit") ?? formDraft?.unit ?? "",
    targetDate: read("targetDate") ?? formDraft?.targetDate ?? todayKey(),
    freq: read("freq") ?? formDraft?.freq ?? "weekly",
    visibility: form.querySelector('[name="visibility"]:checked')?.value || formDraft?.visibility || "private",
    timelineMode: form.querySelector('[name="timelineMode"]:checked')?.value || "deadline"
  };
}

function openNewGoal(goal = null) {
  activeTab = "new";
  formDraft = createDraft(goal);
  editingId = goal?.factsLinked ? "weight" : (goal?.id || "");
  render();
}

function findGoal(id) {
  if (id === "weight") return factsWeightGoal();
  return goals.find((goal) => goal.id === id);
}

function findStoredGoal(id) {
  return goals.find((goal) => goal.id === id);
}

function settingsRef(uid) {
  return doc(db, "users", uid, "settings", "focus");
}

async function saveFocusSettings() {
  const root = document.getElementById("empFocusView");
  settings = {
    defaultVisibility: root?.querySelector('[data-focus-setting="defaultVisibility"]')?.value === "friends" ? "friends" : "private",
    sort: ["deadline", "recent", "progress"].includes(root?.querySelector('[data-focus-setting="sort"]')?.value)
      ? root.querySelector('[data-focus-setting="sort"]').value
      : "deadline"
  };
  sortMode = settings.sort;
  saveLocalState();
  const uid = ownerId();
  if (uid) {
    try {
      await setDoc(settingsRef(uid), settings, { merge: true });
    } catch (error) {
      console.error("[focus] Could not save Focus settings:", error);
      toast(text("Instellingen niet naar de cloud opgeslagen.", "Settings could not be saved to the cloud."), "bg-rose-600");
      return;
    }
  }
  settingsOpen = false;
  render();
}

function replaceGoal(nextGoal) {
  const id = docId(nextGoal.id);
  const existingIndex = goals.findIndex((goal) => goal.id === id);
  const normalized = normalizeGoal({ ...nextGoal, id });
  if (existingIndex >= 0) goals[existingIndex] = normalized;
  else goals.unshift(normalized);
}

function publishFocusGoal(goal) {
  if (!goal) return;
  window.publishFriendFeed?.({
    sourceId: goal.id,
    type: "goal",
    goalType: goal.goalType,
    visibility: goal.goalType === "weight" ? "private" : goal.visibility,
    title: goal.title || typeLabel(goal.goalType),
    summary: `${goalProgress(goal).percent}% ${text("voltooid", "complete")} · ${typeLabel(goal.goalType)}`,
    category: typeLabel(goal.goalType)
  });
}

async function saveGenericGoal(goal, periodProgress = null) {
  const uid = ownerId();
  const normalized = normalizeGoal({
    ...goal,
    ownerId: uid || "local",
    ownerName: context?.userName || text("Ik", "Me"),
    updatedAt: new Date().toISOString()
  });
  if (uid) {
    try {
      await setDoc(doc(db, "users", uid, "goals", normalized.id), normalized, { merge: true });
    } catch (error) {
      console.error("[focus] Could not save goal:", error);
      toast(text("Doel kon niet in de cloud worden opgeslagen.", "Goal could not be saved to the cloud."), "bg-rose-600");
      return false;
    }
  }
  replaceGoal(normalized);
  saveLocalState();
  await syncLegacyGoals(periodProgress);
  publishFocusGoal(normalized);
  return true;
}

async function saveFactsWeightGoal(goal) {
  const uid = ownerId();
  const previousGoal = factsWeightDoc.activeGoal;
  const isEditing = editingId === "weight" && previousGoal;
  const startWeightKg = isEditing ? Number(previousGoal.startWeightKg) : Number(goal.currentVal);
  const targetWeightKg = Number(goal.targetVal);
  const activeGoal = {
    title: goal.title,
    startWeightKg,
    startDate: isEditing ? previousGoal.startDate : todayKey(),
    targetWeightKg,
    targetDate: goal.targetDate,
    status: "active",
    visibility: goal.visibility,
    syncWithFacts: true
  };
  const nextDoc = {
    goalType: "weight",
    activeGoal,
    goalHistory: Array.isArray(factsWeightDoc.goalHistory) ? factsWeightDoc.goalHistory : []
  };
  if (uid) {
    try {
      await setDoc(doc(db, "users", uid, "goals", "weight"), nextDoc, { merge: true });
    } catch (error) {
      console.error("[focus] Could not save the Facts-linked weight goal:", error);
      toast(text("Gewichtsdoel kon niet worden opgeslagen.", "Weight goal could not be saved."), "bg-rose-600");
      return false;
    }
  }
  factsWeightDoc = nextDoc;
  if (!latestFactsWeight) latestFactsWeight = { date: todayKey(), value: Number(goal.currentVal) };
  saveLocalState();
  dispatchWeightGoalChange();
  await syncLegacyGoals();
  return true;
}

function formValue(form, name) {
  return form.querySelector(`[name="${name}"]`)?.value ?? "";
}

async function submitGoal(form) {
  updateDraftFromForm(form);
  const draft = formDraft || createDraft();
  const title = String(formValue(form, "title")).trim();
  const currentVal = Number(formValue(form, "currentVal"));
  const targetVal = Number(formValue(form, "targetVal"));
  const targetDate = String(formValue(form, "targetDate") || "");
  const visibility = form.querySelector('[name="visibility"]:checked')?.value === "friends" ? "friends" : "private";
  const timelineMode = draft.goalType === "weight" ? "deadline" : (form.querySelector('[name="timelineMode"]:checked')?.value === "recurring" ? "recurring" : "deadline");
  if (!title || !Number.isFinite(currentVal) || currentVal < 0 || !Number.isFinite(targetVal) || targetVal <= 0) {
    toast(text("Vul een naam en geldige voortgangswaarden in.", "Enter a name and valid progress values."), "bg-rose-600");
    return;
  }
  if (draft.goalType === "weight" && (currentVal < 20 || currentVal > 400 || targetVal < 20 || targetVal > 400)) {
    toast(text("Gewicht moet tussen 20 en 400 kg liggen.", "Weight must be between 20 and 400 kg."), "bg-rose-600");
    return;
  }
  if ((timelineMode === "deadline" || draft.goalType === "weight") && !targetDate) {
    toast(text("Kies een deadline.", "Choose a deadline."), "bg-rose-600");
    return;
  }

  const goal = {
    id: editingId || createId(),
    goalType: draft.goalType,
    title,
    exercise: String(formValue(form, "exercise")).trim(),
    startVal: currentVal,
    currentVal,
    targetVal,
    unit: draft.goalType === "weight" ? "kg" : String(formValue(form, "unit") || "").trim(),
    targetDate,
    timelineMode,
    freq: String(formValue(form, "freq") || (draft.goalType === "habit" ? "weekly" : "deadline")),
    visibility,
    status: "active",
    completed: false,
    createdAt: findStoredGoal(editingId)?.createdAt || new Date().toISOString(),
    syncWithFacts: draft.goalType === "weight"
  };
  const saved = draft.goalType === "weight"
    ? await saveFactsWeightGoal(goal)
    : await saveGenericGoal(goal);
  if (!saved) return;
  editingId = "";
  formDraft = null;
  activeTab = "active";
  toast(text("Doel opgeslagen.", "Goal saved."));
  render();
}

async function completeGoal(goal) {
  if (goal.timelineMode === "recurring" && !goal.factsLinked) {
    const key = currentPeriodKey(goal);
    const progressByPeriod = { ...(goal.progressByPeriod || {}), [key]: Number(goal.targetVal || 1) };
    const updated = { ...goal, progressByPeriod, currentVal: Number(goal.targetVal || 1) };
    const legacyPeriod = goal.freq === "daily"
      ? { date: todayKey(), goalId: goal.id, value: updated.currentVal, target: updated.targetVal }
      : null;
    await saveGenericGoal(updated, legacyPeriod);
    render();
    return;
  }
  if (goal.factsLinked) {
    const history = Array.isArray(factsWeightDoc.goalHistory) ? factsWeightDoc.goalHistory : [];
    const nextDoc = {
      ...factsWeightDoc,
      activeGoal: null,
      goalHistory: [...history, { ...factsWeightDoc.activeGoal, achievedDate: todayKey(), status: "achieved" }]
    };
    const uid = ownerId();
    if (uid) {
      try {
        await setDoc(doc(db, "users", uid, "goals", "weight"), nextDoc, { merge: true });
      } catch (error) {
        console.error("[focus] Could not archive the Facts-linked goal:", error);
        toast(text("Doel kon niet worden gearchiveerd.", "Goal could not be archived."), "bg-rose-600");
        return;
      }
    }
    factsWeightDoc = nextDoc;
    dispatchWeightGoalChange();
    saveLocalState();
  } else {
    await saveGenericGoal({ ...goal, status: "achieved", completed: true, achievedDate: todayKey() });
  }
  await syncLegacyGoals();
  render();
}

async function deleteGoal(goal) {
  if (!window.confirm(text("Dit doel verwijderen?", "Delete this goal?"))) return;
  window.publishFriendFeed?.({
    sourceId: goal.id,
    type: "goal",
    goalType: goal.goalType,
    visibility: "private"
  });
  const uid = ownerId();
  if (goal.factsLinked) {
    const nextDoc = { ...factsWeightDoc, activeGoal: null };
    if (uid) {
      try {
        await setDoc(doc(db, "users", uid, "goals", "weight"), nextDoc, { merge: true });
      } catch (error) {
        console.error("[focus] Could not remove the Facts-linked goal:", error);
        toast(text("Doel kon niet worden verwijderd.", "Goal could not be deleted."), "bg-rose-600");
        return;
      }
    }
    factsWeightDoc = nextDoc;
    dispatchWeightGoalChange();
  } else {
    if (uid) {
      try {
        await deleteDoc(doc(db, "users", uid, "goals", goal.id));
      } catch (error) {
        console.error("[focus] Could not delete goal:", error);
        toast(text("Doel kon niet worden verwijderd.", "Goal could not be deleted."), "bg-rose-600");
        return;
      }
    }
    goals = goals.filter((item) => item.id !== goal.id);
  }
  saveLocalState();
  await syncLegacyGoals();
  render();
}

async function adjustGoal(goal, delta) {
  if (goal.factsLinked) return;
  const unit = goal.unit.toLowerCase();
  const step = unit === "kg" ? 0.5 : 1;
  const currentVal = Math.max(0, goalProgress(goal).current + delta * step);
  const recurring = goal.timelineMode === "recurring";
  const progressByPeriod = recurring
    ? { ...(goal.progressByPeriod || {}), [currentPeriodKey(goal)]: currentVal }
    : goal.progressByPeriod;
  const updated = {
    ...goal,
    currentVal,
    progressByPeriod,
    status: !recurring && currentVal >= Number(goal.targetVal) ? "achieved" : "active",
    completed: !recurring && currentVal >= Number(goal.targetVal),
    achievedDate: !recurring && currentVal >= Number(goal.targetVal) ? todayKey() : null
  };
  const legacyPeriod = recurring && goal.freq === "daily"
    ? { date: todayKey(), goalId: goal.id, value: currentVal, target: goal.targetVal }
    : null;
  await saveGenericGoal(updated, legacyPeriod);
  render();
}

async function saveRepeat(goal) {
  openNewGoal({
    ...goal,
    id: "",
    title: `${goal.title} · ${text("nieuw doel", "new goal")}`,
    currentVal: goal.goalType === "weight"
      ? (latestFactsWeight?.value ?? goal.currentVal)
      : 0,
    status: "active",
    completed: false,
    visibility: settings.defaultVisibility
  });
}

function handleClick(event) {
  const sharedActivity = event.target.closest("[data-focus-open-friend-activity]");
  if (sharedActivity) {
    window.openFriendActivity?.(sharedActivity.dataset.focusOpenFriendActivity);
    return;
  }
  const tab = event.target.closest("[data-focus-tab]");
  if (tab) {
    activeTab = tab.dataset.focusTab;
    if (activeTab === "new" && !formDraft) openNewGoal();
    else render();
    return;
  }
  const typeButton = event.target.closest("[data-focus-type]");
  if (typeButton) {
    const form = typeButton.closest("form");
    if (form) updateDraftFromForm(form);
    const nextType = typeButton.dataset.focusType;
    const typeDefaults = { weight: "kg", fitness: "kg", nutrition: "g / dag", cardio: "km", habit: text("keer / week", "times / week") };
    const latestBodyWeight = [...(context?.userData?.bodyMeasurements || [])]
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))
      .find((item) => item.weight != null)?.weight;
    formDraft = {
      ...(formDraft || createDraft()),
      goalType: nextType,
      currentVal: nextType === "weight" ? (latestFactsWeight?.value ?? latestBodyWeight ?? "") : 0,
      targetVal: "",
      unit: typeDefaults[nextType] || "",
      freq: "weekly",
      timelineMode: nextType === "habit" ? "recurring" : "deadline"
    };
    render();
    return;
  }
  const button = event.target.closest("[data-focus-action]");
  if (!button) return;
  const action = button.dataset.focusAction;
  const id = button.dataset.id;
  if (action === "new") openNewGoal();
  else if (action === "close-new") {
    activeTab = "active";
    formDraft = null;
    editingId = "";
    render();
  } else if (action === "settings") {
    settingsOpen = true;
    render();
  } else if (action === "close-settings") {
    settingsOpen = false;
    render();
  } else if (action === "save-settings") void saveFocusSettings();
  else if (action === "sort") {
    sortMode = sortMode === "deadline" ? "recent" : sortMode === "recent" ? "progress" : "deadline";
    settings.sort = sortMode;
    saveLocalState();
    render();
  } else if (action === "filter") {
    filterMode = filterMode === "all" ? "shared" : "all";
    render();
  } else if (action === "edit") {
    const goal = findGoal(id);
    if (goal) openNewGoal(goal);
  } else if (action === "complete") {
    const goal = findGoal(id);
    if (goal) void completeGoal(goal);
  } else if (action === "delete") {
    const goal = findGoal(id);
    if (goal) void deleteGoal(goal);
  } else if (action === "adjust") {
    const goal = findGoal(id);
    if (goal) void adjustGoal(goal, Number(button.dataset.delta) || 0);
  } else if (action === "repeat") {
    const goal = findGoal(id) || factHistoryGoals().find((item) => item.id === id);
    if (goal) void saveRepeat(goal);
  }
}

function handleChange(event) {
  const target = event.target;
  if (target.matches("[data-focus-setting]")) return;
  if (target.closest('[data-focus-form="goal"]')) {
    const form = target.closest("form");
    updateDraftFromForm(form);
    if (target.name === "timelineMode") render();
  }
}

function handleSubmit(event) {
  const form = event.target.closest('[data-focus-form="goal"]');
  if (!form) return;
  event.preventDefault();
  void submitGoal(form);
}

window.addEventListener("empulse:weight-goal-changed", (event) => {
  const detail = event.detail || {};
  if (detail.userId !== ownerId()) return;
  factsWeightDoc = {
    ...factsWeightDoc,
    activeGoal: detail.activeGoal || null,
    goalHistory: Array.isArray(detail.goalHistory) ? detail.goalHistory : []
  };
  saveLocalState();
  render();
});

window.addEventListener("empulse:facts-weight-reading-changed", (event) => {
  const detail = event.detail || {};
  if (detail.userId !== ownerId()) return;
  if (detail.value == null) {
    latestFactsWeight = null;
    lastLoadedAt = 0;
    if (ownerId() && !loading) {
      loading = true;
      const generation = ++loadGeneration;
      void loadRemoteState(ownerId(), generation);
    } else {
      saveLocalState();
      render();
    }
    return;
  }
  const reading = { date: String(detail.date || ""), value: Number(detail.value) };
  if (!Number.isFinite(reading.value)) return;
  if (!latestFactsWeight || reading.date >= latestFactsWeight.date) {
    latestFactsWeight = reading;
    saveLocalState();
    render();
  }
});

window.getFocusPulseSummary = () => {
  context = context || window.getAppContext?.() || null;
  if (!context) return { value: "–", detail: "", loading: true };
  ensureOwnerState();
  if (loading) return { value: "–", detail: "", loading: true };
  const active = allGoals().filter((goal) => goal.status === "active");
  if (!active.length) return { value: "–", detail: text("Nog geen doel · Tik om toe te voegen", "No active goal · Tap to add") };
  const goal = active[0];
  return {
    value: `${goalProgress(goal).percent}%`,
    detail: goal.title || text("Actief doel", "Active goal")
  };
};

window.openFocusHome = () => {
  activeTab = "active";
  settingsOpen = false;
  formDraft = null;
  editingId = "";
  window.renderFocusPage?.();
};

window.addEventListener("empulse:friends-feed-updated", () => {
  if (activeTab === "shared") render();
});

window.addEventListener("empulse:personal-default-visibility", (event) => {
  settings.defaultVisibility = event.detail?.visibility === "friends" ? "friends" : "private";
  saveLocalState();
  const uid = ownerId();
  if (uid) {
    void setDoc(settingsRef(uid), settings, { merge: true }).catch((error) => {
      console.error("[focus] Could not sync the default visibility:", error);
      toast(text("Standaardzichtbaarheid kon niet naar Focus worden gesynchroniseerd.", "Default visibility could not sync to Focus."), "bg-rose-600");
    });
  }
  render();
});
