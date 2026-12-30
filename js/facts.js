import { auth, db, collection, deleteDoc, doc, getDoc, getDocs, setDoc } from "./config/firebase.js";

const TRACKER_KEYS = ["weight", "energy", "cycle", "pain", "measurements", "photos"];
const MEASUREMENT_KEYS = ["waist", "hips", "chest", "thigh", "upperArm", "neck"];
const PAIN_PARTS = ["head", "back", "knee", "neck", "shoulder", "ankle", "wrist", "hip", "other"];
const PAIN_TYPES = ["mild", "severe", "stiff", "tear", "fracture", "inflammation"];
const CYCLE_FLOWS = ["none", "light", "moderate", "heavy"];
const PERIODS = ["month", "quarter", "half", "year", "all"];
const TRACKER_ICONS = {
  weight: "⚖️",
  energy: "⚡",
  cycle: "🩸",
  pain: "🩹",
  measurements: "📏",
  photos: "📷"
};
const ICON_OPTIONS = ["⚖️", "⚡", "🩸", "🩹", "📏", "📷", "❤️", "🌿", "💧", "✨"];
const MEASUREMENT_LABELS = {
  waist: { nl: "Taille", en: "Waist" },
  hips: { nl: "Heupen", en: "Hips" },
  chest: { nl: "Borst", en: "Chest" },
  thigh: { nl: "Bovenbeen", en: "Thigh" },
  upperArm: { nl: "Bovenarm", en: "Upper arm" },
  neck: { nl: "Nek", en: "Neck" }
};
const PAIN_PART_LABELS = {
  head: { nl: "Hoofd", en: "Head" },
  back: { nl: "Rug", en: "Back" },
  knee: { nl: "Knie", en: "Knee" },
  neck: { nl: "Nek", en: "Neck" },
  shoulder: { nl: "Schouder", en: "Shoulder" },
  ankle: { nl: "Enkel", en: "Ankle" },
  wrist: { nl: "Pols", en: "Wrist" },
  hip: { nl: "Heup", en: "Hip" },
  other: { nl: "Anders", en: "Other" }
};
const PAIN_TYPE_LABELS = {
  mild: { nl: "Mild", en: "Mild" },
  severe: { nl: "Hevig", en: "Severe" },
  stiff: { nl: "Stijf", en: "Stiff" },
  tear: { nl: "Scheur", en: "Tear" },
  fracture: { nl: "Gebroken", en: "Fracture" },
  inflammation: { nl: "Ontsteking", en: "Inflammation" }
};
const FLOW_LABELS = {
  none: { nl: "Geen", en: "None" },
  light: { nl: "Licht", en: "Light" },
  moderate: { nl: "Matig", en: "Moderate" },
  heavy: { nl: "Hevig", en: "Heavy" }
};
const PERIOD_LABELS = {
  month: { nl: "Maand", en: "Month" },
  quarter: { nl: "Kwartaal", en: "Quarter" },
  half: { nl: "Half jaar", en: "Half year" },
  year: { nl: "Jaar", en: "Year" },
  all: { nl: "Alles", en: "All" }
};
const VIEW_LABELS = {
  home: { nl: "Overzicht", en: "Overview" },
  weight: { nl: "Gewicht", en: "Weight" },
  energy: { nl: "Energie", en: "Energy" },
  measurements: { nl: "Maten", en: "Measurements" },
  photos: { nl: "Foto's", en: "Photos" },
  history: { nl: "Historiek", en: "History" }
};
const DEFAULT_SETTINGS = {
  enabledTrackers: {
    weight: true,
    energy: true,
    cycle: true,
    pain: true,
    measurements: true,
    photos: true
  },
  customTrackerIcons: {},
  measurementFields: {
    waist: { showOnDashboard: true },
    hips: { showOnDashboard: true },
    chest: { showOnDashboard: true },
    thigh: { showOnDashboard: false },
    upperArm: { showOnDashboard: false },
    neck: { showOnDashboard: false }
  },
  cycleLength: 28,
  periodLength: 5
};

let context = null;
let ownerKey = null;
let factsState = createDefaultState();
let loadGeneration = 0;
let loading = false;
let activeView = "home";
let selectedPeriod = "quarter";
let configuredDefaultPeriod = null;
let selectedMetric = "waist";
let calendarMonth = "";
let selectedFactDate = "";
let lastSelectedDate = "";
let settingsOpen = false;
let goalOpen = false;
let dayOpen = false;

function createDefaultState() {
  return { settings: structuredClone(DEFAULT_SETTINGS), logs: {}, weightGoal: { activeGoal: null, goalHistory: [] }, photos: {} };
}

function lang() {
  return context?.lang === "en" ? "en" : "nl";
}

function text(nl, en) {
  return lang() === "en" ? en : nl;
}

function label(table, key) {
  return table[key]?.[lang()] || key;
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
  })[char]);
}

function todayKey() {
  return context?.date || new Date().toISOString().slice(0, 10);
}

function dateObj(key) {
  return new Date(`${key}T12:00:00`);
}

function dateLabel(key, options = {}) {
  const date = dateObj(key);
  if (Number.isNaN(date.getTime())) return esc(key);
  return date.toLocaleDateString(lang() === "en" ? "en-GB" : "nl-BE", options);
}

function fmtNumber(value, decimals = 1) {
  if (value === null || value === undefined || value === "") return "—";
  return new Intl.NumberFormat(lang() === "en" ? "en-GB" : "nl-BE", {
    maximumFractionDigits: decimals,
    minimumFractionDigits: 0
  }).format(Number(value));
}

function ownerId() {
  return context?.userId || auth.currentUser?.uid || null;
}

function storageKey(owner) {
  return `empulse_facts_v1_${owner || "local"}`;
}

function readCache(owner) {
  try {
    const raw = localStorage.getItem(storageKey(owner));
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    console.error("[facts] Could not read local Facts cache:", error);
    return null;
  }
}

function saveCache() {
  try {
    localStorage.setItem(storageKey(ownerId()), JSON.stringify(factsState));
  } catch (error) {
    console.error("[facts] Could not save local Facts cache:", error);
    context?.showToast?.(text("Facts kon niet lokaal worden opgeslagen.", "Facts could not be saved locally."), "bg-rose-600");
  }
}

function normalizeSettings(raw = {}) {
  const settings = {
    ...structuredClone(DEFAULT_SETTINGS),
    ...raw,
    enabledTrackers: { ...DEFAULT_SETTINGS.enabledTrackers, ...(raw.enabledTrackers || {}) },
    customTrackerIcons: { ...(raw.customTrackerIcons || {}) },
    measurementFields: { ...structuredClone(DEFAULT_SETTINGS.measurementFields), ...(raw.measurementFields || {}) }
  };
  for (const key of MEASUREMENT_KEYS) {
    settings.measurementFields[key] = {
      showOnDashboard: Boolean(settings.measurementFields[key]?.showOnDashboard)
    };
  }
  settings.cycleLength = Math.min(60, Math.max(15, Number(settings.cycleLength) || 28));
  settings.periodLength = Math.min(14, Math.max(1, Number(settings.periodLength) || 5));
  return settings;
}

function normalizeState(raw) {
  const state = createDefaultState();
  if (!raw || typeof raw !== "object") return state;
  state.settings = normalizeSettings(raw.settings);
  state.logs = raw.logs && typeof raw.logs === "object" ? raw.logs : {};
  state.weightGoal = {
    activeGoal: raw.weightGoal?.activeGoal || null,
    goalHistory: Array.isArray(raw.weightGoal?.goalHistory) ? raw.weightGoal.goalHistory : []
  };
  state.photos = raw.photos && typeof raw.photos === "object" ? raw.photos : {};
  return state;
}

function importLegacyData(userData) {
  const state = createDefaultState();
  for (const measurement of Array.isArray(userData?.bodyMeasurements) ? userData.bodyMeasurements : []) {
    if (!measurement?.date) continue;
    const record = state.logs[measurement.date] || {};
    if (measurement.weight != null) record.weightKg = Number(measurement.weight);
    const values = {
      waist: measurement.waist,
      hips: measurement.hips,
      chest: measurement.chest,
      thigh: measurement.thigh,
      upperArm: measurement.arm,
      neck: measurement.neck
    };
    const measurements = Object.fromEntries(Object.entries(values)
      .filter(([, value]) => value !== null && value !== undefined && value !== "")
      .map(([key, value]) => [key, Number(value)]));
    if (Object.keys(measurements).length) record.measurements = measurements;
    state.logs[measurement.date] = record;
  }
  for (const cycle of Array.isArray(userData?.cycleLogs) ? userData.cycleLogs : []) {
    if (!cycle?.startDate) continue;
    const record = state.logs[cycle.startDate] || {};
    const flow = String(cycle.flow || "").toLowerCase();
    record.cycleFlow = CYCLE_FLOWS.includes(flow) && flow !== "none" ? flow : "moderate";
    state.logs[cycle.startDate] = record;
  }
  for (const photo of Array.isArray(userData?.photos) ? userData.photos : []) {
    if (!photo?.date || !photo.dataUrl) continue;
    state.photos[photo.date] = {
      date: photo.date,
      angles: { front: { url: photo.dataUrl, uploadedAt: photo.date } }
    };
  }
  const schedule = userData?.cycleSettings;
  if (schedule) {
    state.settings.cycleLength = Number(schedule.avgCycleLength) || 28;
    state.settings.periodLength = Number(schedule.avgPeriodLength) || 5;
  }
  return state;
}

function mergeRemoteMap(localMap, snapshot) {
  const merged = { ...localMap };
  snapshot.forEach((entry) => {
    const local = merged[entry.id] || {};
    const remote = entry.data();
    merged[entry.id] = { ...local, ...remote };
    if (local.measurements || remote.measurements) {
      merged[entry.id].measurements = { ...(local.measurements || {}), ...(remote.measurements || {}) };
    }
    if (local.angles || remote.angles) {
      merged[entry.id].angles = { ...(local.angles || {}), ...(remote.angles || {}) };
    }
  });
  return merged;
}

async function persistMigrationDocuments(uid, collectionName, entries) {
  const documents = Object.entries(entries);
  if (collectionName === "progressPhotos") {
    const oversized = documents.find(([, data]) => JSON.stringify(data).length > 950_000);
    if (oversized) {
      throw new Error(text(
        `De oude foto-opname van ${oversized[0]} is te groot om veilig te kopiëren. De oorspronkelijke data is behouden.`,
        `The legacy photo set for ${oversized[0]} is too large to copy safely. The original data was preserved.`
      ));
    }
  }
  for (let index = 0; index < documents.length; index += 50) {
    await Promise.all(documents.slice(index, index + 50).map(([id, data]) => {
      const documentData = collectionName === "factsLogs" ? { date: id, ...data } : data;
      return setDoc(doc(db, "users", uid, collectionName, id), documentData, { merge: true });
    }));
  }
}

async function migrateLegacyData(uid) {
  await persistMigrationDocuments(uid, "factsLogs", factsState.logs);
  await persistMigrationDocuments(uid, "progressPhotos", factsState.photos);
  await setDoc(doc(db, "users", uid, "settings", "facts"), factsState.settings, { merge: true });
  await setDoc(doc(db, "users", uid, "settings", "factsMigration"), {
    legacyImportVersion: 1,
    migratedAt: new Date().toISOString()
  }, { merge: true });
}

async function loadRemoteState(uid, generation) {
  loading = true;
  try {
    const [settingsSnap, goalSnap, logsSnap, photosSnap, migrationSnap] = await Promise.all([
      getDoc(doc(db, "users", uid, "settings", "facts")),
      getDoc(doc(db, "users", uid, "goals", "weight")),
      getDocs(collection(db, "users", uid, "factsLogs")),
      getDocs(collection(db, "users", uid, "progressPhotos")),
      getDoc(doc(db, "users", uid, "settings", "factsMigration"))
    ]);
    if (generation !== loadGeneration) return;
    if (settingsSnap.exists()) factsState.settings = normalizeSettings(settingsSnap.data());
    const cached = readCache(uid);
    const migrationComplete = Number(migrationSnap.data()?.legacyImportVersion) >= 1;
    const legacy = migrationComplete ? null : importLegacyData(context?.userData);
    const localLogs = migrationComplete
      ? (cached?.logs || {})
      : { ...(legacy?.logs || {}), ...(cached?.logs || {}) };
    const localPhotos = migrationComplete
      ? (cached?.photos || {})
      : { ...(legacy?.photos || {}), ...(cached?.photos || {}) };
    factsState.logs = mergeRemoteMap(localLogs, logsSnap);
    factsState.photos = mergeRemoteMap(localPhotos, photosSnap);
    if (goalSnap.exists()) {
      const goalData = goalSnap.data();
      factsState.weightGoal = {
        activeGoal: goalData.activeGoal || null,
        goalHistory: Array.isArray(goalData.goalHistory) ? goalData.goalHistory : []
      };
    }
    if (!migrationComplete) await migrateLegacyData(uid);
    saveCache();
  } catch (error) {
    console.error("[facts] Firestore data could not be loaded or migrated:", error);
    saveCache();
    context?.showToast?.(text("Facts kon niet volledig laden of migreren; lokale gegevens worden getoond.", "Facts could not fully load or migrate; showing local data."), "bg-amber-600");
  } finally {
    if (generation === loadGeneration) {
      loading = false;
      renderFactsPage(context);
      window.dispatchEvent(new CustomEvent("empulse:pulse-data-updated"));
    }
  }
}

function ensureOwnerState() {
  const uid = ownerId();
  const nextOwner = uid || "local";
  if (ownerKey === nextOwner) return;
  ownerKey = nextOwner;
  const legacy = importLegacyData(context?.userData);
  const cached = readCache(nextOwner);
  factsState = normalizeState(cached || legacy);
  loadGeneration += 1;
  const generation = loadGeneration;
  loading = Boolean(uid);
  if (uid) void loadRemoteState(uid, generation);
  else saveCache();
}

function getLog(date = todayKey()) {
  return factsState.logs[date] || {};
}

function cleanLog(record) {
  const clean = { ...record };
  if (Array.isArray(clean.painEntries) && clean.painEntries.length === 0) delete clean.painEntries;
  if (clean.measurements && Object.keys(clean.measurements).length === 0) delete clean.measurements;
  return clean;
}

function hasLogValues(record) {
  return Boolean(
    record.weightKg != null ||
    record.energyLevel != null ||
    record.cycleFlow != null ||
    (record.painEntries?.length || 0) ||
    (record.measurements && Object.keys(record.measurements).length)
  );
}

function showToast(message, color = "bg-emerald-600") {
  context?.showToast?.(message, color);
}

async function saveDocument(kind, id, data) {
  saveCache();
  const uid = ownerId();
  if (!uid) return;
  const ref = kind === "settings"
    ? doc(db, "users", uid, "settings", "facts")
    : kind === "goal"
      ? doc(db, "users", uid, "goals", "weight")
      : doc(db, "users", uid, kind, id);
  try {
    if (data === null) await deleteDoc(ref);
    else await setDoc(ref, data, { merge: true });
  } catch (error) {
    console.error(`[facts] Could not save ${kind}/${id}:`, error);
    showToast(text("Cloud opslaan is mislukt; de lokale kopie is behouden.", "Cloud save failed; the local copy was kept."), "bg-rose-600");
    throw error;
  }
}

window.addEventListener("empulse:weight-goal-changed", (event) => {
  const detail = event.detail || {};
  if (detail.userId !== ownerId() || ownerKey !== (detail.userId || "local")) return;
  factsState.weightGoal = {
    activeGoal: detail.activeGoal || null,
    goalHistory: Array.isArray(detail.goalHistory) ? detail.goalHistory : []
  };
  saveCache();
  const root = document.getElementById("empFactsView");
  if (root && !root.classList.contains("hidden")) renderFactsPage(context);
});

window.addEventListener("empulse:facts-weight-reading-changed", (event) => {
  const detail = event.detail || {};
  if (detail.userId !== ownerId()) return;
  const record = factsState.logs[detail.date] || {};
  if (detail.value == null) {
    if (record.weightKg == null) return;
    const updated = { ...record };
    delete updated.weightKg;
    if (Object.keys(updated).length) factsState.logs[detail.date] = updated;
    else delete factsState.logs[detail.date];
    saveCache();
    const root = document.getElementById("empFactsView");
    if (root && !root.classList.contains("hidden")) renderFactsPage(context);
    return;
  }
  if (Number(record.weightKg) === Number(detail.value)) return;
  factsState.logs[detail.date] = { ...record, weightKg: Number(detail.value) };
  saveCache();
  const root = document.getElementById("empFactsView");
  if (root && !root.classList.contains("hidden")) renderFactsPage(context);
});

async function saveLog(date, record) {
  const previousWeight = factsState.logs[date]?.weightKg;
  const clean = cleanLog(record);
  if (hasLogValues(clean)) {
    factsState.logs[date] = clean;
    await saveDocument("factsLogs", date, { date, ...clean });
  } else {
    delete factsState.logs[date];
    await saveDocument("factsLogs", date, null);
  }
  const photo = factsState.photos[date];
  if (photo) {
    if (clean.weightKg == null) delete photo.weightKg;
    else photo.weightKg = clean.weightKg;
    if (clean.measurements?.waist == null) delete photo.waistCm;
    else photo.waistCm = clean.measurements.waist;
    await savePhoto(date);
  }
  if (clean.weightKg != null) {
    window.dispatchEvent(new CustomEvent("empulse:facts-weight-reading-changed", {
      detail: { userId: ownerId(), date, value: clean.weightKg }
    }));
  } else if (previousWeight != null) {
    window.dispatchEvent(new CustomEvent("empulse:facts-weight-reading-changed", {
      detail: { userId: ownerId(), date, value: null }
    }));
  }
  window.dispatchEvent(new CustomEvent("empulse:pulse-data-updated"));
}

async function saveSettings() {
  factsState.settings = normalizeSettings(factsState.settings);
  await saveDocument("settings", "facts", factsState.settings);
}

async function saveGoal() {
  await saveDocument("goals", "weight", factsState.weightGoal);
  window.dispatchEvent(new CustomEvent("empulse:weight-goal-changed", {
    detail: {
      userId: ownerId(),
      activeGoal: factsState.weightGoal.activeGoal,
      goalHistory: factsState.weightGoal.goalHistory
    }
  }));
}

async function savePhoto(date) {
  const photo = factsState.photos[date];
  if (!photo || !Object.values(photo.angles || {}).some((angle) => angle?.url)) {
    delete factsState.photos[date];
    await saveDocument("progressPhotos", date, null);
    return;
  }
  if (JSON.stringify(photo).length > 950_000) {
    throw new Error(text("Deze dagopname is te groot voor veilige cloudopslag. Verwijder een hoek of gebruik kleinere foto's.", "This photo set is too large for safe cloud storage. Remove an angle or use smaller photos."));
  }
  await saveDocument("progressPhotos", date, photo);
}

function safelyRun(action) {
  return action().catch((error) => {
    console.error("[facts] Action failed:", error);
    if (error?.message) showToast(error.message, "bg-rose-600");
  }).finally(() => renderFactsPage(context));
}

function trackerIcon(key) {
  return factsState.settings.customTrackerIcons[key] || TRACKER_ICONS[key];
}

function renderHeader() {
  const tabs = ["home", "weight", "energy", "measurements", "photos", "history"];
  const icons = { home: "▦", weight: "⚖", energy: "⚡", measurements: "📏", photos: "▣", history: "◷" };
  return `
    <header class="emp-facts-header">
      <div class="emp-facts-title-row">
        <div class="emp-facts-title">
          <span class="emp-facts-badge" aria-hidden="true">⌁</span>
          <h1>Facts</h1>
        </div>
        <nav class="emp-facts-subnav" aria-label="${text("Facts-secties", "Facts sections")}">
          ${tabs.map((tab) => {
            const tabLabel = label(VIEW_LABELS, tab);
            return `<button type="button" class="emp-facts-subtab ${activeView === tab ? "is-active" : ""}" data-view="${tab}" aria-label="${esc(tabLabel)}" title="${esc(tabLabel)}" ${activeView === tab ? 'aria-current="page"' : ""}><span aria-hidden="true">${icons[tab]}</span></button>`;
          }).join("")}
        </nav>
        <button type="button" class="emp-facts-icon-btn" data-action="settings" title="${text("Instellingen", "Settings")}" aria-label="${text("Facts-instellingen", "Facts settings")}">⚙</button>
      </div>
    </header>`;
}

function monthTitle(month) {
  const [year, monthNum] = month.split("-").map(Number);
  return new Date(year, monthNum - 1, 1).toLocaleDateString(lang() === "en" ? "en-GB" : "nl-BE", { month: "long", year: "numeric" });
}

function monthKeyForDate(date) {
  return String(date || todayKey()).slice(0, 7);
}

function addMonths(month, amount) {
  const [year, monthNum] = month.split("-").map(Number);
  const date = new Date(year, monthNum - 1 + amount, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function cycleStartFor(date) {
  const dates = Object.keys(factsState.logs).filter((key) => key <= date && factsState.logs[key]?.cycleFlow && factsState.logs[key].cycleFlow !== "none").sort();
  let start = "";
  let previous = "";
  for (const key of dates) {
    if (!previous || Math.round((dateObj(key) - dateObj(previous)) / 86400000) > 1) start = key;
    previous = key;
  }
  return start;
}

function cycleInfo(date) {
  const start = cycleStartFor(date);
  if (!start) return null;
  const day = Math.floor((dateObj(date) - dateObj(start)) / 86400000) + 1;
  if (day < 1 || day > factsState.settings.cycleLength) return null;
  const ovulationDay = Math.max(10, Math.round(factsState.settings.cycleLength / 2));
  const periodEnded = Object.entries(factsState.logs).some(([key, record]) => (
    key >= start && key <= date && record.cycleFlow === "none"
  ));
  const flow = getLog(date).cycleFlow;
  const isMenstrual = (flow && flow !== "none") || (!periodEnded && day <= factsState.settings.periodLength);
  const phase = isMenstrual
    ? "menstrual"
    : day < ovulationDay
      ? "follicular"
      : day === ovulationDay
        ? "ovulation"
        : "luteal";
  return { day, phase };
}

function calendarMarkers(date) {
  const record = getLog(date);
  const cycle = cycleInfo(date);
  const classes = cycle ? ` is-cycle-${cycle.phase}` : "";
  const markers = [
    record.energyLevel != null ? `<i class="emp-facts-dot is-energy" title="${text("Energie geregistreerd", "Energy logged")}"></i>` : "",
    record.painEntries?.length ? `<i class="emp-facts-dot is-pain" title="${text("Pijn of blessure geregistreerd", "Pain or injury logged")}"></i>` : ""
  ].join("");
  return { classes, markers };
}

function renderCalendar() {
  const month = calendarMonth || monthKeyForDate(todayKey());
  const [year, monthNum] = month.split("-").map(Number);
  const first = new Date(year, monthNum - 1, 1);
  const offset = (first.getDay() + 6) % 7;
  const gridStart = new Date(year, monthNum - 1, 1 - offset);
  const weekdays = lang() === "en" ? ["M", "T", "W", "T", "F", "S", "S"] : ["M", "D", "W", "D", "V", "Z", "Z"];
  const days = Array.from({ length: 42 }, (_, index) => {
    const date = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + index);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const marker = calendarMarkers(key);
    const record = getLog(key);
    return `<button type="button" class="emp-facts-day${date.getMonth() === monthNum - 1 ? "" : " is-outside"}${key === todayKey() ? " is-today" : ""}${key === context?.date ? " is-selected" : ""}${marker.classes}" data-date="${key}" aria-label="${esc(dateLabel(key, { dateStyle: "full" }))}${record.painEntries?.length ? `, ${record.painEntries.length} ${text("pijnitems", "pain entries")}` : ""}">
      <span>${date.getDate()}</span><span class="emp-facts-markers">${marker.markers}</span>
    </button>`;
  }).join("");
  const phaseLegend = [
    ["menstrual", text("Menstruatie", "Menstrual")],
    ["follicular", text("Folliculair", "Follicular")],
    ["ovulation", text("Ovulatie", "Ovulation")],
    ["luteal", text("Luteaal", "Luteal")]
  ].map(([key, labelText]) => `<span><i class="emp-facts-legend-swatch is-cycle-${key}"></i>${labelText}</span>`).join("");
  return `
    <section class="emp-facts-card emp-facts-calendar-card" aria-label="${text("Maandkalender", "Monthly calendar")}">
      <div class="emp-facts-card-heading">
        <h2>${esc(monthTitle(month))}</h2>
        <div class="emp-facts-heading-actions">
          <button type="button" data-action="month-prev" title="${text("Vorige maand", "Previous month")}" aria-label="${text("Vorige maand", "Previous month")}">‹</button>
          <button type="button" data-action="month-next" title="${text("Volgende maand", "Next month")}" aria-label="${text("Volgende maand", "Next month")}">›</button>
        </div>
      </div>
      <div class="emp-facts-calendar-grid emp-facts-weekdays">${weekdays.map((day) => `<span>${day}</span>`).join("")}</div>
      <div class="emp-facts-calendar-grid">${days}</div>
      <div class="emp-facts-calendar-legend">${phaseLegend}<span><i class="emp-facts-dot is-energy"></i>${text("Energie", "Energy")}</span><span><i class="emp-facts-dot is-pain"></i>${text("Pijn", "Pain")}</span></div>
      <p class="emp-facts-hint">${text("Tik op een dag om de details te bekijken of te loggen.", "Tap a day to view or log details.")}</p>
    </section>`;
}

function activeTrackerSummary(key, record) {
  if (key === "weight") {
    const latest = latestWeight();
    const previous = previousWeight();
    const value = record.weightKg;
    const delta = latest && previous ? latest.value - previous.value : null;
    return `<div class="emp-facts-tracker-value">${latest ? `${fmtNumber(latest.value)} kg` : text("Nog niet gelogd", "Not logged yet")}</div>
      ${latest ? `<div class="emp-facts-subline">${dateLabel(latest.date)}${delta == null ? "" : ` · ${delta > 0 ? "+" : ""}${fmtNumber(delta)} kg ${text("vs vorige", "vs previous")}`}</div>` : ""}
      <div class="emp-facts-inline-input"><input type="number" min="20" max="400" step="0.1" data-input="weight" value="${value ?? ""}" placeholder="${text("kg", "kg")}" aria-label="${text("Gewicht in kilogram", "Weight in kilograms")}"><button type="button" class="emp-facts-plus-btn" data-action="save-weight" title="${text("Gewicht opslaan", "Save weight")}" aria-label="${text("Gewicht opslaan", "Save weight")}">+</button></div>
      ${renderGoalSummary()}`;
  }
  if (key === "energy") {
    return `<div class="emp-facts-energy-scale" role="group" aria-label="${text("Energielevel van 1 tot 5", "Energy level from 1 to 5")}">
      ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="${Number(record.energyLevel) >= n ? "is-filled" : ""} ${Number(record.energyLevel) === n ? "is-current" : ""}" data-action="save-energy" data-value="${n}" aria-label="${n}/5" aria-pressed="${Number(record.energyLevel) === n}">${n}</button>`).join("")}
      <span>${record.energyLevel ? `${record.energyLevel}/5` : "—/5"}</span>
    </div>`;
  }
  if (key === "cycle") {
    const info = cycleInfo(todayKey());
    return `<div class="emp-facts-flow-picker" role="group" aria-label="${text("Bloedverlies", "Menstrual flow")}">
      ${CYCLE_FLOWS.map((flow) => `<button type="button" class="${record.cycleFlow === flow ? "is-selected" : ""}" data-action="save-cycle" data-value="${flow}" aria-pressed="${record.cycleFlow === flow}">${label(FLOW_LABELS, flow)}</button>`).join("")}
    </div>
    <p class="emp-facts-subline">${info ? `${text("Cyclusdag", "Cycle day")} ${info.day} · ${text(info.phase === "menstrual" ? "Menstruatie" : info.phase === "follicular" ? "Folliculaire fase" : info.phase === "ovulation" ? "Ovulatie" : "Luteale fase", info.phase)}` : text("Log je eerste menstruatiedag om de cyclus te volgen.", "Log your first period day to track your cycle.")}</p>`;
  }
  if (key === "pain") {
    const entries = record.painEntries || [];
    return `<div class="emp-facts-pain-tags">${entries.length ? entries.map((entry, index) => `<span class="emp-facts-tag">${label(PAIN_PART_LABELS, entry.bodyPart)} · ${label(PAIN_TYPE_LABELS, entry.severity)} <button type="button" data-action="remove-pain" data-index="${index}" aria-label="${text("Verwijder", "Remove")}">×</button></span>`).join("") : `<span class="emp-facts-muted">${text("Nog geen items vandaag", "No items logged today")}</span>`}</div>
      <div class="emp-facts-inline-input">
        <select data-input="pain-part" aria-label="${text("Lichaamsdeel", "Body part")}">${PAIN_PARTS.map((part) => `<option value="${part}">${label(PAIN_PART_LABELS, part)}</option>`).join("")}</select>
        <select data-input="pain-type" aria-label="${text("Type of ernst", "Type or severity")}">${PAIN_TYPES.map((type) => `<option value="${type}">${label(PAIN_TYPE_LABELS, type)}</option>`).join("")}</select>
        <button type="button" class="emp-facts-plus-btn" data-action="add-pain" aria-label="${text("Pijnitem toevoegen", "Add pain entry")}" title="${text("Toevoegen", "Add")}">+</button>
      </div>`;
  }
  if (key === "measurements") {
    const shownFields = MEASUREMENT_KEYS.filter((field) => factsState.settings.measurementFields[field]?.showOnDashboard);
    const measurements = record.measurements || {};
    return `<div class="emp-facts-measurement-values">${shownFields.map((field) => {
      const latest = latestMeasurement(field);
      return `<label>${label(MEASUREMENT_LABELS, field)}<span>${latest ? `${fmtNumber(latest.value)} cm` : "—"}</span><input type="number" min="1" max="300" step="0.1" data-measurement="${field}" value="${measurements[field] ?? ""}" aria-label="${label(MEASUREMENT_LABELS, field)} (cm)"></label>`;
    }).join("")}</div>
      <button type="button" class="emp-facts-text-action" data-action="save-measurements">${text("Metingen opslaan", "Save measurements")}</button>`;
  }
  if (key === "photos") {
    return `<div class="emp-facts-photo-slots">${["front", "side", "back"].map((angle) => renderPhotoSlot(todayKey(), angle)).join("")}</div>`;
  }
  return "";
}

function renderGoalSummary() {
  const goal = factsState.weightGoal.activeGoal;
  if (!goal) {
    const achieved = factsState.weightGoal.goalHistory.at(-1)?.status === "achieved";
    return `<button type="button" class="emp-facts-goal-action" data-action="goal">${achieved ? "🏆 " + text("Doel behaald! · + Nieuw doel", "Goal achieved! · + New goal") : "+ " + text("Stel een doelgewicht in", "Set a target weight")}</button>`;
  }
  const latest = latestWeight();
  const current = latest?.value ?? Number(goal.startWeightKg);
  const delta = Number(goal.startWeightKg) - Number(goal.targetWeightKg);
  const progressed = Number(goal.startWeightKg) - current;
  const percent = delta > 0 ? Math.max(0, Math.min(100, Math.round((progressed / delta) * 100))) : 0;
  return `<div class="emp-facts-goal-summary">
    <span>${text("Doel", "Goal")}: ${fmtNumber(goal.targetWeightKg)} kg · ${dateLabel(goal.targetDate)}</span>
    <span>${percent}%</span>
    <div class="emp-facts-progress"><i style="width:${percent}%"></i></div>
    <button type="button" data-action="goal">${text("Doel bewerken", "Edit goal")}</button>
  </div>`;
}

function renderPhotoSlot(date, angle) {
  const photo = factsState.photos[date]?.angles?.[angle];
  const labelText = text(angle === "front" ? "Voorkant" : angle === "side" ? "Zijkant" : "Achterkant", angle === "front" ? "Front" : angle === "side" ? "Side" : "Back");
  return `<div class="emp-facts-photo-slot">
    ${photo?.url ? `<img src="${esc(photo.url)}" alt="${esc(labelText)} ${esc(date)}">` : `<span aria-hidden="true">＋</span>`}
    <button type="button" data-action="photo-upload" data-date="${esc(date)}" data-angle="${angle}" aria-label="${text("Upload", "Upload")} ${esc(labelText)}">${photo?.url ? "↻" : "+"}</button>
    <input type="file" accept="image/*" data-photo-file="${esc(date)}:${angle}" aria-label="${text("Foto uploaden", "Upload photo")} ${esc(labelText)}">
    <small>${labelText}</small>
  </div>`;
}

function renderTrackerCard(key) {
  const record = getLog(todayKey());
  const title = {
    weight: text("Gewicht", "Weight"),
    energy: text("Energielevel", "Energy level"),
    cycle: text("Menstruatiecyclus", "Menstrual cycle"),
    pain: text("Pijn & blessure", "Pain & injury"),
    measurements: text("Lichaamsmaten", "Measurements"),
    photos: text("Progressiefoto's", "Progress photos")
  }[key];
  return `<section class="emp-facts-card emp-facts-tracker-card">
    <div class="emp-facts-card-heading">
      <h3><span aria-hidden="true">${trackerIcon(key)}</span>${title}</h3>
      ${key === "weight" || key === "energy" || key === "measurements" || key === "photos" ? `<button type="button" data-action="open-view" data-view="${key}" class="emp-facts-small-action" aria-label="${text("Details", "Details")} ${title}" title="${text("Details", "Details")}">↗</button>` : ""}
    </div>
    ${activeTrackerSummary(key, record)}
  </section>`;
}

function renderHome() {
  const enabled = TRACKER_KEYS.filter((key) => factsState.settings.enabledTrackers[key]);
  return `${renderCalendar()}
    <section class="emp-facts-tracker-section">
      <div class="emp-facts-section-heading">
        <h2>${text("Actieve trackers", "Active trackers")}</h2>
        <button type="button" class="emp-facts-small-action" data-action="settings" title="${text("Trackers instellen", "Configure trackers")}" aria-label="${text("Trackers instellen", "Configure trackers")}">⚙</button>
      </div>
      ${enabled.length
        ? `<div class="emp-facts-tracker-grid">${enabled.map(renderTrackerCard).join("")}</div>`
        : `<section class="emp-facts-card emp-facts-empty">${text("Je hebt nog geen trackers ingeschakeld.", "You have not enabled any trackers yet.")} <button type="button" data-action="settings">${text("Trackers kiezen", "Choose trackers")}</button></section>`}
    </section>`;
}

function renderSettingsDialog() {
  const trackerLabels = {
    weight: text("Gewicht", "Weight"),
    energy: text("Energielevel", "Energy level"),
    cycle: text("Menstruatiecyclus", "Menstrual cycle"),
    pain: text("Pijn & blessure", "Pain & injury"),
    measurements: text("Lichaamsmaten", "Measurements"),
    photos: text("Progressiefoto's", "Progress photos")
  };
  return `<div class="emp-facts-overlay emp-facts-settings-overlay" data-overlay="settings">
    <section class="emp-facts-dialog emp-facts-settings-dialog" role="dialog" aria-modal="true" aria-labelledby="factsSettingsTitle">
      <div class="emp-facts-dialog-heading">
        <div class="emp-facts-settings-heading-copy">
          <span class="emp-facts-settings-heading-icon" aria-hidden="true">⚙</span>
          <div><h2 id="factsSettingsTitle">${text("Facts-instellingen", "Facts settings")}</h2><p class="emp-facts-muted">${text("Kies wat je wilt tracken en pas de icoontjes aan.", "Choose what to track and customize the icons.")}</p></div>
        </div>
        <button type="button" data-action="close-settings" aria-label="${text("Sluiten", "Close")}">×</button>
      </div>
      <div class="emp-facts-settings-content">
        <section class="emp-facts-settings-section" aria-labelledby="factsTrackersHeading">
          <div class="emp-facts-settings-section-heading"><h3 id="factsTrackersHeading">${text("Trackers", "Trackers")}</h3><span>${text("Kies de onderdelen die je wilt bijhouden.", "Choose what you want to track.")}</span></div>
          <div class="emp-facts-settings-list">
            ${TRACKER_KEYS.map((key) => `<div class="emp-facts-setting-row emp-facts-tracker-setting"><input id="factsTracker-${key}" type="checkbox" data-setting-tracker="${key}" ${factsState.settings.enabledTrackers[key] ? "checked" : ""}><label class="emp-facts-setting-copy" for="factsTracker-${key}"><span class="emp-facts-setting-icon" aria-hidden="true">${trackerIcon(key)}</span><span>${esc(trackerLabels[key])}</span></label><select data-setting-icon="${key}" aria-label="${text("Icoon voor", "Icon for")} ${esc(trackerLabels[key])}">${ICON_OPTIONS.map((icon) => `<option value="${icon}" ${(factsState.settings.customTrackerIcons[key] || TRACKER_ICONS[key]) === icon ? "selected" : ""}>${icon}</option>`).join("")}</select></div>`).join("")}
          </div>
        </section>
        <section class="emp-facts-settings-section emp-facts-settings-subsection" aria-labelledby="factsMeasurementsHeading">
          <div class="emp-facts-settings-section-heading"><h3 id="factsMeasurementsHeading">${text("Lichaamsmaten op het dashboard", "Measurements on dashboard")}</h3><span>${text("Kies welke metingen op je overzicht verschijnen.", "Choose which measurements appear on your overview.")}</span></div>
          <div class="emp-facts-measurement-settings">
            ${MEASUREMENT_KEYS.map((key) => `<label class="emp-facts-setting-row emp-facts-measurement-setting"><input type="checkbox" data-setting-measure="${key}" ${factsState.settings.measurementFields[key]?.showOnDashboard ? "checked" : ""}><span>${label(MEASUREMENT_LABELS, key)}</span></label>`).join("")}
          </div>
        </section>
        <section class="emp-facts-settings-section emp-facts-settings-cycle" aria-labelledby="factsCycleSettingsHeading">
          <div class="emp-facts-settings-section-heading"><h3 id="factsCycleSettingsHeading">${text("Cyclus", "Cycle")}</h3><span>${text("Voor een persoonlijkere cyclusweergave.", "For a more personalized cycle view.")}</span></div>
          <div class="emp-facts-cycle-settings-grid">
            <label><span>${text("Gemiddelde cycluslengte", "Average cycle length")}</span><span class="emp-facts-cycle-setting-value"><input type="number" min="15" max="60" data-setting-cycle-length value="${factsState.settings.cycleLength}"><small>${text("dagen", "days")}</small></span></label>
            <label><span>${text("Gemiddelde menstruatieduur", "Average period length")}</span><span class="emp-facts-cycle-setting-value"><input type="number" min="1" max="14" data-setting-period-length value="${factsState.settings.periodLength}"><small>${text("dagen", "days")}</small></span></label>
          </div>
        </section>
      </div>
      <div class="emp-facts-dialog-actions"><button type="button" class="emp-facts-primary-btn" data-action="save-settings">${text("Opslaan", "Save")}</button></div>
    </section>
  </div>`;
}

function renderGoalDialog() {
  const goal = factsState.weightGoal.activeGoal || {};
  return `<div class="emp-facts-overlay" data-overlay="goal">
    <form class="emp-facts-dialog" data-form="goal" role="dialog" aria-modal="true" aria-labelledby="factsGoalTitle">
      <div class="emp-facts-dialog-heading"><h2 id="factsGoalTitle">${text("Doelgewicht", "Weight goal")}</h2><button type="button" data-action="close-goal" aria-label="${text("Sluiten", "Close")}">×</button></div>
      <label>${text("Doelgewicht (kg)", "Target weight (kg)")}<input type="number" name="targetWeightKg" min="20" max="400" step="0.1" required value="${goal.targetWeightKg ?? ""}"></label>
      <label>${text("Streefdatum", "Target date")}<input type="date" name="targetDate" required value="${esc(goal.targetDate || "")}"></label>
      <div class="emp-facts-dialog-actions"><button type="button" class="emp-facts-secondary-btn" data-action="close-goal">${text("Annuleren", "Cancel")}</button><button type="submit" class="emp-facts-primary-btn">${text("Doel opslaan", "Save goal")}</button></div>
    </form>
  </div>`;
}

function renderDayDialog() {
  const date = selectedFactDate || context?.date || todayKey();
  const record = getLog(date);
  return `<div class="emp-facts-overlay" data-overlay="day">
    <section class="emp-facts-dialog emp-facts-day-dialog" role="dialog" aria-modal="true" aria-labelledby="factsDayTitle">
      <div class="emp-facts-dialog-heading"><div><h2 id="factsDayTitle">${dateLabel(date, { dateStyle: "full" })}</h2><p class="emp-facts-muted">${text("Dagdetails en logboek", "Day details and log")}</p></div><button type="button" data-action="close-day" aria-label="${text("Sluiten", "Close")}">×</button></div>
      ${record.cycleFlow ? `<p class="emp-facts-detail-line">🩸 ${label(FLOW_LABELS, record.cycleFlow)}${cycleInfo(date) ? ` · ${text("Cyclusdag", "Cycle day")} ${cycleInfo(date).day}` : ""}</p>` : ""}
      ${record.weightKg != null ? `<p class="emp-facts-detail-line">⚖️ ${fmtNumber(record.weightKg)} kg <button type="button" data-action="delete-value" data-date="${date}" data-field="weightKg">×</button></p>` : ""}
      ${record.energyLevel != null ? `<p class="emp-facts-detail-line">⚡ ${text("Energie", "Energy")}: ${record.energyLevel}/5 <button type="button" data-action="delete-value" data-date="${date}" data-field="energyLevel">×</button></p>` : ""}
      ${record.painEntries?.map((entry, index) => `<p class="emp-facts-detail-line">🩹 ${label(PAIN_PART_LABELS, entry.bodyPart)} · ${label(PAIN_TYPE_LABELS, entry.severity)} <button type="button" data-action="remove-pain" data-index="${index}" data-date="${date}">×</button></p>`).join("") || ""}
      ${Object.entries(record.measurements || {}).map(([key, value]) => `<p class="emp-facts-detail-line">📏 ${label(MEASUREMENT_LABELS, key)}: ${fmtNumber(value)} cm <button type="button" data-action="delete-value" data-date="${date}" data-field="measurement:${key}">×</button></p>`).join("")}
      <div class="emp-facts-day-quick">
        ${factsState.settings.enabledTrackers.weight ? `<label>${text("Gewicht (kg)", "Weight (kg)")}<input type="number" min="20" max="400" step="0.1" data-input="day-weight" value="${record.weightKg ?? ""}"></label><button type="button" data-action="save-day-weight">${text("Opslaan", "Save")}</button>` : ""}
        ${factsState.settings.enabledTrackers.energy ? `<div class="emp-facts-day-energy"><span>${text("Energie", "Energy")}</span>${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="${Number(record.energyLevel) === n ? "is-selected" : ""}" data-action="save-day-energy" data-value="${n}">${n}</button>`).join("")}</div>` : ""}
        ${factsState.settings.enabledTrackers.cycle ? `<div class="emp-facts-day-tracker"><strong>${text("Bloedverlies", "Menstrual flow")}</strong><div class="emp-facts-flow-picker">${CYCLE_FLOWS.map((flow) => `<button type="button" class="${record.cycleFlow === flow ? "is-selected" : ""}" data-action="save-day-cycle" data-value="${flow}">${label(FLOW_LABELS, flow)}</button>`).join("")}</div></div>` : ""}
        ${factsState.settings.enabledTrackers.pain ? `<div class="emp-facts-day-tracker"><strong>${text("Pijn of blessure toevoegen", "Add pain or injury")}</strong><div class="emp-facts-inline-input"><select data-input="day-pain-part">${PAIN_PARTS.map((part) => `<option value="${part}">${label(PAIN_PART_LABELS, part)}</option>`).join("")}</select><select data-input="day-pain-type">${PAIN_TYPES.map((type) => `<option value="${type}">${label(PAIN_TYPE_LABELS, type)}</option>`).join("")}</select><button type="button" class="emp-facts-plus-btn" data-action="add-day-pain" aria-label="${text("Pijnitem toevoegen", "Add pain entry")}">+</button></div></div>` : ""}
        ${factsState.settings.enabledTrackers.measurements ? `<div class="emp-facts-day-tracker"><strong>${text("Lichaamsmaten (cm)", "Measurements (cm)")}</strong><div class="emp-facts-measurement-values">${MEASUREMENT_KEYS.map((key) => `<label>${label(MEASUREMENT_LABELS, key)}<input type="number" min="1" max="300" step="0.1" data-day-measurement="${key}" value="${record.measurements?.[key] ?? ""}"></label>`).join("")}</div><button type="button" class="emp-facts-text-action" data-action="save-day-measurements">${text("Metingen opslaan", "Save measurements")}</button></div>` : ""}
        ${factsState.settings.enabledTrackers.photos ? `<div class="emp-facts-day-tracker"><strong>${text("Progressiefoto's", "Progress photos")}</strong><div class="emp-facts-photo-slots">${["front", "side", "back"].map((angle) => renderPhotoSlot(date, angle)).join("")}</div></div>` : ""}
      </div>
      <div class="emp-facts-dialog-actions"><button type="button" class="emp-facts-secondary-btn" data-action="close-day">${text("Sluiten", "Close")}</button></div>
    </section>
  </div>`;
}

function allLogDates() {
  return Object.keys(factsState.logs).filter((date) => factsState.logs[date] && hasLogValues(factsState.logs[date])).sort();
}

function latestWeight() {
  const entry = allLogDates().reverse().find((date) => factsState.logs[date].weightKg != null);
  return entry ? { date: entry, value: Number(factsState.logs[entry].weightKg) } : null;
}

window.getFactsPulseSummary = () => {
  context = context || window.getAppContext?.() || null;
  if (!context) return { value: "–", detail: "", loading: true };
  ensureOwnerState();
  if (loading) return { value: "–", detail: "", loading: true };
  const latest = latestWeight();
  return latest
    ? { value: `${fmtNumber(latest.value)} kg`, detail: `${text("Laatste weging", "Latest weigh-in")} · ${dateLabel(latest.date)}` }
    : { value: "–", detail: text("Nog geen meting · Tik om toe te voegen", "No measurement · Tap to add") };
};

function previousWeight() {
  const entries = allLogDates().filter((date) => factsState.logs[date].weightKg != null);
  const date = entries.at(-2);
  return date ? { date, value: Number(factsState.logs[date].weightKg) } : null;
}

function latestMeasurement(key) {
  const dates = allLogDates().filter((date) => factsState.logs[date].measurements?.[key] != null);
  const date = dates.at(-1);
  return date ? { date, value: Number(factsState.logs[date].measurements[key]) } : null;
}

function periodRange() {
  if (selectedPeriod === "all") return { start: "", end: "" };
  const base = dateObj(todayKey());
  const months = selectedPeriod === "month" ? 1 : selectedPeriod === "quarter" ? 3 : selectedPeriod === "half" ? 6 : 12;
  const start = new Date(base.getFullYear(), base.getMonth() - months + 1, 1);
  const end = new Date(base.getFullYear(), base.getMonth() + 1, 0);
  const toKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  return { start: toKey(start), end: toKey(end) };
}

function readings(metric) {
  const { start, end } = periodRange();
  return allLogDates().filter((date) => (!start || date >= start) && (!end || date <= end)).map((date) => {
    const record = factsState.logs[date];
    const value = metric === "weight"
      ? record.weightKg
      : metric === "energy"
        ? record.energyLevel
        : metric === "measurements"
          ? record.measurements?.[selectedMetric]
          : null;
    return value == null ? null : { date, value: Number(value) };
  }).filter(Boolean);
}

function renderPeriodPicker() {
  return `<div class="emp-facts-period-picker" role="group" aria-label="${text("Periode", "Period")}">${PERIODS.map((key) => `<button type="button" class="${selectedPeriod === key ? "is-active" : ""}" data-period="${key}" aria-pressed="${selectedPeriod === key}">${label(PERIOD_LABELS, key)}</button>`).join("")}</div>`;
}

function renderLineChart(points, unit) {
  if (!points.length) return `<div class="emp-facts-chart-empty">${text("Nog niet genoeg metingen voor een grafiek.", "Not enough data for a chart yet.")}</div>`;
  const width = 600;
  const height = 220;
  const pad = { left: 42, right: 18, top: 22, bottom: 32 };
  const values = points.map((point) => point.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max === min ? Math.max(1, Math.abs(max) * 0.05) : max - min;
  const low = min - span * 0.12;
  const high = max + span * 0.12;
  const x = (index) => pad.left + (points.length === 1 ? (width - pad.left - pad.right) / 2 : index * (width - pad.left - pad.right) / (points.length - 1));
  const y = (value) => height - pad.bottom - ((value - low) / (high - low)) * (height - pad.top - pad.bottom);
  const line = points.map((point, index) => `${x(index)},${y(point.value)}`).join(" ");
  const dots = points.map((point, index) => `<circle cx="${x(index)}" cy="${y(point.value)}" r="4" class="emp-facts-chart-point"><title>${dateLabel(point.date)} · ${fmtNumber(point.value)} ${unit}</title></circle>`).join("");
  const first = points[0];
  const last = points[points.length - 1];
  return `<svg class="emp-facts-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${text("Evolutiegrafiek", "Progress chart")}">
    <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${height - pad.bottom}" class="emp-facts-chart-axis"/>
    <line x1="${pad.left}" y1="${height - pad.bottom}" x2="${width - pad.right}" y2="${height - pad.bottom}" class="emp-facts-chart-axis"/>
    ${[0, 1, 2].map((index) => {
      const value = low + (high - low) * index / 2;
      return `<line x1="${pad.left}" y1="${y(value)}" x2="${width - pad.right}" y2="${y(value)}" class="emp-facts-chart-grid"/><text x="${pad.left - 7}" y="${y(value) + 4}" text-anchor="end" class="emp-facts-chart-label">${fmtNumber(value, 1)}</text>`;
    }).join("")}
    <polyline points="${line}" class="emp-facts-chart-line"/>
    ${dots}
    <text x="${pad.left}" y="${height - 7}" class="emp-facts-chart-label">${dateLabel(first.date, { month: "short" })}</text>
    <text x="${width - pad.right}" y="${height - 7}" text-anchor="end" class="emp-facts-chart-label">${dateLabel(last.date, { month: "short" })}</text>
  </svg>`;
}

function deltaText(points, unit) {
  if (points.length < 2) return text("—", "—");
  const delta = points[points.length - 1].value - points[points.length - 2].value;
  return `${delta > 0 ? "+" : ""}${fmtNumber(delta)} ${unit}`;
}

function renderReadingList(points, unit, metricLabel) {
  if (!points.length) return `<p class="emp-facts-empty">${text("Nog geen metingen in deze periode.", "No measurements in this period yet.")}</p>`;
  return `<div class="emp-facts-reading-list">
    <div class="emp-facts-reading-heading"><h3>${text("Metingen (historiek)", "Measurements (history)")}</h3><span>${metricLabel}</span></div>
    ${[...points].reverse().map((point, index, reverse) => {
      const previous = reverse[index + 1];
      const delta = previous ? point.value - previous.value : null;
      return `<div class="emp-facts-reading-row">
        <button type="button" class="emp-facts-reading-main" data-action="open-day" data-date="${point.date}">
          <time datetime="${point.date}">${dateLabel(point.date, { day: "numeric", month: "short", year: "numeric" })}</time><strong>${fmtNumber(point.value)} ${unit}</strong>
        </button>
        <span class="emp-facts-reading-delta">${delta == null ? "—" : `${delta > 0 ? "+" : ""}${fmtNumber(delta)} ${unit}`}</span>
        <button type="button" class="emp-facts-edit-btn" data-action="edit-reading" data-date="${point.date}" data-metric="${metricLabel === text("Gewicht", "Weight") ? "weightKg" : metricLabel === text("Energie", "Energy") ? "energyLevel" : `measurement:${selectedMetric}`}" aria-label="${text("Meting bewerken", "Edit reading")}">✎</button>
        <button type="button" class="emp-facts-delete-btn" data-action="delete-reading" data-date="${point.date}" data-metric="${metricLabel === text("Gewicht", "Weight") ? "weightKg" : metricLabel === text("Energie", "Energy") ? "energyLevel" : `measurement:${selectedMetric}`}" aria-label="${text("Meting verwijderen", "Delete reading")}">×</button>
      </div>`;
    }).join("")}
  </div>`;
}

function renderDetail(view) {
  const title = label(VIEW_LABELS, view);
  if (view === "photos") return renderPhotosDetail();
  if (view === "history") return renderHistoryDetail();
  const metric = view === "measurements" ? "measurements" : view;
  const points = readings(metric);
  const unit = view === "weight" ? "kg" : view === "energy" ? "/5" : "cm";
  const latest = points.at(-1);
  const metricSelect = view === "measurements" ? `<label class="emp-facts-metric-select">${text("Meting", "Measurement")}<select data-metric-select>${MEASUREMENT_KEYS.map((key) => `<option value="${key}" ${selectedMetric === key ? "selected" : ""}>${label(MEASUREMENT_LABELS, key)}</option>`).join("")}</select></label>` : "";
  const goal = view === "weight" ? renderGoalDetail() : "";
  return `<section class="emp-facts-card emp-facts-detail-card">
    <div class="emp-facts-detail-top">
      <div class="emp-facts-detail-title"><button type="button" data-action="back-home" aria-label="${text("Terug naar overzicht", "Back to overview")}">‹</button><span>${trackerIcon(view === "measurements" ? "measurements" : view)}</span><h2>${title}</h2></div>
      <button type="button" class="emp-facts-plus-btn" data-action="${view === "weight" ? "goal" : "open-day"}" ${view === "weight" ? "" : `data-date="${todayKey()}"`}>+</button>
    </div>
    ${renderPeriodPicker()}
    ${metricSelect}
    <div class="emp-facts-detail-summary"><strong>${latest ? `${fmtNumber(latest.value)} ${unit}` : "—"}</strong><span>${latest ? `${dateLabel(latest.date)} · ${deltaText(points, unit)}` : text("Nog geen data", "No data yet")}</span></div>
    ${goal}
    <section class="emp-facts-card emp-facts-chart-card"><h3>${text("Evolutiecurve", "Progress")}</h3>${renderLineChart(points, unit)}</section>
    ${renderReadingList(points, unit, title)}
  </section>`;
}

function renderGoalDetail() {
  const goal = factsState.weightGoal.activeGoal;
  const latest = latestWeight();
  if (!goal) return `<section class="emp-facts-card emp-facts-goal-card">${factsState.weightGoal.goalHistory.at(-1)?.status === "achieved" ? "🏆 " + text("Doel behaald!", "Goal achieved!") : text("Stel een doelgewicht in en volg je voortgang.", "Set a target weight and track your progress.")}<button type="button" class="emp-facts-primary-btn" data-action="goal">+ ${text("Nieuw doel", "New goal")}</button>${renderGoalHistory()}</section>`;
  const remaining = Number(latest?.value ?? goal.startWeightKg) - Number(goal.targetWeightKg);
  return `<section class="emp-facts-card emp-facts-goal-card"><h3>${text("Doelgewicht", "Weight goal")}</h3>
    <p>${text("Streefgewicht", "Target weight")}: <strong>${fmtNumber(goal.targetWeightKg)} kg</strong> · ${dateLabel(goal.targetDate)}</p>
    <p>${text("Nog te gaan", "Remaining")}: <strong>${fmtNumber(Math.abs(remaining))} kg</strong></p>
    <button type="button" class="emp-facts-text-action" data-action="goal">${text("Doel bewerken", "Edit goal")}</button>
    ${renderGoalHistory()}
  </section>`;
}

function renderGoalHistory() {
  const history = factsState.weightGoal.goalHistory || [];
  if (!history.length) return "";
  return `<div class="emp-facts-goal-history"><h4>${text("Eerder behaalde doelen", "Previously achieved goals")}</h4>${[...history].reverse().map((goal) => `<p>🏆 ${fmtNumber(goal.targetWeightKg)} kg · ${dateLabel(goal.achievedDate)}</p>`).join("")}</div>`;
}

function photosInPeriod() {
  const { start, end } = periodRange();
  return Object.values(factsState.photos)
    .filter((photo) => photo.date && (!start || photo.date >= start) && (!end || photo.date <= end))
    .sort((a, b) => a.date.localeCompare(b.date));
}

function angleLabel(angle) {
  return text(angle === "front" ? "Voorkant" : angle === "side" ? "Zijkant" : "Achterkant", angle === "front" ? "Front" : angle === "side" ? "Side" : "Back");
}

function renderPhotoComparison(date, angle) {
  const image = factsState.photos[date]?.angles?.[angle]?.url;
  const weight = factsState.photos[date]?.weightKg;
  const waist = factsState.photos[date]?.waistCm;
  return `<article class="emp-facts-photo-compare-card">
    <h3>${date ? dateLabel(date, { day: "2-digit", month: "short", year: "numeric" }) : text("Kies een datum", "Choose a date")}</h3>
    <p>${weight != null ? `${fmtNumber(weight)} kg` : ""}${weight != null && waist != null ? " · " : ""}${waist != null ? `${text("Taille", "Waist")} ${fmtNumber(waist)} cm` : ""}</p>
    ${image ? `<img src="${esc(image)}" alt="${angleLabel(angle)} ${date}">` : `<div class="emp-facts-photo-placeholder"><span>${angleLabel(angle)}</span><button type="button" data-action="photo-upload" data-date="${esc(date)}" data-angle="${angle}" ${date ? "" : "disabled"}>+ ${text("Foto toevoegen", "Add photo")}</button></div>`}
    <input type="file" accept="image/*" data-photo-file="${esc(date)}:${angle}" aria-label="${text("Foto uploaden", "Upload photo")}">
  </article>`;
}

function renderPhotosDetail() {
  const photos = photosInPeriod();
  const dates = photos.map((photo) => photo.date);
  const current = todayKey();
  const dateA = dates.includes(photoCompareA) ? photoCompareA : dates[0] || current;
  const dateB = dates.includes(photoCompareB) ? photoCompareB : dates.at(-1) || current;
  photoCompareA = dateA;
  photoCompareB = dateB;
  return `<section class="emp-facts-card emp-facts-detail-card">
    <div class="emp-facts-detail-top"><div class="emp-facts-detail-title"><button type="button" data-action="back-home" aria-label="${text("Terug naar overzicht", "Back to overview")}">‹</button><span>${trackerIcon("photos")}</span><h2>${label(VIEW_LABELS, "photos")}</h2></div><button type="button" class="emp-facts-plus-btn" data-action="photo-upload" data-date="${current}" data-angle="front" aria-label="${text("Foto toevoegen", "Add photo")}">+</button></div>
    ${renderPeriodPicker()}
    <div class="emp-facts-angle-picker" role="group" aria-label="${text("Vergelijkingshoek", "Comparison angle")}">${["front", "side", "back"].map((angle) => `<button type="button" class="${photoCompareAngle === angle ? "is-active" : ""}" data-angle-select="${angle}">${angleLabel(angle)}</button>`).join("")}</div>
    <div class="emp-facts-compare-selectors">
      <label>${text("Datum A", "Date A")}<select data-photo-date="a">${dateOptions(dates, dateA)}</select></label><span>vs</span>
      <label>${text("Datum B", "Date B")}<select data-photo-date="b">${dateOptions(dates, dateB)}</select></label>
      <button type="button" data-action="swap-dates" title="${text("Datums omwisselen", "Swap dates")}" aria-label="${text("Datums omwisselen", "Swap dates")}">⇄</button>
    </div>
    <div class="emp-facts-photo-comparison">${renderPhotoComparison(dateA, photoCompareAngle)}${renderPhotoComparison(dateB, photoCompareAngle)}</div>
    <div class="emp-facts-photo-delta">${photoDelta(dateA, dateB)}</div>
    <div class="emp-facts-reading-heading"><h3>${text("Tijdlijn foto's", "Photo timeline")}</h3></div>
    ${photos.length ? `<div class="emp-facts-photo-timeline">${[...photos].reverse().map((photo) => `<button type="button" data-photo-date-select="${photo.date}" aria-label="${dateLabel(photo.date)}">
      <span class="emp-facts-timeline-thumb">${photo.angles?.front?.url ? `<img src="${esc(photo.angles.front.url)}" alt="">` : "＋"}</span>
      <time>${dateLabel(photo.date, { day: "2-digit", month: "short" })}</time><small>${["front", "side", "back"].map((angle) => photo.angles?.[angle]?.url ? angle[0].toUpperCase() : "·").join(" · ")}</small>
    </button>`).join("")}<button type="button" data-action="photo-upload" data-date="${current}" data-angle="front" class="emp-facts-timeline-add">+<small>${text("Nieuwe opname", "New set")}</small></button></div>` : `<p class="emp-facts-empty">${text("Nog geen foto's. Voeg een opname toe voor voorkant, zijkant of achterkant.", "No photos yet. Add a front, side or back photo set.")}</p>`}
  </section>`;
}

let photoCompareAngle = "front";
let photoCompareA = "";
let photoCompareB = "";

function dateOptions(dates, selected) {
  const options = dates.length ? dates : [todayKey()];
  return options.map((date) => `<option value="${date}" ${date === selected ? "selected" : ""}>${dateLabel(date, { day: "2-digit", month: "short", year: "numeric" })}</option>`).join("");
}

function photoDelta(dateA, dateB) {
  const a = factsState.photos[dateA] || {};
  const b = factsState.photos[dateB] || {};
  const weightDelta = a.weightKg != null && b.weightKg != null ? `${fmtNumber(Number(b.weightKg) - Number(a.weightKg))} kg` : "";
  const waistDelta = a.waistCm != null && b.waistCm != null ? `${fmtNumber(Number(b.waistCm) - Number(a.waistCm))} cm ${text("taille", "waist")}` : "";
  return [weightDelta, waistDelta].filter(Boolean).length ? `<span>${text("Verschil", "Change")}: ${[weightDelta, waistDelta].filter(Boolean).join(" · ")}</span>` : `<span>${text("Geen gewicht- of tailledata voor beide datums.", "No weight or waist data for both dates.")}</span>`;
}

function renderHistoryDetail() {
  const { start, end } = periodRange();
  const dates = allLogDates().filter((date) => (!start || date >= start) && (!end || date <= end)).reverse();
  return `<section class="emp-facts-card emp-facts-detail-card">
    <div class="emp-facts-detail-top"><div class="emp-facts-detail-title"><button type="button" data-action="back-home" aria-label="${text("Terug naar overzicht", "Back to overview")}">‹</button><span>◷</span><h2>${label(VIEW_LABELS, "history")}</h2></div></div>
    ${renderPeriodPicker()}
    ${dates.length ? `<div class="emp-facts-history-list">${dates.map((date) => {
      const record = factsState.logs[date];
      const details = [];
      if (record.weightKg != null) details.push(`${fmtNumber(record.weightKg)} kg`);
      if (record.energyLevel != null) details.push(`${text("Energie", "Energy")} ${record.energyLevel}/5`);
      if (record.cycleFlow) details.push(label(FLOW_LABELS, record.cycleFlow));
      if (record.painEntries?.length) details.push(record.painEntries.map((entry) => `${label(PAIN_PART_LABELS, entry.bodyPart)} · ${label(PAIN_TYPE_LABELS, entry.severity)}`).join(", "));
      const measures = Object.entries(record.measurements || {}).map(([key, value]) => `${label(MEASUREMENT_LABELS, key)} ${fmtNumber(value)} cm`);
      details.push(...measures);
      return `<article class="emp-facts-history-row"><button type="button" data-action="open-day" data-date="${date}"><time>${dateLabel(date, { day: "2-digit", month: "short", year: "numeric" })}</time><span>${details.map(esc).join(" · ")}</span></button><button type="button" data-action="delete-log" data-date="${date}" aria-label="${text("Dag verwijderen", "Delete day")}">×</button></article>`;
    }).join("")}</div>` : `<p class="emp-facts-empty">${text("Geen gegevens in deze periode.", "No data in this period.")}</p>`}
  </section>`;
}

function renderDialogs() {
  return `${settingsOpen ? renderSettingsDialog() : ""}${goalOpen ? renderGoalDialog() : ""}${dayOpen ? renderDayDialog() : ""}`;
}

function render() {
  const root = document.getElementById("empFactsView");
  if (!root || root.classList.contains("hidden")) return;
  if (!root.dataset.factsBound) {
    root.dataset.factsBound = "true";
    root.addEventListener("click", handleClick);
    root.addEventListener("change", handleChange);
    root.addEventListener("submit", handleSubmit);
  }
  if (!calendarMonth) calendarMonth = monthKeyForDate(todayKey());
  root.innerHTML = `${renderHeader()}<div class="emp-facts-content">${activeView === "home" ? renderHome() : renderDetail(activeView)}</div>${renderDialogs()}`;
}

export function renderFactsPage(nextContext) {
  if (nextContext) context = nextContext;
  const preferredPeriod = context?.userData?.defaultChartPeriod || null;
  if (preferredPeriod !== configuredDefaultPeriod) {
    selectedPeriod = ["month", "quarter", "year"].includes(preferredPeriod) ? preferredPeriod : "quarter";
    configuredDefaultPeriod = preferredPeriod;
  }
  const root = document.getElementById("empFactsView");
  if (!root || root.classList.contains("hidden") || !context) return;
  if (context.date && context.date !== lastSelectedDate) {
    const previousMonth = lastSelectedDate ? monthKeyForDate(lastSelectedDate) : "";
    const currentMonth = monthKeyForDate(context.date);
    if (!calendarMonth || (previousMonth && calendarMonth === previousMonth)) calendarMonth = currentMonth;
    lastSelectedDate = context.date;
  }
  ensureOwnerState();
  render();
}

window.openFactsSettings = () => {
  activeView = "home";
  settingsOpen = true;
  renderFactsPage(context);
};

window.openFactsHome = () => {
  activeView = "home";
  settingsOpen = false;
  goalOpen = false;
  dayOpen = false;
  window.renderFactsPage?.();
};

function showHomeDay(date) {
  selectedFactDate = date;
  dayOpen = true;
  if (typeof window.selectDate === "function" && date !== context?.date) window.selectDate(date);
  else renderFactsPage(context);
}

function currentPhoto(date) {
  if (!factsState.photos[date]) factsState.photos[date] = { date, angles: {} };
  if (!factsState.photos[date].angles) factsState.photos[date].angles = {};
  return factsState.photos[date];
}

async function compressImage(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 720 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const url = canvas.toDataURL("image/jpeg", 0.72);
  if (url.length > 750_000) throw new Error(text("Foto is te groot. Kies een kleinere afbeelding.", "Photo is too large. Choose a smaller image."));
  return url;
}

async function handlePhotoFile(input) {
  const [date, angle] = input.dataset.photoFile.split(":");
  const file = input.files?.[0];
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    showToast(text("Kies een afbeeldingsbestand.", "Choose an image file."), "bg-rose-600");
    return;
  }
  const url = await compressImage(file);
  const photo = currentPhoto(date);
  const previousAngle = photo.angles[angle];
  photo.angles[angle] = { url, uploadedAt: new Date().toISOString() };
  const log = { ...getLog(date) };
  if (log.weightKg != null) photo.weightKg = log.weightKg;
  if (log.measurements?.waist != null) photo.waistCm = log.measurements.waist;
  try {
    await savePhoto(date);
  } catch (error) {
    if (previousAngle) photo.angles[angle] = previousAngle;
    else delete photo.angles[angle];
    if (!Object.values(photo.angles).some((entry) => entry?.url)) delete factsState.photos[date];
    throw error;
  }
  showToast(text("Foto opgeslagen.", "Photo saved."));
}

function handleClick(event) {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.matches(".emp-facts-day")) {
    showHomeDay(button.dataset.date);
    return;
  }
  if (button.dataset.view) {
    activeView = button.dataset.view;
    dayOpen = false;
    renderFactsPage(context);
    return;
  }
  if (button.dataset.period) {
    selectedPeriod = button.dataset.period;
    renderFactsPage(context);
    return;
  }
  if (button.dataset.metricSelect) return;
  if (button.dataset.angleSelect) {
    photoCompareAngle = button.dataset.angleSelect;
    renderFactsPage(context);
    return;
  }
  if (button.dataset.photoDateSelect) {
    photoCompareA = button.dataset.photoDateSelect;
    photoCompareB = button.dataset.photoDateSelect;
    renderFactsPage(context);
    return;
  }
  const action = button.dataset.action;
  if (!action) return;
  if (action === "settings") {
    settingsOpen = true;
    renderFactsPage(context);
  } else if (action === "close-settings") {
    settingsOpen = false;
    renderFactsPage(context);
  } else if (action === "goal") {
    goalOpen = true;
    renderFactsPage(context);
  } else if (action === "close-goal") {
    goalOpen = false;
    renderFactsPage(context);
  } else if (action === "month-prev" || action === "month-next") {
    calendarMonth = addMonths(calendarMonth || monthKeyForDate(todayKey()), action === "month-prev" ? -1 : 1);
    renderFactsPage(context);
  } else if (action === "open-day") {
    showHomeDay(button.dataset.date);
  } else if (action === "close-day") {
    dayOpen = false;
    renderFactsPage(context);
  } else if (action === "back-home") {
    activeView = "home";
    renderFactsPage(context);
  } else if (action === "open-view") {
    activeView = button.dataset.view;
    renderFactsPage(context);
  } else if (action === "save-weight") {
    const input = document.querySelector('#empFactsView [data-input="weight"]');
    const value = Number(input?.value);
    if (!Number.isFinite(value) || value < 20 || value > 400) return showToast(text("Vul een geldig gewicht in.", "Enter a valid weight."), "bg-rose-600");
    void safelyRun(async () => {
      const record = { ...getLog(todayKey()), weightKg: value };
      await saveLog(todayKey(), record);
      await checkGoalAchievement(value);
      showToast(text("Gewicht opgeslagen.", "Weight saved."));
    });
  } else if (action === "save-energy" || action === "save-day-energy") {
    const date = action === "save-day-energy" ? selectedFactDate : todayKey();
    void safelyRun(async () => {
      await saveLog(date, { ...getLog(date), energyLevel: Number(button.dataset.value) });
      showToast(text("Energielevel opgeslagen.", "Energy level saved."));
    });
  } else if (action === "save-cycle") {
    const date = todayKey();
    void safelyRun(async () => {
      const record = { ...getLog(date), cycleFlow: button.dataset.value };
      await saveLog(date, record);
      showToast(text("Cycluslog opgeslagen.", "Cycle log saved."));
    });
  } else if (action === "add-pain") {
    const part = document.querySelector('#empFactsView [data-input="pain-part"]')?.value || "other";
    const severity = document.querySelector('#empFactsView [data-input="pain-type"]')?.value || "mild";
    void safelyRun(async () => {
      const date = todayKey();
      const entries = [...(getLog(date).painEntries || []), { bodyPart: part, severity }];
      await saveLog(date, { ...getLog(date), painEntries: entries });
      showToast(text("Pijnitem opgeslagen.", "Pain entry saved."));
    });
  } else if (action === "remove-pain") {
    const date = button.dataset.date || selectedFactDate || todayKey();
    void safelyRun(async () => {
      const entries = [...(getLog(date).painEntries || [])];
      entries.splice(Number(button.dataset.index), 1);
      await saveLog(date, { ...getLog(date), painEntries: entries });
    });
  } else if (action === "save-measurements") {
    const date = todayKey();
    const measurements = { ...(getLog(date).measurements || {}) };
    document.querySelectorAll('#empFactsView [data-measurement]').forEach((input) => {
      if (input.value !== "") measurements[input.dataset.measurement] = Number(input.value);
    });
    void safelyRun(async () => {
      await saveLog(date, { ...getLog(date), measurements });
      showToast(text("Metingen opgeslagen.", "Measurements saved."));
    });
  } else if (action === "save-day-weight") {
    const input = document.querySelector('#empFactsView [data-input="day-weight"]');
    const value = Number(input?.value);
    if (!Number.isFinite(value) || value < 20 || value > 400) return showToast(text("Vul een geldig gewicht in.", "Enter a valid weight."), "bg-rose-600");
    void safelyRun(async () => {
      await saveLog(selectedFactDate, { ...getLog(selectedFactDate), weightKg: value });
      await checkGoalAchievement(value);
      showToast(text("Gewicht opgeslagen.", "Weight saved."));
    });
  } else if (action === "save-day-cycle") {
    void safelyRun(async () => {
      const date = selectedFactDate;
      const record = { ...getLog(date) };
      record.cycleFlow = button.dataset.value;
      await saveLog(date, record);
      showToast(text("Cycluslog opgeslagen.", "Cycle log saved."));
    });
  } else if (action === "add-day-pain") {
    const part = document.querySelector('#empFactsView [data-input="day-pain-part"]')?.value || "other";
    const severity = document.querySelector('#empFactsView [data-input="day-pain-type"]')?.value || "mild";
    void safelyRun(async () => {
      const date = selectedFactDate;
      const entries = [...(getLog(date).painEntries || []), { bodyPart: part, severity }];
      await saveLog(date, { ...getLog(date), painEntries: entries });
      showToast(text("Pijnitem opgeslagen.", "Pain entry saved."));
    });
  } else if (action === "save-day-measurements") {
    void safelyRun(async () => {
      const date = selectedFactDate;
      const measurements = {};
      document.querySelectorAll('#empFactsView [data-day-measurement]').forEach((input) => {
        if (input.value !== "") measurements[input.dataset.dayMeasurement] = Number(input.value);
      });
      await saveLog(date, { ...getLog(date), measurements });
      showToast(text("Metingen opgeslagen.", "Measurements saved."));
    });
  } else if (action === "edit-reading") {
    showHomeDay(button.dataset.date);
  } else if (action === "save-settings") {
    const settingsDialog = document.querySelector('#empFactsView [data-overlay="settings"]');
    const cycleLength = Number(settingsDialog.querySelector("[data-setting-cycle-length]")?.value);
    const periodLength = Number(settingsDialog.querySelector("[data-setting-period-length]")?.value);
    if (!Number.isInteger(cycleLength) || cycleLength < 15 || cycleLength > 60 || !Number.isInteger(periodLength) || periodLength < 1 || periodLength > 14 || periodLength > cycleLength) {
      showToast(text("Controleer de cycluslengte en menstruatieduur.", "Check the cycle and period lengths."), "bg-rose-600");
      return;
    }
    const settings = normalizeSettings(factsState.settings);
    settings.cycleLength = cycleLength;
    settings.periodLength = periodLength;
    settingsDialog.querySelectorAll("[data-setting-tracker]").forEach((input) => {
      settings.enabledTrackers[input.dataset.settingTracker] = input.checked;
    });
    settingsDialog.querySelectorAll("[data-setting-icon]").forEach((input) => {
      settings.customTrackerIcons[input.dataset.settingIcon] = input.value;
    });
    settingsDialog.querySelectorAll("[data-setting-measure]").forEach((input) => {
      settings.measurementFields[input.dataset.settingMeasure].showOnDashboard = input.checked;
    });
    factsState.settings = settings;
    void safelyRun(async () => {
      await saveSettings();
      settingsOpen = false;
      showToast(text("Facts-instellingen opgeslagen.", "Facts settings saved."));
    });
  } else if (action === "photo-upload") {
    const key = `${button.dataset.date}:${button.dataset.angle}`;
    document.querySelector(`#empFactsView [data-photo-file="${CSS.escape(key)}"]`)?.click();
  } else if (action === "delete-value") {
    const { date, field } = button.dataset;
    if (!window.confirm(text("Deze meting verwijderen?", "Delete this reading?"))) return;
    void safelyRun(async () => {
      const record = { ...getLog(date) };
      if (field.startsWith("measurement:")) {
        const measurements = { ...(record.measurements || {}) };
        delete measurements[field.slice("measurement:".length)];
        record.measurements = measurements;
      } else delete record[field];
      await saveLog(date, record);
    });
  } else if (action === "delete-reading") {
    if (!window.confirm(text("Deze meting verwijderen?", "Delete this reading?"))) return;
    void safelyRun(async () => removeMetric(button.dataset.date, button.dataset.metric));
  } else if (action === "delete-log") {
    if (!window.confirm(text("Alle registraties van deze dag verwijderen?", "Delete all entries for this day?"))) return;
    void safelyRun(async () => await saveLog(button.dataset.date, {}));
  } else if (action === "swap-dates") {
    [photoCompareA, photoCompareB] = [photoCompareB, photoCompareA];
    renderFactsPage(context);
  }
}

async function removeMetric(date, metric) {
  const record = { ...getLog(date) };
  if (metric.startsWith("measurement:")) {
    const measurements = { ...(record.measurements || {}) };
    delete measurements[metric.slice("measurement:".length)];
    record.measurements = measurements;
  } else delete record[metric];
  await saveLog(date, record);
}

function handleChange(event) {
  const target = event.target;
  if (target.matches("[data-metric-select]")) {
    selectedMetric = target.value;
    renderFactsPage(context);
  } else if (target.matches("[data-photo-date]")) {
    if (target.dataset.photoDate === "a") photoCompareA = target.value;
    else photoCompareB = target.value;
    renderFactsPage(context);
  } else if (target.matches("[data-photo-file]")) {
    void safelyRun(async () => handlePhotoFile(target));
  }
}

function handleSubmit(event) {
  const form = event.target.closest('[data-form="goal"]');
  if (!form) return;
  event.preventDefault();
  const formData = new FormData(form);
  const targetWeightKg = Number(formData.get("targetWeightKg"));
  const targetDate = String(formData.get("targetDate") || "");
  if (!Number.isFinite(targetWeightKg) || targetWeightKg < 20 || targetWeightKg > 400 || !targetDate) {
    showToast(text("Vul een geldig doelgewicht en streefdatum in.", "Enter a valid target weight and date."), "bg-rose-600");
    return;
  }
  const latest = latestWeight();
  factsState.weightGoal.activeGoal = {
    startWeightKg: latest?.value ?? targetWeightKg,
    startDate: latest?.date ?? todayKey(),
    targetWeightKg,
    targetDate,
    status: "active"
  };
  goalOpen = false;
  void safelyRun(async () => {
    await saveGoal();
    showToast(text("Doelgewicht opgeslagen.", "Weight goal saved."));
  });
}

async function checkGoalAchievement(weightKg) {
  const goal = factsState.weightGoal.activeGoal;
  if (!goal) return;
  const reached = Number(goal.startWeightKg) >= Number(goal.targetWeightKg)
    ? weightKg <= Number(goal.targetWeightKg)
    : weightKg >= Number(goal.targetWeightKg);
  if (!reached) return;
  factsState.weightGoal.goalHistory.push({ ...goal, achievedDate: todayKey(), status: "achieved" });
  factsState.weightGoal.activeGoal = null;
  await saveGoal();
  showToast(text("🏆 Doel behaald! Je kunt direct een nieuw doel instellen.", "🏆 Goal achieved! You can set a new goal now."));
}
