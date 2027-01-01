import {
  auth, db, googleProvider,
  signInWithPopup, signInWithRedirect, getRedirectResult,
  setPersistence, browserLocalPersistence, onAuthStateChanged, signOut,
  doc, getDoc, setDoc, deleteDoc, collection, getDocs, writeBatch
} from "./config/firebase.js";

import { I18N, CATEGORY_TRANSLATIONS } from "./data/i18n.js";
import { renderFactsPage as renderFactsModule } from "./facts.js";
import { renderFocusPage as renderFocusModule } from "./focus.js";

import {
  EXCEL_PRODUCTS_286,
  ALL_DEFAULT_PRODUCTS,
  PRODUCT_CATEGORIES_2027,
  getCategoryLabel,
  normalizeCategory,
} from "./data/products.js";

import {
  DEFAULT_EXERCISES_CATALOG, EXERCISE_CATEGORIES, EXERCISE_TYPES,
  normalizeExerciseCategory, normalizeExerciseType
} from "./data/exercises.js";

import {
  USER_ROLES,
  normalizeUserRole,
  getCurrentUserRole,
  hasRole,
  canUseFeature,
  getRoleLimit,
  loadVersionConfig
} from "./config/featureFlags.js";

import { functions, httpsCallable } from "./config/firebase.js";

const USER_DATA_CACHE_PREFIX = "empulse_2027v1_";

const FORBIDDEN_IMPORT_KEYS = new Set([
  "role",
  "roles",
  "customClaims",
  "claims",
  "isAdmin",
  "admin"
]);

function stripRoleFields(value, depth = 0) {
  if (!value || typeof value !== "object" || depth > 8) return value;

  if (Array.isArray(value)) {
    return value.map((item) => stripRoleFields(item, depth + 1));
  }

  const cleaned = {};
  for (const [key, val] of Object.entries(value)) {
    if (FORBIDDEN_IMPORT_KEYS.has(key)) continue;
    cleaned[key] = stripRoleFields(val, depth + 1);
  }
  return cleaned;
}

function sanitizeImportedBackup(rawPayload) {
  if (!rawPayload || typeof rawPayload !== "object") {
    return { data: rawPayload, strippedRole: false };
  }

  const hadRoleField = Boolean(
    rawPayload.role ||
      rawPayload.roles ||
      rawPayload.customClaims ||
      rawPayload.claims ||
      (rawPayload.profile &&
        typeof rawPayload.profile === "object" &&
        "role" in rawPayload.profile)
  );

  const cloned =
    typeof structuredClone === "function"
      ? structuredClone(rawPayload)
      : JSON.parse(JSON.stringify(rawPayload));

  const sanitized = stripRoleFields(cloned);

  // Bescherm ook eventuele state/user-subobjecten in oudere exports
  if (sanitized.profile && typeof sanitized.profile === "object") {
    delete sanitized.profile.role;
  }
  if (sanitized.user && typeof sanitized.user === "object") {
    delete sanitized.user.role;
  }

  return { data: sanitized, strippedRole: hadRoleField };
}


// ==================== 4. APP STATE ====================
const MONTHS_NL = ["JAN", "FEB", "MRT", "APR", "MEI", "JUN", "JUL", "AUG", "SEP", "OKT", "NOV", "DEC"];
const MONTHS_EN = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

// Tijdelijke brug tussen 2027-tabs en bestaande tabs in main.js
const V2027_TAB_TO_LEGACY = {
  pulse: "dashboard",
  fitness: "sport",
  fuel: "diary",
  facts: "body",
  focus: "progress",
  friends: "friends"
};

function showMainTab(tabName) {
  const fitnessView = document.getElementById("empFitnessView");
  const legacySportView = document.getElementById("sportView"); // pas aan naar jouw id indien anders
  const fuelView = document.getElementById("empFuelView");     // pas aan naar jouw id indien anders
  const recipesView = document.getElementById("recipesSection"); // idem

  [fitnessView, legacySportView, fuelView, recipesView].forEach((el) => {
    if (el) el.classList.add("hidden");
  });

  if (tabName === "fitness") {
    fitnessView?.classList.remove("hidden");
    window.initFitnessView?.();
    return;
  }

  // bestaande logica voor pulse, fuel, facts, focus, friends...
}
const setUserRoleFn = httpsCallable(functions, "setUserRole");

async function assignUserRole({ targetEmail, targetUid, newRole, reason = "" }) {
  const res = await setUserRoleFn({ targetEmail, targetUid, newRole, reason });
  // Als de admin zijn eigen rol aanpaste, meteen het token verversen:
  if (typeof refreshUserClaims === "function" && res.data?.targetUid === auth.currentUser?.uid) {
    await refreshUserClaims();
    if (typeof renderProfileRoleBadge === "function") renderProfileRoleBadge();
  }
  return res.data;
}

function formatCompactDate(isoDate, lang = "nl") {
  const [y, m, d] = String(isoDate || "").split("-").map(Number);
  if (!y || !m || !d) return "";
  const months = lang === "en" ? MONTHS_EN : MONTHS_NL;
  return `${String(d).padStart(2, "0")} ${months[m - 1]} ${y}`;
}

function shiftIsoDate(isoDate, deltaDays) {
  const [y, m, d] = String(isoDate || "").split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function syncV2027ShellUI() {
  const label = document.getElementById("empDateLabel");
  if (label) label.textContent = formatCompactDate(selectedDate, currentLang);

  const picker = document.getElementById("empDatePicker");
  if (picker && picker.value !== selectedDate) {
    picker.value = selectedDate;
  }

  const initialsEl = document.getElementById("empProfileInitials");
  const profileImage = document.getElementById("empProfileImage");
  const profileName = userData.profile?.displayName || currentUser?.displayName || "";
  if (initialsEl && profileName) {
    const parts = profileName.trim().split(/\s+/);
    initialsEl.textContent = ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase() || "U";
  }
  if (profileImage && currentUser?.photoURL && /^https:\/\//i.test(currentUser.photoURL)) {
    profileImage.src = currentUser.photoURL;
    profileImage.classList.remove("hidden");
    initialsEl?.classList.add("hidden");
  } else {
    profileImage?.removeAttribute("src");
    profileImage?.classList.add("hidden");
    initialsEl?.classList.remove("hidden");
  }
}

async function initV2027Shell({ switchTabFn, renderAllFn, openSettingsFn, openProfileFn } = {}) {
  const cfg = await loadVersionConfig();
  const topbar = document.getElementById("empTopbar");
  const bottomNav = document.getElementById("empBottomNav");

  if (!cfg.features.v2027Shell || !topbar || !bottomNav) return cfg;

  document.body.classList.add("emp-v2027-shell-active");
  topbar.classList.remove("hidden");
  bottomNav.classList.remove("hidden");

  const applyDateChange = (delta) => {
    selectedDate = shiftIsoDate(selectedDate, delta);
    syncV2027ShellUI();
    renderAllFn?.();
  };

  document.getElementById("empPrevDayBtn")?.addEventListener("click", () => applyDateChange(-1));
  document.getElementById("empNextDayBtn")?.addEventListener("click", () => applyDateChange(1));
  document.getElementById("empLogoBtn")?.addEventListener("click", () => activateTab("pulse"));
  document.getElementById("empSettingsBtn")?.addEventListener("click", () => openSettingsFn?.());
  document.getElementById("empProfileBtn")?.addEventListener("click", () => openProfileFn?.());

  const dateLabelBtn = document.getElementById("empDateLabel");
  const datePicker = document.getElementById("empDatePicker");

  if (dateLabelBtn && datePicker) {
    dateLabelBtn.addEventListener("click", () => {
      datePicker.value = selectedDate;
      if (typeof datePicker.showPicker === "function") {
        datePicker.showPicker();
      } else {
        datePicker.focus();
        datePicker.click();
      }
    });

    datePicker.addEventListener("change", (e) => {
      const val = e.target.value;
      if (!val) return;
      if (typeof window.selectDate === "function") {
        window.selectDate(val);
      } else {
        selectedDate = val;
        syncV2027ShellUI();
        renderAllFn?.();
      }
    });
  }

const hiddenForFitnessEmbed = new Set();

  const syncFitnessEmbed = (v2027Tab) => {
    const fitnessView = document.getElementById("empFitnessView");
    if (!fitnessView) return;

    const isFitness = v2027Tab === "fitness";
    fitnessView.classList.toggle("hidden", !isFitness);

    if (isFitness) {
      // 1. Verberg eventuele legacy-inhoud binnen de sport-sectie
      const sportContainer = fitnessView.closest('[data-tab="sport"], #tab-sport, #sportSection, #sportView');
      if (sportContainer) {
        sportContainer.querySelectorAll("[data-legacy-sport-content], .legacy-sport-content").forEach((el) => {
          if (!el.classList.contains("hidden")) {
            el.classList.add("hidden");
            hiddenForFitnessEmbed.add(el);
          }
        });
      }

      // 2. Verberg de recepten-/Fuel-wrapper als die nog zichtbaar is onder Fitness
      const recipeInput = document.querySelector('input[placeholder*="recept" i]');
      let recipesRoot = recipeInput?.parentElement || null;
      while (recipesRoot && recipesRoot !== document.body) {
        const idOrCls = `${recipesRoot.id || ""} ${recipesRoot.className || ""}`.toLowerCase();
        const isTooHigh =
          recipesRoot.tagName === "MAIN" ||
          recipesRoot.contains(fitnessView) ||
          idOrCls.includes("v2027") ||
          idOrCls.includes("shell");

        if (
          !isTooHigh &&
          (idOrCls.includes("recipe") ||
            idOrCls.includes("recipes") ||
            idOrCls.includes("cookbook") ||
            idOrCls.includes("fuel"))
        ) {
          break;
        }
        recipesRoot = recipesRoot.parentElement;
      }

      if (recipesRoot && recipesRoot !== document.body && !recipesRoot.contains(fitnessView)) {
        if (!recipesRoot.classList.contains("hidden")) {
          recipesRoot.classList.add("hidden");
          hiddenForFitnessEmbed.add(recipesRoot);
        }
      }

      window.initFitnessView?.();
    } else {
      // Herstel alleen wat we zelf voor Fitness hadden verborgen
      hiddenForFitnessEmbed.forEach((el) => {
        if (el.isConnected) el.classList.remove("hidden");
      });
      hiddenForFitnessEmbed.clear();
    }
  };

  const activateTab = (v2027Tab) => {
    activeTab = v2027Tab;
    bottomNav.querySelectorAll("[data-emp-tab]").forEach((btn) => {
      const isMatch = btn.getAttribute("data-emp-tab") === v2027Tab;
      btn.setAttribute("aria-selected", String(isMatch));
      btn.classList.toggle("is-active", isMatch);
    });

    const legacyTab = V2027_TAB_TO_LEGACY[v2027Tab] || v2027Tab;
    switchTabFn?.(legacyTab);

    // Draai na switchTabFn (en eventueel één tick later als switchTabFn async/DOM-reset doet)
    syncFitnessEmbed(v2027Tab);
    requestAnimationFrame(() => syncFitnessEmbed(v2027Tab));
  };

  window.switchV2027Tab = activateTab;

  bottomNav.querySelectorAll("[data-emp-tab]").forEach((btn) => {
    btn.addEventListener("click", () => activateTab(btn.getAttribute("data-emp-tab")));
  });

  syncV2027ShellUI();
  activateTab("pulse");
  return cfg;
}
const hideAllLegacyMainViews = () => {
    const fitnessView = document.getElementById("empFitnessView");
    // Verberg alle directe/bekende hoofdcontainers buiten de topbar, bottomNav en fitnessView
    document.querySelectorAll("main > section, main > div, [data-page], [data-tab-content]").forEach((el) => {
      if (
        el.id === "empFitnessView" ||
        el.id === "empTopbar" ||
        el.id === "empBottomNav" ||
        el.id === "myProfileModal" ||
        el.contains(fitnessView)
      ) {
        return;
      }
      if (!el.closest("#empTopbar") && !el.closest("#empBottomNav")) {
        el.classList.add("hidden");
      }
    });
  };

  const activateTab = (v2027Tab) => {
    activeTab = v2027Tab;
    bottomNav.querySelectorAll("[data-emp-tab]").forEach((btn) => {
      const isMatch = btn.getAttribute("data-emp-tab") === v2027Tab;
      btn.setAttribute("aria-selected", String(isMatch));
      btn.classList.toggle("is-active", isMatch);
    });

    const fitnessView = document.getElementById("empFitnessView");

    if (v2027Tab === "fitness" && fitnessView) {
      hideAllLegacyMainViews();
      fitnessView.classList.remove("hidden");
      window.initFitnessView?.();
      window.scrollTo({ top: 0, behavior: "instant" });
      return;
    }

    fitnessView?.classList.add("hidden");

    const legacyTab = V2027_TAB_TO_LEGACY[v2027Tab] || v2027Tab;
    switchTabFn?.(legacyTab);
    window.scrollTo({ top: 0, behavior: "instant" });
  };

let currentLang = localStorage.getItem("empulse_lang") || "nl";
let currentUser = null;
let activeTab = "dashboard";
let selectedDate = new Date().toISOString().slice(0, 10);
let activeMealSlotIndex = 0;
let addFoodSourceMode = "products";
let selectedFoodForMeal = null;
let tempPrepIngredients = [];
let tempRoutineExercises = [];

// Seed productsMap once in memory; Cloud shared_products & userData.customProducts merge non-destructively on top!
let productsMap = new Map();
ALL_DEFAULT_PRODUCTS.forEach(p => productsMap.set(p.id, { ...p }));
let exercisesMap = new Map();
DEFAULT_EXERCISES_CATALOG.forEach(ex => exercisesMap.set(ex.id, { ...ex }));

const DEFAULT_DASHBOARD_WIDGETS = {
  dailyScore: true,
  streak: true,
  steps: true,
  dailyGoals: true,
  macros: true,
  quickActions: true,
  cycle: true,
  body: true,
  goals: true,
  fridge: true,
  sport: true,
  prs: true
};

const DEFAULT_WIDGET_ORDER = [
  "dailyScore",
  "streak",
  "steps",
  "dailyGoals",
  "macros",
  "quickActions",
  "cycle",
  "body",
  "goals",
  "fridge",
  "sport",
  "prs"
];

let tempWorkoutSets = [{ reps: 10, weight: 20 }];
let tempWidgetOrder = [...DEFAULT_WIDGET_ORDER];
let workoutExtraDetailsOpen = false;

let userData = {
  schemaVersion: 5,
  lang: currentLang,
  waterGoal: 2500,
  stepGoal: 10000,
  customExercises: [],
  exerciseCatalogOverrides: {},
  customProducts: {},
  workoutRoutines: [],
  mealSlots: ["Breakfast 1", "Morning snack", "Lunch", "Afternoon snack", "Dinner", "Evening snack", "Breakfast 2"],
  macroProfiles: [
    { id: "prof_standard", name: "Standaard / Standard", kcal: 2100, protein: 155, carbs: 210, fat: 65, fiber: 30 },
    { id: "prof_training", name: "Trainingsdag / Training Day", kcal: 2450, protein: 170, carbs: 275, fat: 70, fiber: 35 },
    { id: "prof_rest", name: "Rustdag / Rest Day", kcal: 1850, protein: 150, carbs: 155, fat: 65, fiber: 28 }
  ],
  weeklySchedule: { 0: "prof_rest", 1: "prof_training", 2: "prof_standard", 3: "prof_training", 4: "prof_standard", 5: "prof_training", 6: "prof_rest" },
  days: {},
  mealPreps: [],
  fridge: [],
  workouts: [],
  goals: [],
  photos: [],
  bodyMeasurements: [],
  bodySchedule: {
    weighFreq: "weekly",
    weighDay: 1,
    measureFreq: "monthly",
    measureDay: 1
  },
  cycleSettings: {
    avgCycleLength: 28,
    avgPeriodLength: 5
  },
  cycleLogs: [],
  dashboardWidgets: { ...DEFAULT_DASHBOARD_WIDGETS },
  dashboardWidgetOrder: [...DEFAULT_WIDGET_ORDER]
};
window.userData = userData;
window.getSafeUserData = () => userData;
window.getAppContext = () => ({
  date: selectedDate,
  lang: currentLang,
  userId: currentUser?.uid || null,
  userName: currentUser?.displayName || "",
  accountEmail: currentUser?.email || "",
  userData
});
window.getPulseDaySummary = (date = selectedDate) => computeDailyHealthScore(date) || {};
window.getDefaultVisibility = () => userData.profile?.defaultVisibility === "friends" ? "friends" : "private";
window.renderFactsPage = () => renderFactsModule({
  date: selectedDate,
  lang: currentLang,
  userId: currentUser?.uid || null,
  userData,
  showToast
});
window.renderFocusPage = () => renderFocusModule({
  date: selectedDate,
  lang: currentLang,
  userId: currentUser?.uid || null,
  userName: currentUser?.displayName || currentUser?.email || "",
  userData,
  showToast,
  syncUserGoals: async (goals, periodProgress = null) => {
    userData.goals = goals;
    if (periodProgress?.goalId) {
      const day = getDayRecord(periodProgress.date || selectedDate);
      day.dailyGoalsProgress[periodProgress.goalId] = {
        done: Number(periodProgress.value) >= Number(periodProgress.target),
        value: Number(periodProgress.value) || 0
      };
    }
    await saveUserData(false);
    renderDashboardTab();
  }
});

// 1. In je standaard userData-object:
const DEFAULT_CHALLENGES = [
  {
    id: "ch_stairclimber_default",
    title: "Stairclimber — Trappen-challenge",
    exerciseName: "Stairclimber", // Exacte naam uit exercises.js
    metricType: "steps",          // "steps" (trappen/treden) | "distance_km" (km) | "duration_min"
    targetMinutes: 15,            // Optioneel: vaste tijd (bijv. 15 min)
    targetIncline: null,          // Optioneel: helling in % of ° (bijv. voor incline walk)
    status: "active",             // "active" | "archived"
    createdAt: new Date().toISOString(),
    archivedAt: null
  }
];

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function ensureChallengesInitialized() {
  if (!Array.isArray(userData.challenges)) {
    userData.challenges = [];
  }
  if (userData.challenges.length === 0 && Array.isArray(DEFAULT_CHALLENGES)) {
    userData.challenges = JSON.parse(JSON.stringify(DEFAULT_CHALLENGES));
  }
}

// ==================== 5. INITIALIZATION & STRICT GOOGLE AUTH ====================
function detectInAppBrowser() {
  const ua = navigator.userAgent || navigator.vendor || window.opera || "";
  return /FBAN|FBAV|Instagram|WhatsApp|Line|Snapchat|Twitter|MicroMessenger/i.test(ua);
}

async function initApp() {
  localStorage.removeItem("empulse_demo_active");
  localStorage.removeItem("empulse_v3_demo");
  applyStaticTranslations();

  if (detectInAppBrowser()) {
    document.getElementById("inAppBrowserWarning")?.classList.remove("hidden");
  }

  try {
    await setPersistence(auth, browserLocalPersistence);
  } catch (err) {
    console.warn("Auth persistence warning:", err);
  }

  try {
    await getRedirectResult(auth);
  } catch (err) {
    console.error("Redirect sign-in error:", err);
    showAuthError(err);
  }

  onAuthStateChanged(auth, async (user) => {
    if (user) {
      currentUser = user;
      if (window.recipesMap instanceof Map) window.recipesMap.clear();
      window.mealprepBatches = [];
      window.mealprepStock = [];
      window.stockBatches = [];
      await loadCloudUserData(user);

      await Promise.all([
        loadSharedProductsFromCloud(),
        loadSharedExercisesFromCloud()
      ]).catch(err => {
        console.error("Shared catalog loading failed:", err);
      });

      try {
        await loadRecipesAndStockFromFirestore(user.uid);
      } catch (err) {
        console.error("Firestore recipes/mealprep load failed:", err);
        showToast(
          currentLang === "en"
            ? "Recipes and mealprep stock could not be loaded from the cloud."
            : "Recepten en mealprep-voorraad konden niet uit de cloud worden geladen.",
          "bg-rose-600"
        );
      }

      if (typeof sharedProducts !== "undefined" && Array.isArray(sharedProducts)) {
        window.sharedProducts = sharedProducts;
      }
      const ud = typeof getSafeUserData === "function" ? getSafeUserData() : null;
      if (ud && Array.isArray(ud.customProducts)) {
        window.personalProducts = ud.customProducts;
      }

      if (typeof window.setStockLocationFilter === "function") {
        window.setStockLocationFilter(window.activeStockLocation || "all");
      }
      if (typeof renderCustomMealSlotsSettings === "function") {
        renderCustomMealSlotsSettings();
      }
      if (typeof populateConsumeStockMealSelect === "function") {
        populateConsumeStockMealSelect();
      }

      // 2027-shell starten zodra de app geladen is
      await initV2027Shell({
        switchTabFn: (legacyTab) => {
          if (typeof switchTab === "function") switchTab(legacyTab);
        },
        renderAllFn: () => {
          if (typeof renderAllViews === "function") renderAllViews();
        },
        openSettingsFn: () => {
          if (typeof renderCustomMealSlotsSettings === "function") {
            renderCustomMealSlotsSettings();
          }
          document.getElementById("settingsModal")?.classList.remove("hidden");
        },
        openProfileFn: () => {
          document.getElementById("profileModal")?.classList.remove("hidden");
        }
      });
      enterMainApp();
    } else {
      currentUser = null;
      window.sharedProducts = [];
      window.personalProducts = [];
      if (window.recipesMap instanceof Map) window.recipesMap.clear();
      window.mealprepBatches = [];
      window.mealprepStock = [];
      window.stockBatches = [];
      document.getElementById("empTopbar")?.classList.add("hidden");
      document.getElementById("empBottomNav")?.classList.add("hidden");
      document.body.classList.remove("emp-v2027-shell-active");
      document.getElementById("splashScreen")?.classList.add("hidden");
      document.getElementById("authScreen")?.classList.remove("hidden");
    }
  });
}

window.loginWithGoogle = async function (mode = "popup") {
  const errBox = document.getElementById("authErrorBox");
  errBox?.classList.add("hidden");

  try {
    await setPersistence(auth, browserLocalPersistence);
    if (mode === "redirect") {
      await signInWithRedirect(auth, googleProvider);
      return;
    }
    await signInWithPopup(auth, googleProvider);
  } catch (err) {
    console.warn("Google Sign-In error:", err.code, err.message);
    const autoRedirectCodes = [
      "auth/popup-blocked",
      "auth/popup-closed-by-user",
      "auth/cancelled-popup-request",
      "auth/operation-not-supported-in-this-environment"
    ];
    if (autoRedirectCodes.includes(err.code)) {
      showToast(I18N[currentLang].popupBlockedRedirect, "bg-teal-600");
      try {
        await signInWithRedirect(auth, googleProvider);
        return;
      } catch (redirErr) {
        showAuthError(redirErr);
        return;
      }
    }
    showAuthError(err);
  }
};
function showAuthError(err) {
  const errBox = document.getElementById("authErrorBox");
  if (!errBox) return;
  errBox.classList.remove("hidden");
  const code = err?.code || "unknown";
  const msg = err?.message || String(err);
  errBox.innerHTML = `
    <div class="font-extrabold">⚠️ Google Login (${code})</div>
    <div>${msg}</div>
    <div class="text-[11px] opacity-90 pt-1">${I18N[currentLang].authErrorDomain}</div>
  `;
}

window.copyAppUrl = function () {
  const url = window.location.href;
  const tmp = document.createElement("textarea");
  tmp.value = url;
  document.body.appendChild(tmp);
  tmp.select();
  document.execCommand("copy");
  document.body.removeChild(tmp);
  showToast(I18N[currentLang].urlCopied, "bg-emerald-600");
};

window.toggleUserMenu = function () {
  document.getElementById("userMenuDropdown")?.classList.toggle("hidden");
};

window.logoutUser = async function () {
  document.getElementById("userMenuDropdown")?.classList.add("hidden");
  if (currentUser) {
    await signOut(auth);
  }
  currentUser = null;
  document.getElementById("authScreen")?.classList.remove("hidden");
};

function enterMainApp() {
  document.getElementById("splashScreen")?.classList.add("hidden");
  document.getElementById("authScreen")?.classList.add("hidden");

  const displayName = currentUser.displayName || currentUser.email || "Google User";
  const email = currentUser.email || "";

  const cloudStatusText = document.getElementById("cloudStatusText");
  if (cloudStatusText) cloudStatusText.textContent = I18N[currentLang].cloudMode;
  const userSubtitle = document.getElementById("userSubtitle");
  if (userSubtitle) userSubtitle.textContent = displayName;
  const menuUserName = document.getElementById("menuUserName");
  if (menuUserName) menuUserName.textContent = displayName;
  const menuUserEmail = document.getElementById("menuUserEmail");
  if (menuUserEmail) menuUserEmail.textContent = email;

  const avatarImg = document.getElementById("userAvatarImg");
  const avatarFallback = document.getElementById("userAvatarFallback");
  if (avatarImg && avatarFallback) {
    if (currentUser.photoURL) {
      avatarImg.src = currentUser.photoURL;
      avatarImg.classList.remove("hidden");
      avatarFallback.classList.add("hidden");
    } else {
      avatarImg.classList.add("hidden");
      avatarFallback.classList.remove("hidden");
      avatarFallback.textContent = (displayName[0] || "U").toUpperCase();
    }
  }

  const datePicker = document.getElementById("datePicker");
  if (datePicker) datePicker.value = selectedDate;
  if (!document.body.classList.contains("emp-v2027-shell-active")) {
    switchTab("dashboard");
  }
}

// ==================== 6. NON-DESTRUCTIVE FIRESTORE CLOUD SYNC ====================
function applyMigratedUserData(raw) {
  userData = migrateUserData(raw);
  window.userData = userData;
  return userData;
}

function safeJsonParse(raw) {
  if (!raw || typeof raw !== "string") return null;
  try {
    return JSON.parse(raw);
  } catch (err) {
    console.warn("Corrupte lokale cache genegeerd:", err);
    return null;
  }
}

function safeSetStorage(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (err) {
    console.warn(`Kon localStorage niet schrijven voor ${key}:`, err);
  }
}

async function loadCloudUserData(user) {
  if (!user || !user.uid) return;

  // Custom claims ophalen uit Firebase Auth token (bron van waarheid voor rollen)
  try {
    const tokenResult = await user.getIdTokenResult();
    const claimRole = typeof normalizeUserRole === "function"
      ? normalizeUserRole(tokenResult?.claims?.role)
      : "basic";
    window.currentUserClaims = { ...(tokenResult?.claims || {}), role: claimRole };
  } catch (e) {
    console.warn("Could not read Auth token claims, defaulting to basic:", e);
    window.currentUserClaims = { role: "basic" };
  }

  const cacheKey = `${USER_DATA_CACHE_PREFIX}${user.uid}`;
  const legacyCacheKeys = [
    `empulse_v4_${user.uid}`,
    `empulse_v3_${user.uid}`,
    "empulse_data"
  ];

  let loadedFromCloud = false;

  try {
    const userRef = doc(db, "users", user.uid);
    const snap = await getDoc(userRef);

    if (snap.exists()) {
      applyMigratedUserData(snap.data());
      // Zorg dat profile.role altijd gesynchroniseerd is met de geldige claim
      if (!userData.profile || typeof userData.profile !== "object") userData.profile = {};
      userData.profile.role = window.currentUserClaims.role;
      loadedFromCloud = true;
      safeSetStorage(cacheKey, JSON.stringify(withoutLocalFoodStockData(userData)));
    } else {
      const legacyRaw = legacyCacheKeys
        .map(k => localStorage.getItem(k))
        .find(Boolean);
      const parsedLegacy = safeJsonParse(legacyRaw);

      if (parsedLegacy) {
        applyMigratedUserData(withoutLocalFoodStockData(parsedLegacy));
      } else {
        applyMigratedUserData(userData);
      }

      // Nieuwe gebruikers starten altijd op "basic" (nooit uit legacy cache overnemen)
      if (!userData.profile || typeof userData.profile !== "object") userData.profile = {};
      userData.profile.role = "basic";

      if (currentLang === "nl" || currentLang === "en") {
        userData.lang = currentLang;
      }
      await saveUserData(true);
      safeSetStorage(cacheKey, JSON.stringify(withoutLocalFoodStockData(userData)));
    }
  } catch (e) {
    console.error("Firestore read error, falling back to offline cache:", e);
    // Older cache versions may be stale; only use the current cache when cloud is unavailable.
    const cachedRaw = localStorage.getItem(cacheKey);
    const parsedCache = safeJsonParse(cachedRaw);

    if (parsedCache) {
      applyMigratedUserData(withoutLocalFoodStockData(parsedCache));
    } else {
      applyMigratedUserData(userData);
    }

    // Offline fallback mag rol nooit verhogen boven de token-claim
    if (!userData.profile || typeof userData.profile !== "object") userData.profile = {};
    userData.profile.role = window.currentUserClaims.role;
  }

  // Taal synchroniseren na cloud- of cache-load
  if (userData.lang === "nl" || userData.lang === "en") {
    currentLang = userData.lang;
    safeSetStorage("empulse_lang", currentLang);
    if (typeof applyStaticTranslations === "function") {
      applyStaticTranslations();
    }
  }

  // Custom producten in productsMap laden (eerst opruimen/verversen indien nodig)
  if (userData.customProducts && typeof userData.customProducts === "object" && typeof productsMap !== "undefined") {
    Object.values(userData.customProducts).forEach(p => {
      if (p && p.id) {
        const category = typeof normalizeCategory === "function" ? normalizeCategory(p.category) : p.category;
        productsMap.set(p.id, { ...p, category });
      }
    });
  }

  // Optioneel: na een verse cloud-load direct migratie terugschrijven als oude versie was
  if (loadedFromCloud && !userData._migratedV5Saved) {
    // Laat dit uit als je onnodige writes wilt vermijden
  }
}

function renderProfileRoleBadge() {
  const badge = document.getElementById("profileRoleBadge");
  const hint = document.getElementById("profileRoleHint");
  const profileBtn = document.getElementById("empProfileBtn");
  if (!badge) return;

  const role = typeof getCurrentUserRole === "function"
    ? getCurrentUserRole()
    : "basic";

  const meta = {
    basic: {
      label: "Basic",
      bg: "#f1f5f9",
      color: "#475569",
      border: "#e2e8f0",
      hint: "Standaard toegang tot de kernmodules."
    },
    licensed: {
      label: "Licensed",
      bg: "#f0fdfa",
      color: "#0f766e",
      border: "#99f6e4",
      hint: "Actieve licentie inclusief add-ons."
    },
    testers: {
      label: "Tester",
      bg: "#fef3c7",
      color: "#92400e",
      border: "#fde68a",
      hint: "Vroege toegang tot bètafuncties en testlimieten zonder automatische facturatie."
    },
    admin: {
      label: "Admin",
      bg: "#fee2e2",
      color: "#991b1b",
      border: "#fecaca",
      hint: "Volledig beheer van producten, flags en gebruikersrollen."
    }
  };

  const info = meta[role] || meta.basic;
  badge.textContent = info.label;
  badge.style.background = info.bg;
  badge.style.color = info.color;
  badge.style.borderColor = info.border;
  if (hint) hint.textContent = info.hint;

  if (profileBtn) {
    profileBtn.dataset.role = role;
    profileBtn.title = `MyProfile (${info.label})`;
  }
}

function openMyProfileModal() {
  const modal = document.getElementById("myProfileModal");
  if (!modal) return;

  const user = (typeof auth !== "undefined" && auth.currentUser) ? auth.currentUser : null;
  const ud = typeof getSafeUserData === "function" ? getSafeUserData() : {};

  const displayName = ud?.profile?.displayName || ud?.profile?.name || user?.displayName || "Gebruiker";
  const email = user?.email || ud?.profile?.email || "-";
  const initials = document.getElementById("empProfileInitials")?.textContent?.trim()
    || displayName.slice(0, 2).toUpperCase();

  const nameEl = document.getElementById("profileModalName");
  const emailEl = document.getElementById("profileModalEmail");
  const initialsEl = document.getElementById("profileModalInitialsText");

  if (nameEl) nameEl.textContent = displayName;
  if (emailEl) emailEl.textContent = email;
  if (initialsEl) initialsEl.textContent = initials;
  const avatar = document.getElementById("profileModalAvatar");
  if (avatar) {
    if (user?.photoURL && /^https:\/\//i.test(user.photoURL)) {
      avatar.src = user.photoURL;
      avatar.classList.remove("hidden");
    } else {
      avatar.removeAttribute("src");
      avatar.classList.add("hidden");
    }
  }
  window.renderPersonalSettings?.();

  renderProfileRoleBadge();

  modal.classList.remove("hidden");
  modal.style.display = "flex";
}

function closeMyProfileModal() {
  const modal = document.getElementById("myProfileModal");
  if (!modal) return;
  modal.classList.add("hidden");
  modal.style.display = "none";
}

window.openMyProfileModal = openMyProfileModal;
window.closeMyProfileModal = closeMyProfileModal;

function initMyProfileModal() {
  const openBtn = document.getElementById("empProfileBtn");
  const closeBtn = document.getElementById("closeMyProfileModalBtn");
  const modal = document.getElementById("myProfileModal");

  openBtn?.addEventListener("click", openMyProfileModal);
  closeBtn?.addEventListener("click", closeMyProfileModal);
  modal?.addEventListener("click", (e) => {
    if (e.target === modal) closeMyProfileModal();
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initMyProfileModal, { once: true });
} else {
  initMyProfileModal();
}


// Beveiliging: de gedeelde lijsten kunnen door elke gebruiker aangevuld worden.
// Daarom worden id's gecontroleerd en tekens die HTML of JavaScript kunnen breken weggehaald.
const SAFE_SHARED_ID = /^[A-Za-z0-9_-]{1,100}$/;

function cleanSharedText(value, maxLen = 150) {
  return String(value ?? "").replace(/[<>"`\\]/g, "").trim().slice(0, maxLen);
}

function cleanSharedProduct(p) {
  if (!p || typeof p !== "object" || !SAFE_SHARED_ID.test(String(p.id || ""))) return null;
  const clean = {};
  Object.entries(p).forEach(([key, val]) => {
    if (typeof val === "string") clean[key] = cleanSharedText(val);
    else if (typeof val === "number" || typeof val === "boolean") clean[key] = val;
  });
  if (!clean.name) return null;
  clean.category = normalizeCategory(clean.category);
  return clean;
}

function cleanSharedExercise(data, docId) {
  const name = cleanSharedText(data?.name || docId || "", 100);
  if (!name) return null;
  return {
    id: cleanSharedText(docId, 100),
    name,
    category: cleanSharedText(data?.category || "Core / Functional", 60) || "Core / Functional",
    type: cleanSharedText(data?.type || "Compound", 30) || "Compound",
    kcalRate: Number(data?.kcalRate || 280) || 280,
    regMethod: cleanSharedText(data?.regMethod || "", 40),
    prMetrics: Array.isArray(data?.prMetrics)
      ? data.prMetrics.filter(m => typeof m === "string").map(m => cleanSharedText(m, 40))
      : [],
    isDefault: false
  };
}

async function loadSharedProductsFromCloud() {
  const uid =
    (typeof currentUser !== "undefined" && currentUser?.uid)
      ? currentUser.uid
      : (typeof userData?.uid === "string" ? userData.uid : "");

  try {
    const snap = await getDocs(collection(db, "shared_products"));
    snap.forEach((docSnap) => {
      const rawDoc = { id: docSnap.id, ...docSnap.data() };
      const cleaned = typeof cleanSharedProduct === "function"
        ? cleanSharedProduct(rawDoc)
        : rawDoc;
      if (!cleaned) return;

      const p = normalizeProductRecord(
        {
          ...cleaned,
          id: cleaned.id || docSnap.id,
          category: typeof normalizeCategory === "function"
            ? normalizeCategory(cleaned.category)
            : cleaned.category,
          scope: "general",
        },
        uid
      );
      if (p?.id) productsMap.set(String(p.id), p);
    });
  } catch (e) {
    console.warn("Shared products fetch warning:", e);
  }

  if (userData?.customProducts && typeof userData.customProducts === "object") {
    Object.entries(userData.customProducts).forEach(([key, raw]) => {
      if (!raw || typeof raw !== "object") return;
      const p = normalizeProductRecord(
        {
          ...raw,
          id: raw.id || key,
          category: typeof normalizeCategory === "function"
            ? normalizeCategory(raw.category)
            : raw.category,
          scope: "private",
          ownerId: raw.ownerId || uid,
        },
        uid
      );
      if (p?.id) productsMap.set(String(p.id), p);
    });
  }

  // Exposeer voor de Voorraad-modal (en andere tabs)
  const allProducts = Array.from(productsMap.values());
  window.productsMap = productsMap;
window.sharedProducts = allProducts.filter(
  (p) => p?.scope !== "personal" && p?.isPersonal !== true
);  window.personalProducts = allProducts.filter((p) => p?.scope === "private");

  if (typeof window.populateProductStockDropdown === "function") {
    window.populateProductStockDropdown();
  }
}

async function loadSharedExercisesFromCloud() {
  exercisesMap.clear();
  try {
    const snap = await getDocs(collection(db, "shared_exercises"));
    snap.forEach((docSnap) => {
      const ex = cleanSharedExercise(docSnap.data(), docSnap.id);
      if (ex) exercisesMap.set(ex.name.toLowerCase(), ex);
    });
  } catch (e) {
    console.warn("Shared exercises fetch warning:", e);
  }

  if (exercisesMap.size === 0) {
    try {
      const altSnap = await getDocs(collection(db, "exercises"));
      altSnap.forEach((docSnap) => {
        const ex = cleanSharedExercise(docSnap.data(), docSnap.id);
        if (ex) exercisesMap.set(ex.name.toLowerCase(), ex);
      });
    } catch (e) {
      console.warn("Alternative exercises collection fetch warning:", e);
    }
  }
}

async function saveExerciseToSharedCloud(exObj, origName = "") {
  if (!exObj || !exObj.name) return;
  if (origName && origName.toLowerCase() !== exObj.name.toLowerCase()) {
    exercisesMap.delete(origName.toLowerCase());
  }
  exercisesMap.set(exObj.name.toLowerCase(), {
    name: exObj.name,
    category: exObj.category || "Core / Functional",
    type: exObj.type || "Compound",
    kcalRate: Number(exObj.kcalRate || 280),
    regMethod: exObj.regMethod || "",
    prMetrics: Array.isArray(exObj.prMetrics) ? exObj.prMetrics : [],
    isDefault: false
  });

  if (currentUser) {
    try {
      const docId = exObj.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || `ex_${Date.now()}`;
      await setDoc(doc(db, "shared_exercises", docId), {
        id: docId,
        name: exObj.name,
        category: exObj.category || "Core / Functional",
        type: exObj.type || "Compound",
        kcalRate: Number(exObj.kcalRate || 280),
        regMethod: exObj.regMethod || "",
        prMetrics: Array.isArray(exObj.prMetrics) ? exObj.prMetrics : [],
        updatedAt: new Date().toISOString()
      }, { merge: true });
    } catch (e) {
      console.warn("Shared exercises collection write warning (saved safely in user profile):", e);
    }
  }
}

function cloneData(value, fallback) {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return fallback;
  }
}
window.USER_ROLES = USER_ROLES;
window.normalizeUserRole = normalizeUserRole;

function migrateUserData(raw) {
  const base = getSafeUserData() || {};
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const prevVersion = Number(source.schemaVersion) || 0;

  const merged = { ...base, ...source, schemaVersion: 5 };

  const baseProfile = (base.profile && typeof base.profile === "object" && !Array.isArray(base.profile))
    ? base.profile
    : {};
  const sourceProfile = (source.profile && typeof source.profile === "object" && !Array.isArray(source.profile))
    ? source.profile
    : {};
  merged.profile = { ...baseProfile, ...sourceProfile };

  // Standaard op "basic"; een onbekende waarde wordt nooit "admin"
  merged.profile.role = normalizeUserRole(merged.profile.role || merged.role);
  if ("role" in merged) {
    delete merged.role;
  }

  // Maaltijdslots
  if (!Array.isArray(merged.mealSlots) || merged.mealSlots.length === 0) {
    merged.mealSlots = [
      "Breakfast 1",
      "Morning snack",
      "Lunch",
      "Afternoon snack",
      "Dinner",
      "Evening snack",
      "Breakfast 2"
    ];
  }

  // Macroprofielen
  if (!Array.isArray(merged.macroProfiles) || merged.macroProfiles.length === 0) {
    const fallbackProfiles = Array.isArray(base.macroProfiles) && base.macroProfiles.length > 0
      ? base.macroProfiles
      : (typeof DEFAULT_MACRO_PROFILES !== "undefined" && Array.isArray(DEFAULT_MACRO_PROFILES)
          ? DEFAULT_MACRO_PROFILES
          : []);
    merged.macroProfiles = cloneData(fallbackProfiles, []);
  } else {
    merged.macroProfiles = cloneData(merged.macroProfiles, []);
  }

  // Dagboek, favorieten & recepten
  if (!merged.days || typeof merged.days !== "object" || Array.isArray(merged.days)) {
    merged.days = {};
  }
  if (!Array.isArray(merged.mealPreps)) merged.mealPreps = [];
  if (!Array.isArray(merged.favoriteMeals)) merged.favoriteMeals = [];
  if (!Array.isArray(merged.favoriteProductIds)) merged.favoriteProductIds = [];
  if (!Array.isArray(merged.favoriteRecipeIds)) merged.favoriteRecipeIds = [];
  if (!Array.isArray(merged.recipes)) merged.recipes = [];

  // Voorraad / fridge + batches
  if (!Array.isArray(merged.fridge)) merged.fridge = [];
  merged.fridge = merged.fridge
    .filter(item => item && typeof item === "object")
    .map(item => ({
      kind: item.kind || "product",
      ...item
    }));

  if (!Array.isArray(merged.stockBatches)) merged.stockBatches = [];

  // Schema < 5 upgrade-haak (vul hier enkel aan als je oude structuur echt moet omzetten)
  if (prevVersion < 5) {
    // Voorbeeld: zorg dat elk dag-object een meals/slots structuur behoudt indien nodig
    // merged.migratedFromV = prevVersion;
  }

  // Workouts & doelen
  if (!Array.isArray(merged.workouts)) merged.workouts = [];
  if (!Array.isArray(merged.workoutRoutines)) merged.workoutRoutines = [];
  if (!Array.isArray(merged.goals)) merged.goals = [];

  // Challenges: alleen seeden als ze nog nooit als array bestonden
  if (!Array.isArray(merged.challenges)) {
    merged.challenges = (typeof DEFAULT_CHALLENGES !== "undefined" && Array.isArray(DEFAULT_CHALLENGES))
      ? cloneData(DEFAULT_CHALLENGES, [])
      : [];
  }

  // Gewoontes
  if (merged.habits !== undefined && !Array.isArray(merged.habits)) {
    merged.habits = [];
  }
  if (merged.habitLogs !== undefined && (!merged.habitLogs || typeof merged.habitLogs !== "object" || Array.isArray(merged.habitLogs))) {
    merged.habitLogs = {};
  }

  // Lichaam, cyclus & foto's
  if (!Array.isArray(merged.photos)) merged.photos = [];
  if (!Array.isArray(merged.bodyMeasurements)) merged.bodyMeasurements = [];
  if (!merged.bodySchedule || typeof merged.bodySchedule !== "object" || Array.isArray(merged.bodySchedule)) {
    merged.bodySchedule = { weighFreq: "weekly", weighDay: 1, measureFreq: "monthly", measureDay: 1 };
  }
  if (!merged.cycleSettings || typeof merged.cycleSettings !== "object" || Array.isArray(merged.cycleSettings)) {
    merged.cycleSettings = { avgCycleLength: 28, avgPeriodLength: 5 };
  }
  if (!Array.isArray(merged.cycleLogs)) merged.cycleLogs = [];

  // Dashboard widgets & volgorde
  const defaultWidgets = (typeof DEFAULT_DASHBOARD_WIDGETS !== "undefined" && DEFAULT_DASHBOARD_WIDGETS)
    ? DEFAULT_DASHBOARD_WIDGETS
    : {};
  const defaultOrder = (typeof DEFAULT_WIDGET_ORDER !== "undefined" && Array.isArray(DEFAULT_WIDGET_ORDER))
    ? DEFAULT_WIDGET_ORDER
    : [];

  merged.dashboardWidgets = {
    ...defaultWidgets,
    ...(merged.dashboardWidgets && typeof merged.dashboardWidgets === "object" && !Array.isArray(merged.dashboardWidgets)
      ? merged.dashboardWidgets
      : {})
  };

  const savedOrder = Array.isArray(merged.dashboardWidgetOrder) ? merged.dashboardWidgetOrder : [];
  const completeOrder = [...savedOrder.filter(k => defaultOrder.includes(k))];
  defaultOrder.forEach(k => {
    if (!completeOrder.includes(k)) completeOrder.push(k);
  });
  merged.dashboardWidgetOrder = completeOrder;

  // Stappen & overrides
  if (!merged.stepGoal || Number(merged.stepGoal) <= 0) merged.stepGoal = 10000;
  if (!Array.isArray(merged.customExercises)) merged.customExercises = [];
  if (!merged.exerciseCatalogOverrides || typeof merged.exerciseCatalogOverrides !== "object" || Array.isArray(merged.exerciseCatalogOverrides)) {
    merged.exerciseCatalogOverrides = {};
  }
  if (!merged.customProducts || typeof merged.customProducts !== "object" || Array.isArray(merged.customProducts)) {
    merged.customProducts = {};
  }

  return merged;
}

async function saveUserData(showSavedToast = false) {
  if (!currentUser) return false;
  userData.schemaVersion = 5;
  userData.lang = currentLang;
  localStorage.setItem(
    `${USER_DATA_CACHE_PREFIX}${currentUser.uid}`,
    JSON.stringify(withoutLocalFoodStockData(userData))
  );
  try {
    await setDoc(doc(db, "users", currentUser.uid), userData, { merge: true });
    if (showSavedToast) showToast(I18N[currentLang].toastSaved, "bg-emerald-600");
    return true;
  } catch (e) {
    console.error("Cloud save error:", e);
    showToast("Cloud sync warning: " + e.message, "bg-rose-600");
    return false;
  }
}

function withoutLocalFoodStockData(data) {
  const snapshot = data && typeof data === "object" ? { ...data } : {};
  ["recipes", "mealPreps", "fridge", "stockBatches"].forEach(key => delete snapshot[key]);
  return snapshot;
}

window.savePulseTiles = async function (tiles, readinessInputs) {
  const keys = ["fitness", "fuel", "facts", "focus", "friends"];
  userData.pulseTiles = Object.fromEntries(keys.map((key) => [key, tiles?.[key] === true]));
  const allowedReadinessInputs = ["nutrition", "hydration", "activity"];
  if (Array.isArray(readinessInputs)) {
    userData.pulseReadinessInputs = [...new Set(readinessInputs.filter((key) => allowedReadinessInputs.includes(key)))];
  }
  if (!await saveUserData(false)) throw new Error("Pulse settings could not be saved.");
  window.renderPulsePage?.();
};

window.savePersonalProfile = async function (payload = {}) {
  const displayName = String(payload.displayName || "").trim().slice(0, 80);
  if (!displayName) throw new Error(currentLang === "en" ? "Enter a display name." : "Vul een weergavenaam in.");
  const visibility = payload.defaultVisibility === "friends" ? "friends" : "private";
  userData.profile = {
    ...(userData.profile || {}),
    displayName,
    discoverable: payload.discoverable === true,
    allowFriendRequests: payload.allowFriendRequests !== false,
    defaultVisibility: visibility
  };
  userData.weightUnit = payload.weightUnit === "lb" ? "lb" : "kg";
  userData.defaultChartPeriod = ["month", "quarter", "year"].includes(payload.defaultChartPeriod)
    ? payload.defaultChartPeriod
    : "month";
  if (payload.pulseTiles && typeof payload.pulseTiles === "object") {
    const keys = ["fitness", "fuel", "facts", "focus", "friends"];
    userData.pulseTiles = Object.fromEntries(keys.map((key) => [key, payload.pulseTiles[key] === true]));
  }
  if (payload.lang === "nl" || payload.lang === "en") {
    currentLang = payload.lang;
    localStorage.setItem("empulse_lang", currentLang);
  }
  if (!await saveUserData(false)) throw new Error(currentLang === "en" ? "Profile settings could not be saved." : "Profielinstellingen konden niet worden opgeslagen.");
  applyStaticTranslations();
  renderAllViews();
  window.dispatchEvent(new CustomEvent("empulse:personal-default-visibility", { detail: { visibility } }));
  if (typeof window.syncFriendsPublicProfile === "function") {
    try {
      await window.syncFriendsPublicProfile();
    } catch (error) {
      console.error("[profile] Public profile index sync failed:", error);
      throw new Error(currentLang === "en"
        ? "Settings were saved, but your Friends profile could not be refreshed."
        : "Instellingen opgeslagen, maar je Friends-profiel kon niet worden bijgewerkt.");
    }
  }
  return true;
};

window.openPersonalSettings = function () {
  openMyProfileModal();
  requestAnimationFrame(() => document.getElementById("personalSettingsBody")?.scrollIntoView({ behavior: "smooth", block: "start" }));
};

async function saveProductToSharedCloud(productObj) {
  productsMap.set(productObj.id, productObj);
  if (!userData.customProducts) userData.customProducts = {};
  userData.customProducts[productObj.id] = productObj;
  await saveUserData(false);
  if (currentUser) {
    try {
      await setDoc(doc(db, "shared_products", productObj.id), productObj, { merge: true });
    } catch (e) {
      console.warn("Shared products collection write warning (saved safely in user profile):", e);
    }
  }
}

// ==================== 7. LANGUAGE SWITCHING ====================
window.setLanguage = async function (lang) {
  currentLang = lang;
  localStorage.setItem("empulse_lang", lang);
  applyStaticTranslations();
  if (currentUser) {
    renderAllViews();
    await saveUserData(false);
  }
};

function applyStaticTranslations() {
  const t = I18N[currentLang];

  ["authLangNl", "topLangNl"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.className = currentLang === "nl"
      ? "px-2.5 py-1 rounded-lg text-xs font-extrabold bg-teal-600 text-white shadow-xs"
      : "px-2.5 py-1 rounded-lg text-xs font-bold text-slate-500 hover:text-slate-800";
  });
  ["authLangEn", "topLangEn"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.className = currentLang === "en"
      ? "px-2.5 py-1 rounded-lg text-xs font-extrabold bg-teal-600 text-white shadow-xs"
      : "px-2.5 py-1 rounded-lg text-xs font-bold text-slate-500 hover:text-slate-800";
  });

  const mapText = {
    authSubtitle: t.authSubtitle,
    googleBtnText: t.googleBtn,
    altRedirectBtn: t.altRedirectBtn,
    persistentLoginHint: t.persistentHint,
    inAppTitle: t.inAppTitle,
    inAppDesc: t.inAppDesc,
    btnCopyUrl: t.copyUrlBtn,
    logoutBtn: t.logout,
    navLblDashboard: t.navDashboard,
    navLblDiary: t.navDiary,
    navLblProducts: t.navProducts,
    navLblFridge: t.navFridge,
    navLblSport: t.navSport,
    navLblBody: t.navBody,
    navLblProgress: t.navProgress,
    lblDashboardWelcome: t.dashboardWelcome,
    lblDashboardSub: t.dashboardSub,
    btnCustomizeDash: t.customizeDash,
    btnReminderGoBody: t.reminderGoBody,
    lblActiveProfile: t.activeProfile,
    btnManageProfiles: t.manageProfiles,
    lblDailyMacros: t.dailyMacros,
    lblMacroProtein: t.protein,
    lblMacroCarbs: t.carbs,
    lblMacroFat: t.fat,
    lblMacroFiber: t.fiber,
    btnAiScanner: t.aiScanner,
    btnScanProductTab: t.scanShortBtn,
    lblProductsTitle: t.productsTitle,
    btnNewProduct: t.newProduct,
    addFoodModalTitle: t.addFoodModalTitle,
    btnSourceProducts: t.sourceProductsTab,
    btnSourceMealPreps: t.sourceMealPrepsTab,
    lblDeductFridge: t.deductFridge,
    lblDeductFromLocation: t.deductFromLocationLabel,
    lblConsumptionStatus: t.consumptionStatusLabel,
    optStatusConsumed: t.statusConsumedOpt,
    optStatusPlanned: t.statusPlannedOpt,
    btnConfirmAddMeal: t.confirmAddMeal,
    lblMealPrepsTitle: t.mealPrepsTitle,
    lblMealPrepsSub: t.mealPrepsSub,
    btnNewMealPrep: t.newMealPrepBtn,
    btnNewRecipe: t.newMealPrepBtn,
    lblPrepMealName: t.prepMealNameLabel,
    lblRecipeVisibility: t.recipeVisibilityLabel,
    optRecipePrivate: t.recipePrivate,
    optRecipeFriends: t.recipeFriends,
    lblMealPrepProductionDate: t.prepProductionDate,
    lblMealPrepAllocations: t.prepAllocations,
    lblAddIngredientToPrep: t.addIngredientToPrepLabel,
    lblPrepIngredientsHeading: t.prepIngredientsHeading,
    lblPrepTotalMacrosTitle: t.prepTotalMacrosTitle,
    btnCancelPrepBuilder: t.cancel,
    btnSavePrepBuilder: t.save,
    lblProdName: t.prodNameLabel,
    lblProdCategory: t.prodCatLabel,
    lblNewCategoryName: t.newCatNameLabel,
    lblPer100gHint: t.per100gHint,
    lblEditProt: `${t.protein} (g)`,
    lblEditCarbs: `${t.carbs} (g)`,
    lblEditFat: `${t.fat} (g)`,
    lblEditFiber: `${t.fiber} (g)`,
    lblEditSalt: `${t.salt} (g)`,
    btnCancelProdEdit: t.cancel,
    btnSaveProdEdit: t.save,
    lblSettingsHeading: t.settingsHeading,
    lblDashWidgetsHeading: t.dashWidgetsHeading,
    lblDashWidgetsHint: t.dashWidgetsHintUpdated || t.dashWidgetsHint,
    lblBodyScheduleHeading: t.bodyScheduleHeading,
    lblWeighFreq: t.weighFreqLabel,
    lblMeasureFreq: t.measureFreqLabel,
    optFreqDaily: t.freqDaily,
    optFreqWeekly: t.freqWeekly,
    optFreqMonthly: t.freqMonthly,
    optMeasFreqDaily: t.freqDaily,
    optMeasFreqWeekly: t.freqWeekly,
    optMeasFreqMonthly: t.freqMonthly,
    lblCycleSettingsHeading: t.cycleSettingsHeading,
    lblAvgCycleLen: t.avgCycleLen,
    lblAvgPeriodLen: t.avgPeriodLen,
    lblWaterGoalSetting: t.waterGoalSetting,
    lblWaterTrackerSetting: t.waterTrackerSetting,
    lblStepGoalSetting: t.stepGoalSetting,
    lblSelectMealSlotModal: t.selectMealSlotLabel,
    btnToggleNewExercise: t.toggleNewExerciseBtn,
    lblAutoKcalTitle: t.autoKcalTitle || "Automatische schatting / Auto Estimate",
    lblAutoKcalHint: t.autoKcalHint || "Indicatieve kcal op basis van oefening, duur of sets",
    lblExtraDetailsToggle: t.extraDetailsToggle || "Extra details / intervals",
    lblEditExerciseRegMethod: t.exerciseRegMethodLabel || "Registratie / Logging",
    lblEditExerciseKcalRate: t.exerciseKcalRateLabel || "Kcal / uur (indicatief)",
    lblPrConfigHeading: t.prConfigHeading || "PR-metingen / PR Metrics",
    lblPrConfigHint: t.prConfigHint || "Selecteer welke metrics als PR gelden",
    lblPrepPortionsCount: t.prepPortionsLabel,
    btnAddMealPrepAllocation: t.addAllocationLocation,
    lblExerciseDbTitle: t.exerciseDatabaseTitle,
    lblExerciseDbSub: t.exerciseDatabaseSub,
    btnAddDbExercise: t.toggleNewExerciseBtn,
    lblEditExerciseName: t.exerciseNameLabel,
    lblEditExerciseCategory: t.exerciseCategoryLabel,
    lblEditExerciseType: t.exerciseTypeLabel,
    btnCancelExerciseEdit: t.cancel,
    btnSaveExerciseEdit: t.save,
    lblCardioDuration: t.cardioDurationLabel,
    lblCardioMinutesUnit: t.cardioMinutesUnit,
    quickLogRoutineModalTitle: t.quickLogRoutineModalTitle,
    quickLogRoutineSub: t.quickLogRoutineSub,
    btnCreateNewRoutineFromDash: t.createNewRoutineDashBtn,
    optGoalTypeCounter: t.goalTypeCounter,
    lblGoalCounterTarget: t.goalCounterTargetLabel,
    lblGoalCounterUnit: t.goalCounterUnitLabel,
    lblApiKeySetting: t.apiKeySetting,
    lblApiKeyHint: t.apiKeyHint,
    lblCustomSlotsHeading: t.customSlotsHeading,
    lblDragHint: t.dragHint,
    btnAddSlotRow: t.addSlotRow,
    lblBackupHeading: t.backupHeading,
    btnExportBackup: t.exportBackup,
    btnImportBackup: t.importBackup,
    btnSettingsCancel: t.cancel,
    btnSettingsSave: t.save,
    lblFridgeOnlyTitle: t.fridgeOnlyTitle,
    lblFridgeOnlySub: t.fridgeOnlySub,
    btnAddFridgeItem: t.addStockItemBtn,
    lblFreezerOnlyTitle: t.freezerOnlyTitle,
    lblFreezerOnlySub: t.freezerOnlySub,
    btnAddFreezerItem: t.addStockItemBtn,
    lblPantryOnlyTitle: t.pantryOnlyTitle,
    lblPantryOnlySub: t.pantryOnlySub,
    btnAddPantryItem: t.addStockItemBtn,
    addFridgeTitle: t.addFridgeTitle,
    lblFridgeGrams: t.fridgeGrams,
    lblFridgeLocation: t.fridgeLocation,
    optLocFridge: t.locFridge,
    optLocFreezer: t.locFreezer,
    optLocPantry: t.locPantry,
    btnSaveFridge: t.save,
    lblWorkoutRoutinesTitle: t.workoutRoutinesTitle,
    lblWorkoutRoutinesSub: t.workoutRoutinesSub,
    btnNewRoutine: t.newRoutineBtn,
    lblRoutineName: t.routineNameLabel,
    lblAddExToRoutine: t.addExToRoutineLabel,
    btnAddExToRoutine: t.addExToRoutineBtn,
    btnCancelRoutine: t.cancel,
    btnSaveRoutine: t.save,
    lblSportTitle: t.sportTitle,
    lblSportSub: t.sportSub,
    btnLogWorkout: t.logWorkoutBtn,
    lblExerciseSelect: t.exerciseSelect,
    btnSaveWorkout: t.saveWorkout,
    lblCycleTitle: t.cycleTitle,
    lblCycleSub: t.cycleSub,
    btnLogCycle: t.logCycleBtn,
    cycleModalTitle: t.cycleModalTitle,
    lblCycleStartDate: t.cycleStartDate,
    lblCycleFlow: t.cycleFlow,
    lblCycleEnergy: t.cycleEnergy,
    lblCycleEnergyNotes: t.cycleEnergyNotes,
    lblCycleNotes: t.cycleNotes,
    optFlowLight: t.flowLight,
    optFlowMedium: t.flowMedium,
    optFlowHeavy: t.flowHeavy,
    optEnergyHigh: t.energyHigh,
    optEnergyNormal: t.energyNormal,
    optEnergyLow: t.energyLow,
    btnSaveCycle: t.save,
    lblBodyMeasureTitle: t.bodyMeasureTitle,
    btnAddWeightMeasure: t.addWeightBtn,
    btnAddCmMeasure: t.addCmBtn,
    bodyMeasureModalTitle: t.bodyMeasureModalTitle,
    lblMeasDate: t.measDateLabel,
    lblMeasWeight: t.measWeightLabel,
    lblMeasWaist: `${t.latestWaist} (cm)`,
    lblMeasHips: `${t.latestHips} (cm)`,
    lblMeasChest: `${t.latestChest} (cm)`,
    lblMeasThigh: `${t.latestThigh} (cm)`,
    lblMeasArm: `${t.latestArm} (cm)`,
    lblMeasNeck: `${t.latestNeck} (cm)`,
    btnSaveBodyMeasure: t.save,
    lblGoalsTitle: t.goalsTitle,
    lblGoalsSub: t.goalsSub,
    btnAddGoal: t.addGoalBtn,
    lblGoalType: t.goalTypeLabel,
    optGoalTypeHabit: t.goalTypeHabit,
    optGoalTypeWeight: t.goalTypeWeight,
    optGoalTypeWaist: t.goalTypeWaist,
    optGoalTypeExercise: t.goalTypeExercise,
    lblGoalTitleInput: t.goalTitleLabel,
    lblGoalExerciseSelect: t.goalExerciseSelectLabel,
    lblGoalExerciseReps: t.goalExerciseRepsLabel,
    lblGoalExerciseWeight: t.goalExerciseWeightLabel,
    lblGoalFreq: t.goalFreqLabel,
    lblGoalStartVal: t.goalStartVal,
    lblGoalTargetVal: t.goalTargetVal,
    optGoalDaily: t.goalDaily,
    optGoalWeekly: t.goalWeekly,
    optGoalMonthly: t.goalMonthly,
    optGoalDeadline: t.goalDeadline,
    btnSaveGoal: t.save,
    lblPhotosTitle: t.photosTitle,
    lblPhotosSub: t.photosSub,
    btnAddPhoto: t.addPhotoBtn,
    lblBeforeAfterTitle: t.beforeAfterTitle,
    scannerModalTitle: t.scannerTitle,
    scannerDesc: t.scannerDesc,
    scannerUploadBtnText: t.scannerUploadBtn,
    scannerLoadingText: t.scannerLoading,
    lblScanName: t.prodNameLabel,
    lblScanCat: t.prodCatLabel,
    lblScanProt: t.protein,
    lblScanCarbs: t.carbs,
    lblScanFat: t.fat,
    lblScanFiber: t.fiber,
    lblScanSalt: t.salt,
    btnSaveScanned: t.saveScannedBtn,
    macroProfilesTitle: t.macroProfilesTitle,
    lblProfProt: t.protein,
    lblProfCarbs: t.carbs,
    lblProfFat: t.fat,
    lblProfFiber: t.fiber,
    lblWeeklyScheduleTitle: t.weeklyScheduleTitle
  };

  Object.entries(mapText).forEach(([id, txt]) => {
    const el = document.getElementById(id);
    if (el && txt !== undefined) el.textContent = txt;
  });

const placeholders = {
    productDbSearch: t.searchPlaceholder,
    mealFoodSearch: t.searchPlaceholder,
    exerciseDbSearchInput: t.exerciseSearchPlaceholder,
    workoutExSearchInput: t.exerciseSearchPlaceholder,
    routineExSearchInput: t.exerciseSearchPlaceholder,
    prepIngSearch: t.searchPlaceholder,
    mealPrepSearchInput: t.mealPrepSearchPlaceholder,
    goalTitleInput: t.goalPlaceholder,
    newProfName: t.profileNamePlaceholder,
    editExerciseNameInput: t.newExercisePlaceholder,
    routineNameInput: t.routineNamePlaceholder
  };
  Object.entries(placeholders).forEach(([id, ph]) => {
    const el = document.getElementById(id);
    if (el && ph) el.placeholder = ph;
  });
}

// ==================== 8. NAVIGATION & DATE HELPERS ====================
window.switchTab = function (tab) {
  activeTab = tab;
  const shellFactsActive = document.body.classList.contains("emp-v2027-shell-active");
  const allTabs = ["dashboard", "diary", "products", "fridge", "recipes", "sport", "body", "progress", "friends"];
  allTabs.forEach(k => {
    const panel = document.getElementById("tab" + k.charAt(0).toUpperCase() + k.slice(1));
    if (panel) panel.classList.toggle("hidden", k !== tab || (k === "body" && shellFactsActive));
    const navBtn = document.getElementById("nav" + k.charAt(0).toUpperCase() + k.slice(1));
    if (navBtn) {
      navBtn.className = k === tab
        ? "flex flex-col items-center py-1 rounded-xl text-teal-600 font-extrabold text-[10px] bg-teal-50/90"
        : "flex flex-col items-center py-1 rounded-xl text-slate-500 font-semibold text-[10px]";
    }
  });
  document.getElementById("empFactsView")?.classList.toggle("hidden", !(shellFactsActive && tab === "body"));

  const showDateBar = (tab === "dashboard" || tab === "diary" || tab === "sport");
  document.getElementById("dateProfileBar")?.classList.toggle("hidden", !showDateBar);

  const isFuel = (tab === "diary" || tab === "products" || tab === "fridge" || tab === "recipes");
  document.getElementById("fuelSubnav")?.classList.toggle("hidden", !isFuel);
  if (!isFuel) {
    document.getElementById("fuelRecipesTab")?.classList.add("hidden");
    document.getElementById("fuelInventoryTab")?.classList.add("hidden");
  }

  renderAllViews();

  if (isFuel && typeof switchFuelSubtab === "function") {
    const targetSubtab = tab === "products"
      ? "products"
      : (tab === "recipes"
          ? "recipes"
          : (tab === "fridge" ? "inventory" : "diary"));
    switchFuelSubtab(targetSubtab);
    if (targetSubtab === "recipes" && typeof renderRecipesTab === "function") {
      renderRecipesTab();
    }
  }
};

window.changeDate = function (delta) {
  const d = new Date(selectedDate + "T12:00:00");
  d.setDate(d.getDate() + delta);
  selectedDate = d.toISOString().slice(0, 10);
  const picker = document.getElementById("datePicker");
  if (picker) picker.value = selectedDate;
  syncV2027ShellUI();
  renderAllViews();
};

window.selectDate = function (val) {
  if (!val) return;
  selectedDate = val;
  const picker = document.getElementById("datePicker");
  if (picker) picker.value = selectedDate;
  syncV2027ShellUI();
  renderAllViews();
};

function getDayRecord(dateStr) {
  if (!userData.days[dateStr]) {
    const dow = new Date(dateStr + "T12:00:00").getDay();
    const defaultProf = userData.weeklySchedule?.[dow] || userData.macroProfiles[0]?.id || "prof_standard";
    userData.days[dateStr] = { profileId: defaultProf, waterMl: 0, steps: 0, dailyGoalsProgress: {}, meals: {} };
  }
  if (typeof userData.days[dateStr].steps !== "number") userData.days[dateStr].steps = 0;
  if (!userData.days[dateStr].dailyGoalsProgress) userData.days[dateStr].dailyGoalsProgress = {};
  return userData.days[dateStr];
}

function updateReadableDateHeader() {
  const dObj = new Date(selectedDate + "T12:00:00");
  const el = document.getElementById("dateReadable");
  if (el) {
    el.textContent = dObj.toLocaleDateString(currentLang === "nl" ? "nl-BE" : "en-US", {
      weekday: "long", day: "numeric", month: "long", year: "numeric"
    });
  }
}

function renderAllViews() {
  updateReadableDateHeader();
  populateCategoryDropdowns();
  renderDashboardTab();
  renderDiaryTab();
  renderProductsTab();
  renderFridgeTab();
  renderSportTab();
  renderBodyTab();
  renderProgressTab();
  window.renderFactsPage?.();
  window.renderFocusPage?.();
  window.renderPulsePage?.();
  window.renderFriendsPage?.();
}

// ==================== 9. CUSTOMIZABLE FRONT DASHBOARD ====================
function calculateDayTotals(dateStr) {
  const day = getDayRecord(dateStr);
  const activeProf = userData.macroProfiles.find(p => p.id === day.profileId) || userData.macroProfiles[0];
  let totKcal = 0, totProt = 0, totCarbs = 0, totFat = 0, totFiber = 0;
  userData.mealSlots.forEach((_, idx) => {
    const items = day.meals[String(idx)] || [];
    items.forEach(item => {
      totKcal += Number(item.kcal || 0);
      totProt += Number(item.protein || 0);
      totCarbs += Number(item.carbs || 0);
      totFat += Number(item.fat || 0);
      totFiber += Number(item.fiber || 0);
    });
  });
  return { day, activeProf, totKcal, totProt, totCarbs, totFat, totFiber };
}

function isScheduledDayMatch(dateStr, freq, dayVal) {
  const d = new Date(dateStr + "T12:00:00");
  if (freq === "daily") return true;
  if (freq === "weekly") return d.getDay() === Number(dayVal);
  if (freq === "monthly") return d.getDate() === Number(dayVal);
  return false;
}

function hasFoodLoggedOnDate(dateStr) {
  const day = userData.days?.[dateStr];
  if (!day || !day.meals) return false;
  return Object.values(day.meals).some(arr => Array.isArray(arr) && arr.length > 0);
}

function hasSportLoggedOnDate(dateStr) {
  const hasWorkout = Array.isArray(userData.workouts) && userData.workouts.some(w => w.date === dateStr);
  const daySteps = Number(userData.days?.[dateStr]?.steps || 0);
  const stepTarget = Number(userData.stepGoal || 10000);
  return hasWorkout || daySteps >= stepTarget;
}

function computeNutritionStreak(refDateStr) {
  let streak = 0;
  const d = new Date(refDateStr + "T12:00:00");
  const todayComplete = hasFoodLoggedOnDate(refDateStr);
  if (todayComplete) streak = 1;
  let cursor = new Date(d);
  cursor.setDate(cursor.getDate() - 1);
  while (true) {
    const ds = cursor.toISOString().slice(0, 10);
    if (hasFoodLoggedOnDate(ds)) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }
  return { streak, todayComplete };
}

function computeDailyHealthScore(dateStr) {
  const day = getDayRecord(dateStr);
  const { activeProf, totKcal, totProt, totFiber } = calculateDayTotals(dateStr);

  let nutritionPts = 0;
  if (totKcal > 0) {
    const kcalRatio = totKcal / Math.max(1, activeProf.kcal);
    if (kcalRatio >= 0.8 && kcalRatio <= 1.1) nutritionPts += 15;
    else if (kcalRatio >= 0.6 && kcalRatio <= 1.25) nutritionPts += 10;
    else nutritionPts += 5;

    const protRatio = Math.min(1, totProt / Math.max(1, activeProf.protein));
    nutritionPts += Math.round(protRatio * 15);

    const fiberRatio = Math.min(1, totFiber / Math.max(1, activeProf.fiber || 25));
    nutritionPts += Math.round(fiberRatio * 10);
  }

  const waterRatio = Math.min(1, (day.waterMl || 0) / Math.max(1, userData.waterGoal || 2500));
  const waterPts = shouldTrackWater() ? Math.round(waterRatio * 30) : 30;

  let sportPts = 0;
  const hasWorkout = userData.workouts.some(w => w.date === dateStr);
  const stepRatio = Math.min(1, (day.steps || 0) / Math.max(1, userData.stepGoal || 10000));
  if (hasWorkout) {
    sportPts = Math.min(30, 22 + Math.round(stepRatio * 8));
  } else {
    sportPts = Math.round(stepRatio * 25);
  }

  const totalPct = Math.min(100, nutritionPts + waterPts + sportPts);
  return { totalPct, nutritionPts, waterPts, sportPts };
}

window.adjustDailySteps = async function (delta) {
  const day = getDayRecord(selectedDate);
  day.steps = Math.max(0, Number(day.steps || 0) + delta);
  await saveUserData(false);
  renderDashboardTab();
};

window.setDailyStepsDirect = async function (val) {
  const day = getDayRecord(selectedDate);
  day.steps = Math.max(0, Number(val || 0));
  await saveUserData(false);
  renderDashboardTab();
};

window.toggleDailyGoalDoneOnDate = async function (goalId) {
  const day = getDayRecord(selectedDate);
  if (!day.dailyGoalsProgress) day.dailyGoalsProgress = {};
  const curr = day.dailyGoalsProgress[goalId];
  const isDone = typeof curr === "object" ? !!curr.done : !!curr;
  day.dailyGoalsProgress[goalId] = { done: !isDone, value: !isDone ? 1 : 0 };
  await saveUserData(false);
  renderDashboardTab();
  renderProgressTab();
};

window.adjustDailyGoalCounterOnDate = async function (goalId, delta, targetVal) {
  const day = getDayRecord(selectedDate);
  if (!day.dailyGoalsProgress) day.dailyGoalsProgress = {};
  const curr = day.dailyGoalsProgress[goalId];
  const prevVal = typeof curr === "object" ? Number(curr.value || 0) : (curr ? Number(targetVal || 1) : 0);
  const nextVal = Math.max(0, prevVal + delta);
  day.dailyGoalsProgress[goalId] = {
    value: nextVal,
    done: targetVal > 0 ? nextVal >= targetVal : nextVal > 0
  };
  await saveUserData(false);
  renderDashboardTab();
  renderProgressTab();
};

function computeStrengthPRList() {
  const prByExercise = new Map();
  (userData.workouts || []).forEach(w => {
    if (!w || !w.exercise) return;
    const meta = getExerciseMeta(w.exercise);
    if (w.isCardio || meta.type === "Cardio") return;

    let bestWeight = 0;
    let bestReps = 0;
    if (Array.isArray(w.setsDetail) && w.setsDetail.length > 0) {
      w.setsDetail.forEach(s => {
        const wt = Number(s.weight || 0);
        const rp = Number(s.reps || 0);
        if (wt > bestWeight || (wt === bestWeight && wt > 0 && rp > bestReps)) {
          bestWeight = wt;
          bestReps = rp;
        }
      });
    } else {
      bestWeight = Number(w.weight || 0);
      bestReps = Number(w.reps || 0);
    }

    if (bestWeight <= 0) return;

    const key = w.exercise.toLowerCase();
    const existing = prByExercise.get(key);
    if (
      !existing ||
      bestWeight > existing.weight ||
      (bestWeight === existing.weight && bestReps > existing.reps) ||
      (bestWeight === existing.weight && bestReps === existing.reps && (w.date || "") > (existing.date || ""))
    ) {
      prByExercise.set(key, {
        exercise: w.exercise,
        category: meta.category,
        weight: bestWeight,
        reps: bestReps,
        date: w.date || ""
      });
    }
  });

  return Array.from(prByExercise.values()).sort((a, b) =>
    a.exercise.localeCompare(b.exercise, currentLang === "nl" ? "nl" : "en", { sensitivity: "base" })
  );
}

function renderDashboardTab() {
  const t = I18N[currentLang];
  const w = userData.dashboardWidgets || DEFAULT_DASHBOARD_WIDGETS;
  const order = userData.dashboardWidgetOrder || DEFAULT_WIDGET_ORDER;
  const sched = userData.bodySchedule || { weighFreq: "weekly", weighDay: 1, measureFreq: "monthly", measureDay: 1 };

  const isWeighDay = isScheduledDayMatch(selectedDate, sched.weighFreq, sched.weighDay);
  const isMeasDay = isScheduledDayMatch(selectedDate, sched.measureFreq, sched.measureDay);
  const reminderBox = document.getElementById("dashScheduleReminder");
  if (reminderBox) {
    if (isWeighDay || isMeasDay) {
      reminderBox.classList.remove("hidden");
      document.getElementById("dashReminderTitle").textContent = (isWeighDay && isMeasDay)
        ? t.reminderBothTitle
        : (isWeighDay ? t.reminderWeighTitle : t.reminderMeasureTitle);
      document.getElementById("dashReminderDesc").textContent = t.reminderDesc;
    } else {
      reminderBox.classList.add("hidden");
    }
  }

  const container = document.getElementById("dashboardWidgetsContainer");
  if (!container) return;
  const blocks = [];

  const dueExerciseGoals = (userData.goals || []).filter(
    g => g.goalType === "exercise" && g.targetDate === selectedDate
  );
  if (dueExerciseGoals.length > 0) {
    dueExerciseGoals.forEach(eg => {
      const exName = eg.exercise || eg.title || "";
      const repsVal = eg.targetReps || 0;
      const weightVal = eg.targetWeight || 0;
      blocks.push(`
        <div class="rounded-2xl bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 text-white p-3.5 shadow-md flex items-center justify-between gap-3">
          <div class="text-xs space-y-0.5">
            <div class="font-black">${t.exerciseGoalBannerTitle}</div>
            <div class="font-bold opacity-95">${t.exerciseGoalBannerSub.replace("{0}", exName).replace("{1}", repsVal).replace("{2}", weightVal)}${eg.title && eg.title !== exName ? ` (${eg.title})` : ""}</div>
          </div>
          <button onclick="switchTab('sport')" class="px-3 py-1.5 rounded-xl bg-white text-slate-900 text-xs font-extrabold shrink-0 shadow-xs">${t.exerciseGoalBannerGoSport}</button>
        </div>
      `);
    });
  }

  const renderers = {
   dailyScore: () => {
      const t = (typeof I18N !== "undefined" && I18N[currentLang]) ? I18N[currentLang] : I18N.nl;
      const rawScore = computeDailyHealthScore(selectedDate) || {};
      const nutritionPts = Number(rawScore.nutritionPts || 0);
      const waterPts = Number(rawScore.waterPts || 0);
      const sportPts = Number(rawScore.sportPts || 0);
      const totalPct = Math.max(0, Math.min(100, Number(rawScore.totalPct || 0)));

      const badgeColor = totalPct >= 80
        ? "text-emerald-600 bg-emerald-50 border-emerald-200"
        : (totalPct >= 50
          ? "text-amber-600 bg-amber-50 border-amber-200"
          : "text-slate-700 bg-slate-100 border-slate-200");

      return `
        <section class="bg-white rounded-3xl p-4 card-shadow border border-slate-100 space-y-2.5 flex flex-col justify-between h-full">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-extrabold text-slate-800 uppercase tracking-wide">🌟 ${t.widgetScoreTitle}</span>
            <span class="px-3 py-1 rounded-full border text-sm font-black shrink-0 ${badgeColor}">${totalPct}%</span>
          </div>
          <div class="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
            <div class="h-full bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-500 rounded-full transition-all" style="width:${totalPct}%"></div>
          </div>
          <p class="text-[11px] font-semibold text-slate-500 leading-snug">${t.scoreBreakdownLabel.replace("{0}", nutritionPts).replace("{1}", waterPts).replace("{2}", sportPts)}</p>
        </section>
      `;
    },

    streak: () => {
      const { streak, todayComplete } = computeNutritionStreak(selectedDate);
      return `
        <section class="bg-gradient-to-br from-amber-50 via-orange-50 to-rose-50 rounded-3xl p-3.5 card-shadow border border-amber-200/80 flex flex-col justify-between gap-2 h-full">
          <div class="text-[11px] font-extrabold text-amber-950 uppercase tracking-wide leading-tight">🔥 ${t.widgetStreakTitle}</div>
          <div class="bg-white/90 px-3 py-2 rounded-2xl border border-amber-200 shadow-2xs text-center">
            <div class="text-2xl font-black text-orange-600 leading-none">${streak}</div>
            <div class="text-[10px] font-extrabold text-slate-600 mt-1">${t.streakDaysLabel.replace("{0}", streak)}</div>
          </div>
          <p class="text-[10px] text-amber-900/80 leading-tight line-clamp-2">${todayComplete ? t.streakHintActive : t.streakHintPartial}</p>
        </section>
      `;
    },

    steps: () => {
      const day = getDayRecord(selectedDate);
      const steps = Number(day.steps || 0);
      const goal = Number(userData.stepGoal || 10000);
      const pct = Math.min(100, Math.round((steps / Math.max(1, goal)) * 100));
      return `
        <section class="bg-white rounded-3xl p-4 card-shadow border border-slate-100 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-extrabold text-slate-800 uppercase tracking-wide">👟 ${t.widgetStepsTitle}</span>
            <span class="text-xs font-black text-emerald-700">${steps.toLocaleString()} / ${goal.toLocaleString()} ${t.stepsUnit} (${pct}%)</span>
          </div>
          <div class="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
            <div class="h-full bg-gradient-to-r from-emerald-500 to-teal-500 rounded-full transition-all" style="width:${pct}%"></div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button onclick="adjustDailySteps(1000)" class="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-2xs">+1.000</button>
            <button onclick="adjustDailySteps(2500)" class="px-3 py-1.5 rounded-xl bg-emerald-100 text-emerald-800 text-xs font-extrabold">+2.500</button>
            <input type="number" step="500" value="${steps}" onchange="setDailyStepsDirect(this.value)" class="w-28 ml-auto px-2.5 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-xs font-extrabold text-right" />
          </div>
        </section>
      `;
    },

    dailyGoals: () => {
      const dailyGoals = userData.goals.filter(g => g.freq === "daily" && g.goalType !== "weight" && g.goalType !== "waist");
      if (dailyGoals.length === 0) return "";
      const day = getDayRecord(selectedDate);
      const progMap = day.dailyGoalsProgress || {};

return dailyGoals.map(g => {
        const entry = progMap[g.id];
        const safeId = escapeHtml(String(g.id ?? ""));
        const safeTitle = escapeHtml(g.title || "");
        const safeUnit = escapeHtml(g.unit || "");

        if (g.goalType === "counter") {
          const target = Math.max(1, Number(g.targetVal || 1));
          const rawCurrent = typeof entry === "object" ? Number(entry.value || 0) : (entry ? target : 0);
          const current = Number.isFinite(rawCurrent) ? Math.max(0, rawCurrent) : 0;
          const pct = Math.min(100, Math.round((current / target) * 100));
          const isDone = current >= target;
          const remainingDelta = Math.max(0, target - current);

          return `
            <section class="bg-white rounded-3xl p-4 card-shadow border ${isDone ? "border-emerald-300 bg-emerald-50/30" : "border-slate-100"} space-y-2.5">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-extrabold text-slate-900">🎯 ${safeTitle}</span>
                <span class="text-xs font-black ${isDone ? "text-emerald-600" : "text-teal-700"}">${current} / ${target} ${safeUnit} (${pct}%)</span>
              </div>
              <div class="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                <div class="h-full ${isDone ? "bg-emerald-500" : "bg-teal-500"} rounded-full transition-all" style="width:${pct}%"></div>
              </div>
              <div class="flex items-center gap-2">
                <button onclick="adjustDailyGoalCounterOnDate('${safeId}', -1, ${target})" class="w-8 h-8 rounded-xl bg-slate-100 text-slate-700 font-extrabold">-</button>
                <button onclick="adjustDailyGoalCounterOnDate('${safeId}', 1, ${target})" class="px-3 py-1.5 rounded-xl bg-teal-600 text-white text-xs font-extrabold">+1 ${safeUnit}</button>
                <button onclick="adjustDailyGoalCounterOnDate('${safeId}', ${remainingDelta}, ${target})" class="ml-auto px-2.5 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-extrabold">✓ ${t.dailyGoalDoneToday}</button>
              </div>
            </section>
          `;
        } else {
          const isDone = typeof entry === "object" ? !!entry.done : !!entry;
          return `
            <section onclick="toggleDailyGoalDoneOnDate('${safeId}')" class="bg-white rounded-3xl p-4 card-shadow border ${isDone ? "border-emerald-300 bg-emerald-50/40" : "border-slate-100"} flex items-center justify-between gap-3 cursor-pointer transition">
              <div class="flex items-center gap-3 min-w-0">
                <input type="checkbox" ${isDone ? "checked" : ""} onclick="event.stopPropagation(); toggleDailyGoalDoneOnDate('${safeId}')" class="w-5 h-5 rounded-lg text-emerald-600 cursor-pointer" />
                <span class="text-xs font-extrabold ${isDone ? "line-through text-slate-400" : "text-slate-900"} truncate">🎯 ${safeTitle}</span>
              </div>
              <span class="px-2.5 py-1 rounded-full text-[10px] font-extrabold shrink-0 ${isDone ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}">
                ${isDone ? "✓ 100%" : "0%"}
              </span>
            </section>
          `;
        }
      }).join("");
    },

    macros: () => {
      const { activeProf, totKcal, totProt, totCarbs, totFat, totFiber } = calculateDayTotals(selectedDate);
      const pct = Math.min(100, Math.round((totKcal / Math.max(1, activeProf.kcal)) * 100));
      const remaining = (target, consumed) =>
        `${currentLang === "en" ? "Left" : "Nog"} ${Math.max(0, Math.round(Number(target) - Number(consumed)))}g`;
      return `
        <section onclick="switchTab('diary')" class="bg-white rounded-3xl p-4 card-shadow border border-slate-100 space-y-3 cursor-pointer hover:border-teal-200 transition">
          <div class="flex items-center justify-between">
            <span class="text-xs font-extrabold text-slate-800 uppercase tracking-wide">🔥 ${t.widgetMacrosTitle}</span>
            <span class="text-xs font-black text-teal-600">${currentLang === "en" ? "Left" : "Nog"} ${Math.max(0, Math.round(Number(activeProf.kcal) - Number(totKcal)))} kcal</span>
          </div>
          <div class="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
            <div class="h-full bg-gradient-to-r from-emerald-500 to-teal-500 rounded-full" style="width:${pct}%"></div>
          </div>
          <div class="grid grid-cols-4 gap-2 text-center text-[11px]">
            <div class="rounded-xl bg-emerald-50 p-2 font-bold text-emerald-800">${t.protein}<br><span class="text-xs font-black">${remaining(activeProf.protein, totProt)}</span></div>
            <div class="rounded-xl bg-amber-50 p-2 font-bold text-amber-800">${t.carbs}<br><span class="text-xs font-black">${remaining(activeProf.carbs, totCarbs)}</span></div>
            <div class="rounded-xl bg-rose-50 p-2 font-bold text-rose-800">${t.fat}<br><span class="text-xs font-black">${remaining(activeProf.fat, totFat)}</span></div>
            <div class="rounded-xl bg-violet-50 p-2 font-bold text-violet-800">${t.fiber}<br><span class="text-xs font-black">${remaining(activeProf.fiber, totFiber)}</span></div>
          </div>
        </section>
      `;
    },

    quickActions: () => {
      const day = getDayRecord(selectedDate);
      const waterPct = Math.min(100, Math.round(((day.waterMl || 0) / Math.max(1, userData.waterGoal)) * 100));
      return `
        <section class="bg-white rounded-3xl p-4 card-shadow border border-slate-100 space-y-3">
          <div class="flex items-center justify-between">
            <span class="text-xs font-extrabold text-slate-800 uppercase tracking-wide">⚡ ${t.widgetQuickActionsTitle}</span>
            ${shouldTrackWater() ? `<span class="text-xs font-extrabold text-sky-600">💧 ${day.waterMl || 0} / ${userData.waterGoal} ml (${waterPct}%)</span>` : ""}
          </div>
          <div class="flex flex-wrap items-center gap-2">
            ${shouldTrackWater() ? `<button onclick="adjustWater(250)" class="px-3.5 py-2 rounded-xl bg-sky-500 hover:bg-sky-600 text-white text-xs font-extrabold shadow-xs">+250 ml 💧</button>
            <button onclick="adjustWater(500)" class="px-3 py-2 rounded-xl bg-sky-100 text-sky-800 text-xs font-extrabold">+500 ml</button>` : ""}
            <button onclick="openAddFoodModal(null)" class="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-extrabold shadow-xs">${t.quickAddMealBtn}</button>
            <button onclick="openBodyMeasurementModal()" class="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold">${t.quickAddWeightBtn}</button>
          </div>
        </section>
      `;
    },

    cycle: () => {
      const cycleInfo = computeCyclePhaseForDate(selectedDate);
      return `
        <section onclick="switchTab('body')" class="bg-gradient-to-r from-rose-50 via-pink-50 to-amber-50 rounded-3xl p-4 card-shadow border border-rose-200/80 space-y-1.5 cursor-pointer">
          <div class="flex items-center justify-between">
            <span class="text-xs font-extrabold text-rose-900 uppercase tracking-wide">🌸 ${t.widgetCycleTitle}</span>
            ${cycleInfo ? `<span class="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold">${cycleInfo.dayBadge}</span>` : ""}
          </div>
          ${cycleInfo
            ? `<div class="text-xs font-extrabold text-slate-900">${cycleInfo.phaseName}</div>
               <p class="text-[11px] text-slate-700 leading-relaxed">${cycleInfo.phaseTip}</p>`
            : `<p class="text-xs text-slate-600">${t.cycleNoData}</p>`
          }
        </section>
      `;
    },

body: () => {
      const measurements = Array.isArray(userData?.bodyMeasurements) ? userData.bodyMeasurements : [];
      const sorted = [...measurements].sort((a, b) =>
        String(b?.date || "").localeCompare(String(a?.date || ""))
      );
      const latest = sorted[0];
      const safeDate = latest?.date ? escapeHtml(String(latest.date)) : "";

      return `
        <section onclick="switchTab('body')" class="bg-white rounded-3xl p-4 card-shadow border border-slate-100 space-y-2 cursor-pointer">
          <div class="flex items-center justify-between">
            <span class="text-xs font-extrabold text-slate-800 uppercase tracking-wide">📏 ${t.widgetBodyTitle}</span>
            <span class="text-[11px] font-bold text-slate-400">${safeDate}</span>
          </div>
          ${latest
            ? `<div class="grid grid-cols-3 gap-2 text-center text-xs">
                 <div class="rounded-xl bg-teal-50 p-2"><span class="text-[10px] text-slate-500 block">${t.latestWeight}</span><strong class="text-teal-800">${latest.weight ? `${Number(latest.weight)} kg` : "-"}</strong></div>
                 <div class="rounded-xl bg-slate-50 p-2"><span class="text-[10px] text-slate-500 block">${t.latestWaist}</span><strong>${latest.waist ? `${Number(latest.waist)} cm` : "-"}</strong></div>
                 <div class="rounded-xl bg-slate-50 p-2"><span class="text-[10px] text-slate-500 block">${t.latestHips}</span><strong>${latest.hips ? `${Number(latest.hips)} cm` : "-"}</strong></div>
               </div>`
            : `<p class="text-xs text-slate-500">${t.emptyMeasurements}</p>`
          }
        </section>
      `;
    },

    goals: () => {
      const nonDailyOrNumericGoals = userData.goals.filter(g => g.freq !== "daily" || g.goalType === "weight" || g.goalType === "waist");
      if (nonDailyOrNumericGoals.length === 0) return "";
      const previewGoals = nonDailyOrNumericGoals.slice(0, 3).map(g => renderSingleGoalCardHtml(g, true)).join("");
      return `
        <section onclick="switchTab('progress')" class="bg-white rounded-3xl p-4 card-shadow border border-slate-100 space-y-2.5 cursor-pointer">
          <div class="flex items-center justify-between">
            <span class="text-xs font-extrabold text-slate-800 uppercase tracking-wide">🎯 ${t.widgetGoalsTitle}</span>
            <span class="text-xs font-bold text-teal-600">→</span>
          </div>
          <div class="space-y-2">${previewGoals}</div>
        </section>
      `;
    },

    fridge: () => {
      const prepStock = (Array.isArray(window.mealprepStock) ? window.mealprepStock : [])
        .filter(item => Number(item.portions) > 0);
      return `
        <section onclick="switchTab('fridge')" class="bg-white rounded-3xl p-4 card-shadow border border-slate-100 space-y-2 cursor-pointer">
          <div class="flex items-center justify-between">
            <span class="text-xs font-extrabold text-slate-800 uppercase tracking-wide">🍱 ${t.widgetFridgeTitle}</span>
            <span class="text-xs font-bold text-teal-600">${prepStock.reduce((s, x) => s + Number(x.portions || 0), 0)} ${t.portionsUnit}</span>
          </div>
          ${prepStock.length === 0
            ? `<p class="text-xs text-slate-500">${t.emptyFridge}</p>`
            : `<div class="flex flex-wrap gap-1.5">${prepStock.map(p => `
                <span class="px-2.5 py-1 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-900">
                  ${p.locationId === "freezer" ? "❄️" : "🧊"} ${escapeHtml(p.title || "Mealprep")} (${escapeHtml(p.locationName || p.locationId)}): <strong>${p.portions}x</strong>
                </span>
              `).join("")}</div>`
          }
        </section>
      `;
    },

   sport: () => {
      const workouts = Array.isArray(userData?.workouts) ? userData.workouts : [];
      const dayWorkouts = workouts.filter(wk => wk?.date === selectedDate);
      const hasWorkouts = dayWorkouts.length > 0;
      const safeDate = escapeHtml(String(selectedDate || ""));

      return `
        <section onclick="switchTab('sport')" class="bg-white rounded-3xl p-4 card-shadow border border-slate-100 space-y-2.5 cursor-pointer hover:border-teal-200 transition">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs font-extrabold text-slate-800 uppercase tracking-wide">🏋️ ${t.widgetSportTitle} (${safeDate})</span>
            <div class="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onclick="event.stopPropagation(); openQuickLogRoutineModal();"
                class="px-2.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-2xs"
              >${t.logWorkoutFromDashBtn}</button>
              <button
                type="button"
                onclick="event.stopPropagation(); openWorkoutModal(null);"
                class="px-2.5 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-extrabold shadow-2xs"
              >${t.logExerciseFromDashBtn}</button>
            </div>
          </div>
          ${hasWorkouts
            ? `<div class="space-y-1.5">${dayWorkouts.map(wk => {
                const safeExercise = escapeHtml(String(wk?.exercise || ""));
                const safeRoutine = wk?.routineName
                  ? ` <span class="text-[10px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 font-bold">${escapeHtml(String(wk.routineName))}</span>`
                  : "";
                const safeSummary = escapeHtml(String(formatWorkoutSetsSummary(wk) || ""));
                return `
                  <div class="text-xs text-slate-700 font-semibold flex items-center justify-between gap-2 bg-slate-50 px-2.5 py-1.5 rounded-xl border border-slate-100">
                    <span class="truncate">• <strong>${safeExercise}</strong>${safeRoutine}: ${safeSummary}</span>
                    ${wk?.isPr ? `<span class="px-1.5 py-0.5 rounded bg-amber-300 text-slate-950 text-[10px] font-black shrink-0">PR!</span>` : ""}
                  </div>
                `;
              }).join("")}</div>`
            : `<p class="text-xs text-slate-400 italic">${t.emptyDashWorkoutsToday}</p>`
          }
        </section>
      `;
    },
prs: () => {
      const rawList = typeof computeStrengthPRList === "function" ? computeStrengthPRList() : [];
      const prList = Array.isArray(rawList) ? rawList : [];

      return `
        <section onclick="switchTab('sport')" class="bg-white rounded-3xl p-4 card-shadow border border-amber-200/80 space-y-2.5 cursor-pointer hover:border-amber-300 transition">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-extrabold text-amber-950 uppercase tracking-wide">🏆 ${t.widgetPrsTitle}</span>
            <span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-extrabold">${prList.length}</span>
          </div>
          ${prList.length === 0
            ? `<p class="text-xs text-slate-400 italic">${t.emptyDashPrs}</p>`
            : `<div class="max-h-44 overflow-y-auto custom-scroll pr-1 space-y-1.5">${prList.map(pr => {
                const safeExercise = escapeHtml(String(pr?.exercise || ""));
                const safeDate = escapeHtml(String(pr?.date || ""));
                const reps = Number(pr?.reps ?? 0);
                const weight = Number(pr?.weight ?? 0);
                return `
                  <div class="flex items-center justify-between gap-2 bg-amber-50/70 border border-amber-200/70 px-3 py-2 rounded-xl text-xs">
                    <div class="min-w-0 flex-1">
                      <div class="font-extrabold text-slate-900 truncate">${safeExercise}</div>
                      <div class="text-[10px] font-semibold text-slate-500">📅 ${safeDate}</div>
                    </div>
                    <span class="px-2.5 py-1 rounded-lg bg-white border border-amber-200 font-black text-amber-900 shrink-0">
                      ${reps} reps × ${weight} kg
                    </span>
                  </div>
                `;
              }).join("")}</div>`
          }
        </section>
      `;
    }
  };

  let pairedScoreAndStreak = false;
  order.forEach(key => {
    if (!w[key] || !renderers[key]) return;
    if ((key === "dailyScore" || key === "streak") && w.dailyScore && w.streak) {
      if (!pairedScoreAndStreak) {
        pairedScoreAndStreak = true;
        blocks.push(`
          <div class="grid grid-cols-3 gap-2.5 sm:gap-3 items-stretch">
            <div class="col-span-1">${renderers.streak()}</div>
            <div class="col-span-2">${renderers.dailyScore()}</div>
          </div>
        `);
      }
      return;
    }
    const blockHtml = renderers[key]();
    if (blockHtml) blocks.push(blockHtml);
  });

  container.innerHTML = blocks.join("");
}

function getLocationIcon(loc) {
  if (loc === "freezer") return "❄️";
  if (loc === "pantry") return "🗄️";
  return "🧊";
}
function getLocationLabel(loc) {
  const t = I18N[currentLang];
  if (loc === "freezer") return t.locFreezer;
  if (loc === "pantry") return t.locPantry;
  return t.locFridge;
}

// ==================== 10. DIARY & MACROS ====================
// --- FUEL v2027 HELPERS & SUBTAB ROUTING ---
let activeFuelSubtab = "diary";

const FUEL_ICONS = {
  kcal: "🔥",
  fat: "🥑",
  carbs: "🌾",
  fiber: "🥦",
  protein: "🐟",
};

function fmtInt(val) {
  const n = Number(val || 0);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function populateCategorySelects(selectedCategory = "overig") {
  const normalized = typeof normalizeCategory === "function"
    ? normalizeCategory(selectedCategory)
    : "overig";

  const editorSelect = document.getElementById("editProdCategorySelect");
  if (editorSelect) {
    editorSelect.innerHTML = PRODUCT_CATEGORIES_2027
      .map((c) => `<option value="${c.id}">${c.label}</option>`)
      .join("");
    editorSelect.value = normalized;
  }

  const filterSelect = document.querySelector('#fuelSubnav ~ * select, select[id*="CategoryFilter"], select[id*="prodCategory"]');
  if (filterSelect && filterSelect !== editorSelect && filterSelect.options.length <= 1) {
    const current = filterSelect.value || "all";
    filterSelect.innerHTML = [
      `<option value="all">Alle categorieën</option>`,
      ...PRODUCT_CATEGORIES_2027.map((c) => `<option value="${c.id}">${c.label}</option>`),
    ].join("");
    filterSelect.value = current;
  }
}

function formatFuelMacrosLine(m = {}, mode = "meal") {
  const kcal = fmtInt(m.kcal);
  const fat = fmtInt(m.fat);
  const carbs = fmtInt(m.carbs);
  const fiber = fmtInt(m.fiber);
  const protein = fmtInt(m.protein);

  // Etiketvolgorde voor Producten/Recepten: Energie · Vetten · Koolhydraten · Vezels · Eiwitten
  if (mode === "label") {
    return `${FUEL_ICONS.kcal} ${kcal} · ${FUEL_ICONS.fat} ${fat} · ${FUEL_ICONS.carbs} ${carbs} · ${FUEL_ICONS.fiber} ${fiber} · ${FUEL_ICONS.protein} ${protein}`;
  }
  // Diary-maaltijdregel: compact met iconen en hele getallen
  return `${FUEL_ICONS.protein} ${protein}  ${FUEL_ICONS.carbs} ${carbs}  ${FUEL_ICONS.fat} ${fat}  ${FUEL_ICONS.fiber} ${fiber}`;
}

function syncFuelStickyOffset() {
  const sub = document.getElementById("fuelSubnav");
  if (!sub) return;
  const topbar =
    document.getElementById("empTopbar") ||
    document.getElementById("dateProfileBar") ||
    document.querySelector("header.sticky, header.fixed, [data-topbar]");
  const height = topbar ? Math.round(topbar.getBoundingClientRect().height) : 64;
  sub.style.top = `${height}px`;
}
window.addEventListener("resize", syncFuelStickyOffset);

function shouldTrackWater() {
  return userData?.settings?.trackWater !== false;
}

window.switchFuelSubtab = function (subtab) {
  const allowed = ["diary", "products", "recipes", "inventory"];
  activeFuelSubtab = allowed.includes(subtab) ? subtab : "diary";

  document.querySelectorAll(".fuel-subtab-btn").forEach((btn) => {
    const isActive = btn.dataset.fuelSubtab === activeFuelSubtab;
    btn.className = `fuel-subtab-btn${isActive ? " is-active" : ""}`;
    btn.setAttribute("aria-selected", String(isActive));
  });

  // Toon het macroprofiel alleen op Diary.
  const profWrap = document.getElementById("fuelHeaderProfileWrap");
  if (profWrap) profWrap.classList.toggle("hidden", activeFuelSubtab !== "diary");

  const showDiary = activeFuelSubtab === "diary";
  const showProducts = activeFuelSubtab === "products";
  const showRecipes = activeFuelSubtab === "recipes";
  const showInventory = activeFuelSubtab === "inventory";

  document.getElementById("tabDiary")?.classList.toggle("hidden", !showDiary);
  document.getElementById("tabProducts")?.classList.toggle("hidden", !showProducts);
  document.getElementById("fuelRecipesTab")?.classList.toggle("hidden", !showRecipes);
  document.getElementById("fuelInventoryTab")?.classList.toggle("hidden", !showInventory);

  // Legacy #tabFridge verbergen als de aparte panels bestaan
  const legacyFridge = document.getElementById("tabFridge");
  if (legacyFridge) legacyFridge.classList.add("hidden");

  if (showDiary && typeof renderDiaryTab === "function") renderDiaryTab();
  if (showProducts && typeof renderProductsTab === "function") renderProductsTab();
  if (showRecipes && typeof renderRecipesTab === "function") renderRecipesTab();
  if (showInventory && typeof renderInventoryTab === "function") renderInventoryTab();
};

function renderDiaryTab() {
  const t = (typeof I18N !== "undefined" && I18N?.[currentLang]) ? I18N[currentLang] : (I18N?.nl || {});
  const { day, activeProf } = calculateDayTotals(selectedDate);
  const mealsMap = (day && typeof day.meals === "object" && day.meals) ? day.meals : {};
  const macroProfiles = Array.isArray(userData?.macroProfiles) ? userData.macroProfiles : [];
  const mealSlots = Array.isArray(userData?.mealSlots) ? userData.mealSlots : [];

  // Vul het macroprofiel in de dagelijkse macrokaart.
  const profSel = document.getElementById("activeProfileSelect");
  if (profSel && Array.isArray(macroProfiles)) {
    const activeProfileId = day?.profileId || "";
    profSel.innerHTML = macroProfiles
      .map(p => {
        const id = String(p?.id ?? "");
        const name = String(p?.name ?? "");
        const selected = id === String(activeProfileId) ? " selected" : "";
        return `<option value="${escapeHtml(id)}"${selected}>${escapeHtml(name)}</option>`;
      })
      .join("");
  }

  // Splitst verbruikt vs. gepland zodat de voortgangsbalk 100% + ~70% kan tonen
  const consumed = { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 };
  const planned = { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 };

  mealSlots.forEach((_, idx) => {
    const items = Array.isArray(mealsMap[String(idx)]) ? mealsMap[String(idx)] : [];
    items.forEach(item => {
      const target = item?.status === "planned" ? planned : consumed;
      target.kcal += Number(item?.kcal || 0);
      target.protein += Number(item?.protein || 0);
      target.carbs += Number(item?.carbs || 0);
      target.fat += Number(item?.fat || 0);
      target.fiber += Number(item?.fiber || 0);
    });
  });

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  const setMacroRow = (key, cVal, pVal, goalVal) => {
    const safeGoal = Math.max(1, Number(goalVal || 0));
    const cPct = Math.max(0, Math.min(100, (cVal / safeGoal) * 100));
    const pPct = Math.max(0, Math.min(100 - cPct, (pVal / safeGoal) * 100));
    const totalRounded = fmtInt(cVal + pVal);
    const goalRounded = fmtInt(goalVal);

    setText(`val${key}Left`, `${totalRounded} / ${goalRounded}`);
    const remaining = Math.max(0, Number(goalVal || 0) - cVal - pVal);
    setText(
      `val${key}Right`,
      currentLang === "en" ? `${fmtInt(remaining)} g left` : `Nog ${fmtInt(remaining)} g`
    );

    const cBar = document.getElementById(`bar${key}Consumed`);
    const pBar = document.getElementById(`bar${key}Planned`);
    if (cBar) cBar.style.width = `${cPct}%`;
    if (pBar) pBar.style.width = `${pPct}%`;
  };

  setText("lblDailyMacros", t.dailyMacrosTitle || "Dagelijkse macro's");
  setText("kcalConsumedText", String(fmtInt(consumed.kcal + planned.kcal)));
  setText("kcalTargetText", ` / ${fmtInt(activeProf?.kcal || 0)} kcal`);

  setMacroRow("Protein", consumed.protein, planned.protein, activeProf?.protein || 0);
  setMacroRow("Carbs", consumed.carbs, planned.carbs, activeProf?.carbs || 0);
  setMacroRow("Fat", consumed.fat, planned.fat, activeProf?.fat || 0);
  setMacroRow("Fiber", consumed.fiber, planned.fiber, activeProf?.fiber || 0);

  if (typeof renderCycleContextHints === "function") {
    renderCycleContextHints(selectedDate);
  }

  const container = document.getElementById("mealSlotsContainer");
  if (!container) return;

  container.innerHTML = mealSlots.map((slotName, idx) => {
    const items = Array.isArray(mealsMap[String(idx)]) ? mealsMap[String(idx)] : [];
    const mealTotals = items.reduce((totals, item) => {
      ["kcal", "protein", "carbs", "fat", "fiber"].forEach((key) => {
        const value = Number(item?.[key] || 0);
        if (Number.isFinite(value)) totals[key] += value;
      });
      return totals;
    }, { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 });
    const mealTotalsDescription = [
      `${fmtInt(mealTotals.kcal)} kcal`,
      `${fmtInt(mealTotals.protein)} g ${t.protein || "eiwit"}`,
      `${fmtInt(mealTotals.carbs)} g ${t.carbs || "koolhydraten"}`,
      `${fmtInt(mealTotals.fat)} g ${t.fat || "vet"}`,
      `${fmtInt(mealTotals.fiber)} g ${t.fiber || "vezels"}`
    ].join(", ");
    const mealTotalsHtml = items.length
      ? `<span class="meal-slot-totals" title="${escapeHtml(mealTotalsDescription)}" aria-label="${escapeHtml(mealTotalsDescription)}">${FUEL_ICONS.kcal} ${fmtInt(mealTotals.kcal)} kcal · ${FUEL_ICONS.protein} ${fmtInt(mealTotals.protein)}g · ${FUEL_ICONS.carbs} ${fmtInt(mealTotals.carbs)}g · ${FUEL_ICONS.fat} ${fmtInt(mealTotals.fat)}g · ${FUEL_ICONS.fiber} ${fmtInt(mealTotals.fiber)}g</span>`
      : "";

    const itemsHtml = items.length === 0
      ? `<p class="text-xs text-slate-400 italic py-2 border-t border-slate-100">${escapeHtml(t.emptySlot || "Nog niets gepland")}</p>`
      : items.map((item, itemIdx) => {
          const isPlanned = item?.status === "planned";
          const portionsLabel = Number(Number(item?.portions || 1).toFixed(2));
          const qtyText = item?.isMealPrep || item?.isRecipe
            ? `${portionsLabel} ${escapeHtml(String(t.portionsUnit || "port."))}`
            : `${fmtInt(item?.grams || 0)}g`;

          const statusBtn = isPlanned
            ? `<button type="button" onclick="markMealItemConsumed(${idx}, ${itemIdx})"
                 style="width: 24px; height: 24px; min-width: 24px; min-height: 24px; display: inline-flex; align-items: center; justify-content: center; border-radius: 9999px; border: 2px solid #cbd5e1; background: #f8fafc; color: #64748b; cursor: pointer; flex-shrink: 0; transition: all 0.15s ease;"
                 onmouseover="this.style.borderColor='#ea580c'; this.style.color='#ea580c'; this.style.background='#fff7ed';"
                 onmouseout="this.style.borderColor='#cbd5e1'; this.style.color='#64748b'; this.style.background='#f8fafc';"
                 title="${escapeHtml(t.markConsumedBtn || "Markeer als verbruikt")}"
                 aria-label="${escapeHtml(t.markConsumedBtn || "Markeer als verbruikt")}">
                 <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                   <circle cx="12" cy="12" r="8.5" opacity="0.2"></circle>
                   <polyline points="12 7.5 12 12 15 13.8"></polyline>
                 </svg>
               </button>`
            : `<span
                 style="width: 24px; height: 24px; min-width: 24px; min-height: 24px; display: inline-flex; align-items: center; justify-content: center; border-radius: 9999px; background: #ea580c; color: #ffffff; flex-shrink: 0;"
                 title="${escapeHtml(t.consumedLabel || "Verbruikt")}"
                 aria-label="${escapeHtml(t.consumedLabel || "Verbruikt")}">
                 <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
                   <polyline points="20 6 9 17 4 12"></polyline>
                 </svg>
               </span>`;

          return `
            <div class="flex items-start justify-between gap-2.5 py-2.5 border-t border-slate-100">
              <div class="flex items-start gap-2.5 min-w-0 flex-1">
                ${statusBtn}
                <div class="min-w-0 flex-1">
                  <div class="text-xs leading-snug break-words">
                    <span class="font-bold text-slate-900">${escapeHtml(String(item?.name || ""))}</span>
                    <span class="text-slate-400 font-medium ml-1 whitespace-nowrap">${qtyText}</span>
                  </div>
                  <div class="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                    ${formatFuelMacrosLine(item, "meal")}
                  </div>
                </div>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <span class="text-xs font-bold text-slate-800 tabular-nums whitespace-nowrap">${fmtInt(item?.kcal || 0)} kcal</span>
                <button type="button" onclick="removeMealItem(${idx}, ${itemIdx})"
                  class="w-6 h-6 rounded-lg text-slate-300 hover:text-rose-500 hover:bg-rose-50 flex items-center justify-center text-xs transition"
                  title="Verwijderen">✕</button>
              </div>
            </div>
          `;
        }).join("");

    return `
      <section class="bg-white rounded-3xl p-4 card-shadow border border-slate-100">
        <div class="flex items-center justify-between gap-2 mb-2">
          <div class="meal-slot-title-row">
            <h3 class="font-extrabold text-slate-900 text-sm">${escapeHtml(String(slotName || ""))}</h3>
            ${mealTotalsHtml}
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" onclick="saveMealSlotAsFavorite(${idx})"
              class="w-7 h-7 rounded-lg border border-slate-200 hover:bg-amber-50 hover:border-amber-200 text-slate-500 hover:text-amber-600 flex items-center justify-center text-xs transition"
              title="${escapeHtml(t.saveAsFavoriteBtn || "Favoriet")}" aria-label="${escapeHtml(t.saveAsFavoriteBtn || "Favoriet")}">☆</button>
            <button type="button" onclick="openAddFoodModal(${idx})"
              class="w-7 h-7 rounded-lg border border-slate-200 hover:bg-teal-50 hover:border-teal-200 text-slate-700 hover:text-teal-700 flex items-center justify-center text-sm font-bold transition"
              title="${escapeHtml(t.addFoodBtn || "Toevoegen")}" aria-label="Toevoegen">+</button>
          </div>
        </div>
        <div>${itemsHtml}</div>
      </section>
    `;
  }).join("");
}

window.changeDayMacroProfile = async function (profId) {
  const day = getDayRecord(selectedDate);
  day.profileId = profId;
  await saveUserData(false);
  if (typeof renderAllViews === "function") renderAllViews();
  else { renderDiaryTab(); renderDashboardTab?.(); }
};

window.adjustWater = async function (delta) {
  if (!shouldTrackWater()) return;
  const day = getDayRecord(selectedDate);
  day.waterMl = Math.max(0, Number(day.waterMl || 0) + Number(delta || 0));
  await saveUserData(false);
  if (typeof renderAllViews === "function") renderAllViews();
  else { renderDiaryTab(); renderDashboardTab?.(); }
};

window.markMealItemConsumed = async function (slotIdx, itemIdx) {
  try {
    const rawDate =
      (typeof selectedDate !== "undefined" && selectedDate) ||
      window.currentDate ||
      new Date().toISOString().slice(0, 10);
    const dateKey =
      typeof resolveDiaryDateKey === "function" ? resolveDiaryDateKey(rawDate) : rawDate;

    const ud =
      (typeof getSafeUserData === "function" && getSafeUserData()) ||
      (typeof userData !== "undefined" && userData) ||
      window.userData ||
      null;

    const dayRec =
      (typeof getDayRecord === "function" && getDayRecord(dateKey)) ||
      ud?.days?.[dateKey] ||
      null;

    const slotKey = String(slotIdx);
    const items = dayRec?.meals?.[slotKey];
    if (!Array.isArray(items) || !items[itemIdx]) {
      console.warn("markMealItemConsumed: geen item gevonden voor", { dateKey, slotKey, itemIdx, hasDayRec: Boolean(dayRec) });
      return;
    }

    const item = items[itemIdx];
    const wasPlanned = item.status === "planned" || item.planned === true;
    if (!wasPlanned) return;

    let deductedMealPrepStock = false;
    if (
      item.stockCollection === "mealprepStock" &&
      item.sourceStockId &&
      !item.deductedFromStock
    ) {
      const qty = Math.max(0.01, Number(item.portions) || 1);
      await changeMealPrepStockPortions(
        item.sourceStockId,
        -qty,
        item.stockAllocationSnapshot
      );
      item.deductedFromStock = true;
      deductedMealPrepStock = true;
    }

    item.status = "consumed";
    item.planned = false;
    item.consumedAt = new Date().toISOString();

    if (item.source === "stock" && item.sourceBatchId && !item._stockDeducted) {
      const batches = Array.isArray(window.stockBatches) ? window.stockBatches : [];
      let bIdx = batches.findIndex((b) => b && String(b.id) === String(item.sourceBatchId));

      // Fallback als batch-id niet meer exact matcht (bijv. na herladen/samenvoegen)
      if (bIdx < 0 && (item.refId || item.productKey)) {
        bIdx = batches.findIndex(
          (b) =>
            b &&
            ((item.refId && b.refId === item.refId) ||
              (item.productKey && b.productKey === item.productKey)) &&
            (!item.location || b.location === item.location)
        );
      }

      const qty = Math.max(0.01, Number(item.portions ?? item.servings) || 1);

      if (bIdx >= 0) {
        const batch = batches[bIdx];
        const remaining = Math.max(0, Number(((Number(batch.portions) || 0) - qty).toFixed(2)));
        batch.portions = remaining;
        item._stockDeducted = true;

        if (remaining <= 0) {
          batches.splice(bIdx, 1);
          if (typeof deleteStockBatchFromFirestore === "function") {
            try { await deleteStockBatchFromFirestore(batch.id); } catch (e) { console.warn(e); }
          }
        } else if (typeof saveStockBatchToFirestore === "function") {
          try { await saveStockBatchToFirestore(batch); } catch (e) { console.warn(e); }
        }
      } else {
        console.warn("markMealItemConsumed: batch niet gevonden in window.stockBatches", {
          sourceBatchId: item.sourceBatchId,
          batches: batches.map((b) => b.id),
        });
      }

      if (ud && Array.isArray(ud.stockBatches)) {
        ud.stockBatches = batches.slice();
      }
    }

    if (typeof saveUserData === "function") {
      const saved = await saveUserData(false);
      if (saved === false && deductedMealPrepStock) {
        const qty = Math.max(0.01, Number(item.portions) || 1);
        item.status = "planned";
        item.planned = true;
        item.deductedFromStock = false;
        delete item.consumedAt;
        await changeMealPrepStockPortions(
          item.sourceStockId,
          qty,
          item.stockAllocationSnapshot
        );
        showToast(
          currentLang === "en" ? "Meal could not be saved." : "Maaltijd kon niet worden opgeslagen.",
          "bg-rose-600"
        );
        return;
      }
    } else if (typeof saveUserDataLocal === "function") {
      saveUserDataLocal();
    }

    if (typeof renderAllViews === "function") renderAllViews();
    if (typeof renderDiaryTab === "function") renderDiaryTab();
    if (typeof renderInventoryTab === "function") renderInventoryTab();
  } catch (err) {
    console.error("markMealItemConsumed failed:", err);
    showToast(
      currentLang === "en" ? "Mealprep stock could not be updated." : "Mealprepvoorraad kon niet worden bijgewerkt.",
      "bg-rose-600"
    );
  }
};

window.removeMealItem = async function (slotIdx, itemIdx) {
  try {
  const day = getDayRecord(selectedDate);
  day.meals = (day.meals && typeof day.meals === "object") ? day.meals : {};
  const arr = Array.isArray(day.meals[String(slotIdx)]) ? day.meals[String(slotIdx)] : [];
  const removed = arr[itemIdx];
  if (!removed) return;

  let restoredMealPrepStock = false;
  if (removed && removed.deductedFromStock) {
    if (removed.stockCollection === "mealprepStock" && removed.sourceStockId) {
      await changeMealPrepStockPortions(
        removed.sourceStockId,
        Number(removed.portions) || 1,
        removed.stockAllocationSnapshot
      );
      restoredMealPrepStock = true;
      showToast(I18N[currentLang].toastStockRestored, "bg-teal-600");
    } else if (removed.productId && removed.grams) {
      userData.fridge = Array.isArray(userData?.fridge) ? userData.fridge : [];
      const loc = removed.deductedLocation || "fridge";
      const existing = userData.fridge.find(f => f.kind !== "mealprep" && f.productId === removed.productId && f.location === loc);
      if (existing) {
        existing.grams = Number(existing.grams || 0) + Number(removed.grams);
      } else {
        userData.fridge.push({
          id: Date.now().toString(),
          kind: "product",
          productId: removed.productId,
          name: removed.name,
          grams: Number(removed.grams),
          location: loc
        });
      }
      showToast(I18N[currentLang].toastStockRestored, "bg-teal-600");
    }
  }

  arr.splice(itemIdx, 1);
  day.meals[String(slotIdx)] = arr;
  const saved = await saveUserData(false);
  if (saved === false && restoredMealPrepStock) {
    arr.splice(itemIdx, 0, removed);
    try {
      await changeMealPrepStockPortions(
        removed.sourceStockId,
        -(Number(removed.portions) || 1),
        removed.stockAllocationSnapshot
      );
    } catch (err) {
      console.error("Mealprepvoorraad kon niet worden teruggezet na verwijderfout:", err);
    }
    showToast(
      currentLang === "en" ? "Meal could not be removed." : "Maaltijd kon niet worden verwijderd.",
      "bg-rose-600"
    );
    return;
  }
  if (typeof renderAllViews === "function") renderAllViews();
  else { renderDiaryTab(); renderDashboardTab?.(); }
  } catch (err) {
    console.error("removeMealItem failed:", err);
    showToast(
      currentLang === "en" ? "Meal could not be removed." : "Maaltijd kon niet worden verwijderd.",
      "bg-rose-600"
    );
  }
};

// ==================== 11. ADD FOOD / MEAL PREP TO DIARY ====================
function suggestMealSlotIndexByTime() {
  const hour = new Date().getHours();
  const slots = userData.mealSlots || [];
  const findMatchingIdx = (keywords) => slots.findIndex(s => keywords.some(k => s.toLowerCase().includes(k)));

  let candidate = -1;
  if (hour >= 5 && hour < 10) candidate = findMatchingIdx(["breakfast", "ontbijt"]);
  else if (hour >= 10 && hour < 12) candidate = findMatchingIdx(["morning", "voormiddag"]);
  else if (hour >= 12 && hour < 14) candidate = findMatchingIdx(["lunch", "middag"]);
  else if (hour >= 14 && hour < 17) candidate = findMatchingIdx(["afternoon", "namiddag", "tussendoor"]);
  else if (hour >= 17 && hour < 20) candidate = findMatchingIdx(["dinner", "avondeten", "diner"]);
  else candidate = findMatchingIdx(["evening", "avond", "snack"]);

  if (candidate >= 0) return candidate;
  const ratio = Math.min(0.99, Math.max(0, (hour - 6) / 16));
  return Math.min(slots.length - 1, Math.floor(ratio * slots.length));
}

window.openAddFoodModal = function (slotIdx) {
  const mealSlots = Array.isArray(userData?.mealSlots) && userData.mealSlots.length > 0
    ? userData.mealSlots
    : ["Ontbijt", "Lunch", "Diner", "Snacks"];

  const suggestedIdx = typeof suggestMealSlotIndexByTime === "function"
    ? suggestMealSlotIndexByTime()
    : 0;
  const resolvedIdx = (slotIdx === null || slotIdx === undefined || Number.isNaN(Number(slotIdx)))
    ? Number(suggestedIdx || 0)
    : Number(slotIdx);

  activeMealSlotIndex = Math.max(0, Math.min(mealSlots.length - 1, resolvedIdx));
  selectedFoodForMeal = null;

  const slotSelect = document.getElementById("addFoodMealSlotSelect");
  if (slotSelect) {
    slotSelect.innerHTML = mealSlots.map((name, i) =>
      `<option value="${i}" ${i === activeMealSlotIndex ? "selected" : ""}>${escapeHtml(String(name ?? ""))}</option>`
    ).join("");
  }

  const t = (typeof I18N !== "undefined" && I18N?.[currentLang]) ? I18N[currentLang] : (I18N?.nl || {});
  const btnFav = document.getElementById("btnSourceFavorites");
  if (btnFav && t.sourceFavoritesTab) btnFav.textContent = String(t.sourceFavoritesTab);

  document.getElementById("selectedFoodBox")?.classList.add("hidden");
  const searchEl = document.getElementById("mealFoodSearch");
  if (searchEl) searchEl.value = "";

  if (typeof populateCategoryDropdowns === "function") populateCategoryDropdowns();
  if (typeof setAddFoodSource === "function") setAddFoodSource("products");
  document.getElementById("addFoodModal")?.classList.remove("hidden");
};

window.setAddFoodSource = function (mode) {
  addFoodSourceMode = mode;
  selectedFoodForMeal = null;
  document.getElementById("selectedFoodBox")?.classList.add("hidden");

  const prodBtn = document.getElementById("btnSourceProducts");
  const prepBtn = document.getElementById("btnSourceMealPreps");
  const favBtn = document.getElementById("btnSourceFavorites");

  if (prodBtn) prodBtn.className = mode === "products"
    ? "py-2 rounded-xl text-xs font-extrabold bg-white text-teal-700 shadow-2xs"
    : "py-2 rounded-xl text-xs font-bold text-slate-600";

  if (prepBtn) prepBtn.className = mode === "mealpreps"
    ? "py-2 rounded-xl text-xs font-extrabold bg-white text-amber-700 shadow-2xs"
    : "py-2 rounded-xl text-xs font-bold text-slate-600";

  if (favBtn) favBtn.className = mode === "favorites"
    ? "py-2 rounded-xl text-xs font-extrabold bg-white text-amber-700 shadow-2xs"
    : "py-2 rounded-xl text-xs font-bold text-slate-600";

  document.getElementById("productFilterBar")?.classList.toggle("hidden", mode !== "products");
  renderMealFoodPicker();
};

window.renderMealFoodPicker = function () {
  const t = I18N[currentLang];
  const listEl = document.getElementById("mealFoodPickerList");
  if (!listEl) return;

  if (addFoodSourceMode === "favorites") {
    if (typeof renderFavoritesPickerList === "function") {
      renderFavoritesPickerList();
    }
    return;
  }

  if (addFoodSourceMode === "mealpreps") {
    const availableStock = (Array.isArray(window.mealprepStock) ? window.mealprepStock : [])
      .filter(stock => Number(stock.portions) > 0)
      .slice()
      .sort((a, b) => String(a.expiryDate || "9999-12-31").localeCompare(String(b.expiryDate || "9999-12-31")));
    if (availableStock.length === 0) {
      listEl.innerHTML = `<p class="text-xs text-slate-400 italic py-6 text-center">${t.emptyMealPrepStock}</p>`;
      return;
    }
    listEl.innerHTML = availableStock.map(stock => {
      const loc = stock.locationName || STOCK_LOCATION_NAMES[stock.locationId] || stock.locationId || "Voorraad";
      const macros = normalizeMacroValues(stock.macrosPerServing);
      const stockId = escapeHtml(String(stock.id));
      return `
        <button onclick="selectMealPrepForDiary('${stockId}')" class="w-full text-left p-3 rounded-2xl border border-amber-200/80 hover:border-amber-400 bg-amber-50/50 transition flex items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="font-extrabold text-xs text-slate-900 truncate">🍱 ${escapeHtml(stock.title || "Mealprep")}</div>
            <div class="text-[11px] text-slate-600">${escapeHtml(loc)} · ${Number(stock.portions)} ${t.portionsUnit} · ${Math.round(macros.kcal)} kcal / portie</div>
            <div class="text-[10px] text-slate-500">${escapeHtml(stock.productionDate || "-")} · ${escapeHtml(stock.expiryDate || "-")}</div>
          </div>
          <span class="text-xs font-extrabold text-teal-700">+</span>
        </button>
      `;
    }).join("");
    return;
  }

  const q = (document.getElementById("mealFoodSearch")?.value || "").toLowerCase().trim();
  const cat = document.getElementById("mealFoodCatFilter")?.value || "";
  const list = Array.from(productsMap.values()).filter(p => {
    const matchQ = !q || p.name.toLowerCase().includes(q);
    const matchC = !cat || p.category === cat;
    return matchQ && matchC;
  }).slice(0, 70);

  listEl.innerHTML = list.map(p => `
    <button onclick="selectProductForMeal('${p.id}')" class="w-full text-left p-3 rounded-2xl border border-slate-100 hover:border-teal-300 bg-slate-50/70 hover:bg-teal-50/50 transition flex items-center justify-between gap-2">
      <div class="min-w-0">
        <div class="font-bold text-xs text-slate-900 truncate">${escapeHtml(p.name)}</div>
        <div class="text-[11px] text-slate-500">${getCategoryLabel(p.category, currentLang)} • ${p.kcal} kcal / 100g • P ${p.protein}g</div>
      </div>
      <span class="text-xs font-extrabold text-teal-600">+</span>
    </button>
  `).join("");
};

function populateStockLocationDropdown(isPrep, itemId) {
  const t = I18N[currentLang];
  const sel = document.getElementById("deductFromLocationSelect");
  const checkEl = document.getElementById("deductFromFridgeCheck");
  if (!sel || !checkEl) return;

  let fridgeAvail = 0;
  let freezerAvail = 0;
  let pantryAvail = 0;

  fridgeAvail = userData.fridge
    .filter(item => item.kind !== "mealprep" && item.productId === itemId && item.location === "fridge")
    .reduce((sum, item) => sum + Number(item.grams || 0), 0);
  freezerAvail = userData.fridge
    .filter(item => item.kind !== "mealprep" && item.productId === itemId && item.location === "freezer")
    .reduce((sum, item) => sum + Number(item.grams || 0), 0);
  pantryAvail = userData.fridge
    .filter(item => item.kind !== "mealprep" && item.productId === itemId && item.location === "pantry")
    .reduce((sum, item) => sum + Number(item.grams || 0), 0);

  const unitStr = `${t.portionsUnit}`;
  sel.innerHTML = `
    <option value="fridge">${t.stockOptionFridge.replace("{0}", fridgeAvail + "g")}</option>
    <option value="freezer">${t.stockOptionFreezer.replace("{0}", freezerAvail + "g")}</option>
    <option value="pantry">${t.stockOptionPantry.replace("{0}", pantryAvail + "g")}</option>
  `;

  if (fridgeAvail > 0) {
    sel.value = "fridge";
    checkEl.checked = true;
  } else if (freezerAvail > 0) {
    sel.value = "freezer";
    checkEl.checked = true;
  } else if (pantryAvail > 0) {
    sel.value = "pantry";
    checkEl.checked = true;
  } else {
    sel.value = "fridge";
    checkEl.checked = false;
  }
  toggleStockSourceSelector();
}

window.toggleStockSourceSelector = function () {
  const checked = document.getElementById("deductFromFridgeCheck")?.checked;
  document.getElementById("stockSourceSelectorRow")?.classList.toggle("hidden", !checked);
};

window.selectProductForMeal = function (prodId) {
  const p = productsMap.get(prodId);
  if (!p) return;
  selectedFoodForMeal = { kind: "product", data: p };
  document.getElementById("selectedFoodBox")?.classList.remove("hidden");
  const stockCheckbox = document.getElementById("deductFromFridgeCheck");
  if (stockCheckbox) {
    stockCheckbox.disabled = false;
    stockCheckbox.closest("label")?.classList.remove("hidden");
  }
  document.getElementById("selectedFoodName").textContent = p.name;
  document.getElementById("lblGramsInput").textContent = I18N[currentLang].gramsLabel;
  const qtyInput = document.getElementById("foodGramsInput");
  qtyInput.value = 100;
  qtyInput.step = "1";
  populateStockLocationDropdown(false, prodId);
  updateSelectedFoodPreview();
};

window.selectMealPrepForDiary = function (stockId) {
  const stock = (Array.isArray(window.mealprepStock) ? window.mealprepStock : [])
    .find(item => String(item.id) === String(stockId));
  if (!stock) return;
  selectedFoodForMeal = { kind: "mealprepStock", data: stock };
  document.getElementById("selectedFoodBox")?.classList.remove("hidden");
  const stockCheckbox = document.getElementById("deductFromFridgeCheck");
  if (stockCheckbox) {
    stockCheckbox.checked = true;
    stockCheckbox.disabled = true;
    stockCheckbox.closest("label")?.classList.add("hidden");
  }
  document.getElementById("selectedFoodName").textContent = `🍱 ${stock.title || "Mealprep"} · ${stock.locationName || stock.locationId}`;
  document.getElementById("lblGramsInput").textContent = I18N[currentLang].portionsLabel;
  const qtyInput = document.getElementById("foodGramsInput");
  qtyInput.value = 1;
  qtyInput.max = Number(stock.portions) || 1;
  qtyInput.step = "0.5";
  document.getElementById("stockSourceSelectorRow")?.classList.add("hidden");
  updateSelectedFoodPreview();
};

window.updateSelectedFoodPreview = function () {
  if (!selectedFoodForMeal) return;
  const qty = Math.max(0.1, Number(document.getElementById("foodGramsInput")?.value || 1));
  if (selectedFoodForMeal.kind === "mealprepStock") {
    const mp = selectedFoodForMeal.data;
    const macros = normalizeMacroValues(mp.macrosPerServing);
    document.getElementById("selectedFoodPreviewMacros").textContent =
      `${Math.round(macros.kcal * qty)} kcal • P ${(macros.protein * qty).toFixed(1)}g`;
  } else {
    const factor = qty / 100;
    const p = selectedFoodForMeal.data;
    document.getElementById("selectedFoodPreviewMacros").textContent =
      `${Math.round(p.kcal * factor)} kcal • P ${(p.protein * factor).toFixed(1)}g`;
  }
};

window.confirmAddFoodToMeal = async function () {
  if (!selectedFoodForMeal) return;
  const qty = Math.max(0.1, Number(document.getElementById("foodGramsInput")?.value || 1));
  const deductStock = !!document.getElementById("deductFromFridgeCheck")?.checked;
  const chosenLocation = document.getElementById("deductFromLocationSelect")?.value || "fridge";
  const status = document.getElementById("mealConsumptionStatus")?.value || "consumed";
  const slotSelVal = document.getElementById("addFoodMealSlotSelect")?.value;
  const targetSlotIdx = slotSelVal !== undefined ? Number(slotSelVal) : activeMealSlotIndex;

  const day = getDayRecord(selectedDate);
  const slotKey = String(targetSlotIdx);
  if (!day.meals[slotKey]) day.meals[slotKey] = [];

  let actuallyDeducted = false;

  if (selectedFoodForMeal.kind === "mealprepStock") {
    const stock = selectedFoodForMeal.data;
    const macros = normalizeMacroValues(stock.macrosPerServing);
    if (qty > Number(stock.portions) + 0.0001) {
      showToast(
        currentLang === "en" ? "Not enough portions at this location." : "Niet genoeg porties op deze locatie.",
        "bg-rose-600"
      );
      return;
    }
    const allocationSnapshot = { ...stock };
    if (status !== "planned") {
      try {
        await changeMealPrepStockPortions(stock.id, -qty, allocationSnapshot);
      } catch (err) {
        console.error("Mealprepvoorraad kon niet worden afgeschreven:", err);
        showToast(
          currentLang === "en" ? "Mealprep stock could not be updated." : "Mealprepvoorraad kon niet worden bijgewerkt.",
          "bg-rose-600"
        );
        return;
      }
      actuallyDeducted = true;
    }
    day.meals[slotKey].push({
      isMealPrep: true,
      stockCollection: "mealprepStock",
      sourceStockId: stock.id,
      sourceBatchId: stock.batchId,
      recipeId: stock.recipeId || null,
      stockAllocationSnapshot: allocationSnapshot,
      name: stock.title || "Mealprep",
      portions: qty,
      status,
      planned: status === "planned",
      deductedFromStock: actuallyDeducted,
      deductedLocation: stock.locationName || stock.locationId,
      location: stock.locationName || stock.locationId,
      productionDate: stock.productionDate || null,
      expiryDate: stock.expiryDate || null,
      kcal: Number((macros.kcal * qty).toFixed(2)),
      protein: Number((macros.protein * qty).toFixed(2)),
      carbs: Number((macros.carbs * qty).toFixed(2)),
      fat: Number((macros.fat * qty).toFixed(2)),
      fiber: Number((macros.fiber * qty).toFixed(2)),
    });
  } else {
    const p = selectedFoodForMeal.data;
    const factor = qty / 100;
    if (deductStock) {
      let remGrams = qty;
      userData.fridge.forEach(f => {
        if (remGrams > 0 && f.kind !== "mealprep" && f.productId === p.id && f.location === chosenLocation) {
          const take = Math.min(Number(f.grams || 0), remGrams);
          f.grams = Math.round(Number(f.grams || 0) - take);
          remGrams -= take;
          if (take > 0) actuallyDeducted = true;
        }
      });
      userData.fridge = userData.fridge.filter(f => (f.kind === "mealprep" ? Number(f.portions) > 0 : Number(f.grams) > 0));
    }

    day.meals[slotKey].push({
      isMealPrep: false,
      productId: p.id,
      name: p.name,
      grams: qty,
      status,
      deductedFromStock: actuallyDeducted,
      deductedLocation: actuallyDeducted ? chosenLocation : null,
      kcal: Number((p.kcal * factor).toFixed(1)),
      protein: Number((p.protein * factor).toFixed(1)),
      carbs: Number((p.carbs * factor).toFixed(1)),
      fat: Number((p.fat * factor).toFixed(1)),
      fiber: Number(((p.fiber || 0) * factor).toFixed(1))
    });
  }

  try {
    const saved = await saveUserData(false);
    if (saved === false) throw new Error("Dagboek kon niet naar Firestore worden opgeslagen.");
  } catch (err) {
    const loggedItem = day.meals[slotKey][day.meals[slotKey].length - 1];
    if (loggedItem?.stockCollection === "mealprepStock") {
      if (loggedItem.deductedFromStock) {
        try {
          await changeMealPrepStockPortions(
            loggedItem.sourceStockId,
            Number(loggedItem.portions) || 1,
            loggedItem.stockAllocationSnapshot
          );
        } catch (restoreErr) {
          console.error("Mealprepvoorraad kon niet worden hersteld na logfout:", restoreErr);
        }
      }
      day.meals[slotKey].pop();
    }
    console.error("Maaltijd kon niet worden opgeslagen:", err);
    showToast(
      currentLang === "en" ? "Meal could not be saved." : "Maaltijd kon niet worden opgeslagen.",
      "bg-rose-600"
    );
    return;
  }
  closeModal("addFoodModal");
  renderAllViews();
};

// ==================== 12. MEAL PREP BUILDER ====================
function formatMealPrepMacros(macros) {
  const amount = key => {
    const value = Number(macros?.[key]) || 0;
    return String(Number(value.toFixed(1)));
  };
  return `${FUEL_ICONS.kcal} ${fmtInt(macros?.kcal)} kcal · ${FUEL_ICONS.fat} ${amount("fat")}g · ${FUEL_ICONS.carbs} ${amount("carbs")}g · ${FUEL_ICONS.fiber} ${amount("fiber")}g · ${FUEL_ICONS.protein} ${amount("protein")}g`;
}

function calculateMealPrepTotals(ingredients) {
  return ingredients.reduce((totals, ingredient) => {
    const macros = normalizeMacroValues(ingredient.macros || ingredient);
    totals.amount += Number(ingredient.amount ?? ingredient.grams) || 0;
    Object.keys(macros).forEach(key => { totals[key] += macros[key]; });
    return totals;
  }, { amount: 0, kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 });
}

function snapshotMealPrepIngredient(ingredient) {
  const productId = String(ingredient?.productId || "");
  const amount = Math.max(0, Number(ingredient?.amount ?? ingredient?.grams) || 0);
  const unit = ingredient?.unit === "ml" ? "ml" : "g";
  const rawProduct = productsMap.get(productId);
  const product = rawProduct ? normalizeProductRecord(rawProduct) : null;
  const macros = ingredient?.macros && typeof ingredient.macros === "object"
    ? normalizeMacroValues(ingredient.macros)
    : Object.fromEntries(
        Object.entries(normalizeMacroValues(product || {}))
          .map(([key, value]) => [key, Number((value * amount / 100).toFixed(2))])
      );
  return {
    productId,
    name: String(ingredient?.name || product?.name || ""),
    amount,
    unit,
    macros,
  };
}

window.openMealPrepBuilderModal = function (recipeId) {
  const t = I18N[currentLang];
  const recipe = getRecipesList().find(item => item.id === String(recipeId));
  if (!recipe) return;
  document.getElementById("editPrepId").value = recipe.id;
  document.getElementById("mealPrepBuilderTitle").textContent = t.createMealPrepTitle;
  document.getElementById("prepMealNameInput").value = recipe.title;
  document.getElementById("prepPortionsCountInput").value = recipe.defaultServings;
  document.getElementById("mealPrepProductionDateInput").value = getTodayIsoDate();
  document.getElementById("prepIngSearch").value = "";
  tempPrepIngredients = recipe.ingredients.map(snapshotMealPrepIngredient);
  const allocationRows = document.getElementById("mealPrepAllocationRows");
  if (allocationRows) allocationRows.innerHTML = "";
  window.addMealPrepAllocationRow({
    locationId: "fridge",
    locationName: currentLang === "en" ? "Fridge" : "Koelkast",
    portions: recipe.defaultServings,
  });
  renderPrepIngSearchResults();
  renderPrepBuilderIngredients();
  document.getElementById("mealPrepBuilderModal")?.classList.remove("hidden");
};

window.onPrepPortionsChanged = function () {
  renderPrepBuilderIngredients();
  updateMealPrepAllocationSummary();
};

window.renderPrepIngSearchResults = function () {
  const q = (document.getElementById("prepIngSearch")?.value || "").toLowerCase().trim();
  const box = document.getElementById("prepIngSearchResults");
  if (!box) return;
  if (!q) {
    box.innerHTML = "";
    return;
  }
  const matches = Array.from(productsMap.values())
    .filter(p => p.name.toLowerCase().includes(q))
    .slice(0, 12);

  box.innerHTML = matches.map(p => `
    <button onclick="addIngredientToPrepBuilder('${escapeHtml(p.id)}')" class="w-full text-left px-2.5 py-1.5 rounded-lg bg-white hover:bg-amber-50 border border-slate-100 text-xs flex justify-between items-center">
      <span class="font-bold text-slate-800 truncate">${escapeHtml(p.name)}</span>
      <span class="text-amber-700 font-extrabold shrink-0 ml-2">+ ${Number(p.macros?.kcal ?? p.kcal) || 0} kcal / 100g</span>
    </button>
  `).join("");
};

window.addIngredientToPrepBuilder = function (prodId) {
  const p = productsMap.get(prodId);
  if (!p) return;
  tempPrepIngredients.push(snapshotMealPrepIngredient({
    productId: p.id,
    name: p.name,
    amount: 100,
    unit: "g",
  }));
  const prepIngSearch = document.getElementById("prepIngSearch");
  if (prepIngSearch) prepIngSearch.value = "";
  const prepIngSearchResults = document.getElementById("prepIngSearchResults");
  if (prepIngSearchResults) prepIngSearchResults.innerHTML = "";
  renderPrepBuilderIngredients();
};

window.updatePrepIngredientAmount = function (idx, newAmount, newUnit) {
  const item = tempPrepIngredients[idx];
  if (!item) return;
  const amount = Math.max(0, Number(newAmount) || 0);
  const oldAmount = Number(item.amount) || 0;
  const product = productsMap.get(item.productId);
  if (product) {
    const normalizedProduct = normalizeProductRecord(product);
    item.macros = Object.fromEntries(
      Object.entries(normalizeMacroValues(normalizedProduct))
        .map(([key, value]) => [key, Number((value * amount / 100).toFixed(2))])
    );
  } else {
    const ratio = oldAmount > 0 ? amount / oldAmount : 0;
    item.macros = Object.fromEntries(
      Object.entries(normalizeMacroValues(item.macros))
        .map(([key, value]) => [key, Number((value * ratio).toFixed(2))])
    );
  }
  item.amount = amount;
  item.unit = newUnit === "ml" ? "ml" : "g";
  renderPrepBuilderIngredients();
};

window.updatePrepIngredientGrams = function (idx, amount) {
  window.updatePrepIngredientAmount(idx, amount, "g");
};

window.removePrepIngredient = function (idx) {
  tempPrepIngredients.splice(idx, 1);
  renderPrepBuilderIngredients();
};

function renderPrepBuilderIngredients() {
  const t = I18N[currentLang];
  const listEl = document.getElementById("prepBuilderIngredientsList");
  if (!listEl) return;

  listEl.innerHTML = tempPrepIngredients.map((ing, idx) => {
    const macros = normalizeMacroValues(ing.macros);
    return `
      <div class="flex items-center justify-between gap-2 bg-slate-50 p-2.5 rounded-xl border border-slate-200 text-xs">
        <div class="min-w-0 flex-1">
          <div class="font-bold text-slate-800 truncate">${escapeHtml(ing.name)}</div>
          <div class="text-[11px] text-slate-500">${formatMealPrepMacros(macros)}</div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <input type="number" value="${ing.amount}" min="0" step="0.1" onchange="updatePrepIngredientAmount(${idx}, this.value, this.nextElementSibling.value)" class="w-20 px-2 py-1 rounded-lg bg-white border border-slate-300 text-xs font-extrabold text-center" />
          <select onchange="updatePrepIngredientAmount(${idx}, this.previousElementSibling.value, this.value)" class="px-1 py-1 rounded-lg bg-white border border-slate-300 text-xs font-bold">
            <option value="g" ${ing.unit === "g" ? "selected" : ""}>g</option>
            <option value="ml" ${ing.unit === "ml" ? "selected" : ""}>ml</option>
          </select>
          <button type="button" onclick="removePrepIngredient(${idx})" class="text-rose-500 font-bold px-1">✕</button>
        </div>
      </div>
    `;
  }).join("");

  const batchTotals = calculateMealPrepTotals(tempPrepIngredients);
  const portions = Math.max(0.25, Number(document.getElementById("prepPortionsCountInput")?.value || 1));
  const perPortion = {
    totalGrams: Math.round(batchTotals.amount / portions),
    kcal: Number((batchTotals.kcal / portions).toFixed(1)),
    protein: Number((batchTotals.protein / portions).toFixed(1)),
    carbs: Number((batchTotals.carbs / portions).toFixed(1)),
    fat: Number((batchTotals.fat / portions).toFixed(1)),
    fiber: Number((batchTotals.fiber / portions).toFixed(1))
  };

  const prepTotalWeightEl = document.getElementById("lblPrepTotalWeight");
  if (prepTotalWeightEl) prepTotalWeightEl.textContent = `${Math.round(batchTotals.amount)}g (${t.prepTotalBatchMacroTitle})`;
  const prepTotalMacrosTitleEl = document.getElementById("lblPrepTotalMacrosTitle");
  if (prepTotalMacrosTitleEl) prepTotalMacrosTitleEl.textContent = t.prepPerPortionMacroTitle;
  const perPortionWeightEl = document.getElementById("lblPrepPerPortionWeight");
  if (perPortionWeightEl) perPortionWeightEl.textContent = `${perPortion.totalGrams}g / ${t.portionsUnit.replace(/s$/, "")}`;
  const macroSummaryEl = document.getElementById("prepBuilderMacroSummary");
  if (macroSummaryEl) {
    macroSummaryEl.textContent = formatMealPrepMacros(perPortion);
  }
  const batchSummaryEl = document.getElementById("prepBuilderBatchSummary");
  if (batchSummaryEl) {
    batchSummaryEl.textContent =
      portions > 1
        ? `${t.prepTotalBatchMacroTitle} (${portions}x): ${formatMealPrepMacros(batchTotals)}`
        : "";
  }
}

function mealPrepLocationId(locationName) {
  const normalized = String(locationName || "").trim().toLowerCase();
  if (["fridge", "koelkast"].includes(normalized)) return "fridge";
  if (["freezer", "diepvries", "vriezer"].includes(normalized)) return "freezer";
  if (["pantry", "voorraadkast"].includes(normalized)) return "pantry";
  return `custom_${migrationDocPart(normalized)}`;
}

function getMealPrepLocationOptions() {
  const t = I18N[currentLang];
  return [
    { id: "fridge", name: t.locFridge },
    { id: "freezer", name: t.locFreezer },
    { id: "pantry", name: t.locPantry },
  ];
}

window.addMealPrepAllocationRow = function (allocation = {}) {
  const wrap = document.getElementById("mealPrepAllocationRows");
  if (!wrap) return;
  const locations = getMealPrepLocationOptions();
  const selectedLocationId = locations.some(location => location.id === allocation.locationId)
    ? allocation.locationId
    : "fridge";
  const row = document.createElement("div");
  row.className = "mealprep-allocation-row grid grid-cols-1 sm:grid-cols-[1.3fr_0.8fr_1fr_auto] gap-2 items-end rounded-xl border border-slate-200 bg-white p-2.5";
  row.innerHTML = `
    <label class="text-[10px] font-bold text-slate-600">
      ${currentLang === "en" ? "Location" : "Locatie"}
      <select class="mealprep-location mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-200 text-xs font-bold" required>
        ${locations.map(location => `<option value="${location.id}" ${location.id === selectedLocationId ? "selected" : ""}>${escapeHtml(location.name)}</option>`).join("")}
      </select>
    </label>
    <label class="text-[10px] font-bold text-slate-600">
      ${currentLang === "en" ? "Portions" : "Porties"}
      <input class="mealprep-allocation-portions mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-200 text-xs font-bold" type="number" min="0" step="0.25" value="${Number(allocation.portions) || 0}" oninput="updateMealPrepAllocationSummary()" />
    </label>
    <label class="text-[10px] font-bold text-slate-600">
      ${currentLang === "en" ? "Best before" : "THT-datum"}
      <input class="mealprep-allocation-expiry mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-200 text-xs font-bold" type="date" value="${escapeHtml(allocation.expiryDate || "")}" />
    </label>
    <button type="button" onclick="this.closest('.mealprep-allocation-row').remove(); updateMealPrepAllocationSummary()" class="w-8 h-8 rounded-lg border border-slate-200 text-rose-500 font-bold">✕</button>
  `;
  wrap.appendChild(row);
  updateMealPrepAllocationSummary();
};

window.updateMealPrepAllocationSummary = function () {
  const total = Math.max(0, Number(document.getElementById("prepPortionsCountInput")?.value) || 0);
  const allocated = Array.from(document.querySelectorAll("#mealPrepAllocationRows .mealprep-allocation-row"))
    .reduce((sum, row) => sum + Math.max(0, Number(row.querySelector(".mealprep-allocation-portions")?.value) || 0), 0);
  const summary = document.getElementById("mealPrepAllocationSummary");
  if (!summary) return;
  const exceeds = allocated > total + 0.0001;
  summary.className = exceeds
    ? "text-xs font-extrabold text-rose-700 tabular-nums"
    : "text-xs font-extrabold text-slate-700 tabular-nums";
  summary.textContent = `${allocated} / ${total} ${I18N[currentLang].portionsUnit}`;
};

window.saveMealPrepBatch = async function () {
  try {
    const recipeId = String(document.getElementById("editPrepId")?.value || "");
    const recipe = getRecipesList().find(item => item.id === recipeId);
    const title = String(document.getElementById("prepMealNameInput")?.value || "").trim();
    const portionsTotal = Math.max(0, Number(document.getElementById("prepPortionsCountInput")?.value) || 0);
    const productionDate = document.getElementById("mealPrepProductionDateInput")?.value || "";
    const ingredients = tempPrepIngredients
      .map(snapshotMealPrepIngredient)
      .filter(ingredient => ingredient.amount > 0);
    const totals = calculateMealPrepTotals(ingredients);
    const macrosPerServing = Object.fromEntries(
      ["kcal", "protein", "carbs", "fat", "fiber"]
        .map(key => [key, Number((totals[key] / Math.max(portionsTotal, 0.01)).toFixed(2))])
    );
    const macrosTotal = Object.fromEntries(
      ["kcal", "protein", "carbs", "fat", "fiber"]
        .map(key => [key, Number(totals[key].toFixed(2))])
    );
    const allocationRows = Array.from(document.querySelectorAll("#mealPrepAllocationRows .mealprep-allocation-row"));
    const locationOptions = getMealPrepLocationOptions();
    const allocations = allocationRows
      .map((row, index) => {
        const selectedLocation = locationOptions.find(
          location => location.id === row.querySelector(".mealprep-location")?.value
        );
        const locationId = selectedLocation?.id || "";
        const locationName = selectedLocation?.name || "";
        const portions = Math.max(0, Number(row.querySelector(".mealprep-allocation-portions")?.value) || 0);
        if (!locationId || portions <= 0) return null;
        return {
          id: `mealprep_stock_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 6)}`,
          batchId: "",
          recipeId,
          title,
          portions,
          locationId,
          locationName,
          productionDate,
          expiryDate: row.querySelector(".mealprep-allocation-expiry")?.value || null,
          macrosPerServing,
        };
      })
      .filter(Boolean);
    const allocatedPortions = allocations.reduce((sum, allocation) => sum + allocation.portions, 0);

    if (!recipe || !title || ingredients.length === 0 || portionsTotal <= 0 || !productionDate || allocations.length === 0) {
      showToast(
        currentLang === "en"
          ? "Complete the recipe, portions, production date, and at least one stock location."
          : "Vul het recept, aantal porties, productiedatum en minstens één voorraadlocatie in.",
        "bg-rose-600"
      );
      return;
    }
    if (allocatedPortions > portionsTotal + 0.0001) {
      showToast(
        currentLang === "en"
          ? "Allocated portions cannot exceed the prepared batch."
          : "De verdeelde porties mogen niet groter zijn dan de bereide batch.",
        "bg-rose-600"
      );
      return;
    }

    const uid = getActiveFirebaseUid();
    const batchId = `mealprep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const batchRecord = {
      id: batchId,
      recipeId: recipe.id,
      title,
      ingredients,
      portionsTotal,
      macrosTotal,
      macrosPerServing,
      productionDate,
      ownerId: uid,
      createdAt: new Date().toISOString(),
    };
    allocations.forEach(allocation => { allocation.batchId = batchId; });
    await saveMealPrepBatchToFirestore(batchRecord, allocations);
    window.mealprepBatches.push(batchRecord);
    window.mealprepStock.push(...allocations);
    closeModal("mealPrepBuilderModal");
    renderInventoryTab();
    renderDashboardTab();
    showToast(
      currentLang === "en" ? "Mealprep saved to your stock." : "Mealprep opgeslagen in je voorraad.",
      "bg-teal-600"
    );
  } catch (err) {
    console.error("saveMealPrepBatch failed:", err);
    showToast(
      currentLang === "en" ? "Mealprep could not be saved." : "Mealprep kon niet worden opgeslagen.",
      "bg-rose-600"
    );
  }
};

function renderFridgeTab() {
  const t = I18N[currentLang];

  const renderLocationBlock = (locKey, containerId, emptyMsg) => {
    const box = document.getElementById(containerId);
    if (!box) return;
    const indexedItems = userData.fridge
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => item.kind !== "mealprep" && (item.location || "fridge") === locKey);

    if (indexedItems.length === 0) {
      box.innerHTML = `<p class="text-xs text-slate-400 italic py-3 text-center">${emptyMsg}</p>`;
      return;
    }

    box.innerHTML = indexedItems.map(({ item, idx }) => {
      const stockText = `${item.grams}g`;
      return `
        <div class="flex items-center justify-between p-3 rounded-2xl bg-slate-50 border border-slate-100 text-xs gap-2">
          <div class="min-w-0 flex-1">
            <div class="font-bold text-slate-900 truncate">${escapeHtml(item.name)}</div>
            <div class="text-[11px] text-slate-500">${getLocationIcon(locKey)} ${getLocationLabel(locKey)} • <strong>${stockText}</strong></div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button onclick="adjustFridgeItem(${idx}, -50)" class="px-2 py-1 rounded-lg bg-white border font-bold">-50g</button>
            <button onclick="adjustFridgeItem(${idx}, 50)" class="px-2 py-1 rounded-lg bg-white border font-bold">+50g</button>
            <button onclick="deleteFridgeItem(${idx})" class="text-rose-500 font-bold px-2">✕</button>
          </div>
        </div>
      `;
    }).join("");

  };

  renderLocationBlock("fridge", "fridgeOnlyList", t.emptyFridgeOnly);
  renderLocationBlock("freezer", "freezerOnlyList", t.emptyFreezerOnly);
  renderLocationBlock("pantry", "pantryOnlyList", t.emptyPantryOnly);
}

window.openAddFridgeModal = function (defaultLoc = "fridge") {
  const sel = document.getElementById("fridgeProductSelect");
  if (sel) {
    const sorted = Array.from(productsMap.values()).sort((a, b) => a.name.localeCompare(b.name));
    sel.innerHTML = sorted.map(p => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join("");
  }
  const locSel = document.getElementById("fridgeLocationSelect");
  if (locSel) locSel.value = defaultLoc || "fridge";
  document.getElementById("addFridgeModal")?.classList.remove("hidden");
};

window.saveFridgeItem = async function () {
  const prodId = document.getElementById("fridgeProductSelect")?.value;
  const p = productsMap.get(prodId);
  if (!p) return;
  const grams = Math.max(1, Number(document.getElementById("fridgeGramsInput")?.value || 100));
  const location = document.getElementById("fridgeLocationSelect")?.value || "fridge";

  userData.fridge.push({ id: Date.now().toString(), kind: "product", productId: p.id, name: p.name, grams, location });
  await saveUserData(false);
  closeModal("addFridgeModal");
  renderFridgeTab();
};

window.adjustFridgeItem = async function (idx, delta) {
  const item = userData.fridge[idx];
  if (!item) return;
  if (item.kind === "mealprep") {
    item.portions = Math.max(0, Number(item.portions || 0) + delta);
    if (item.portions === 0) userData.fridge.splice(idx, 1);
  } else {
    item.grams = Math.max(0, Number(item.grams || 0) + delta);
    if (item.grams === 0) userData.fridge.splice(idx, 1);
  }
  await saveUserData(false);
  renderFridgeTab();
  renderDashboardTab();
};

window.deleteFridgeItem = async function (idx) {
  userData.fridge.splice(idx, 1);
  await saveUserData(false);
  renderFridgeTab();
  renderDashboardTab();
};

// ==================== 13. PRODUCTS DATABASE & EDITOR ====================

function toProductDoc2027(raw = {}, fallbackOwnerId = "") {
  const src = (raw && typeof raw === "object") ? raw : {};
  const m = (src.macros && typeof src.macros === "object") ? src.macros : {};

  const num = (v, d = 0) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
  };

  const rawUnit = String(src.unit || "").toLowerCase();
  const unit = (rawUnit === "ml" || rawUnit === "mg") ? rawUnit : "mg";

  const scope = src.scope === "private" ? "private" : "general";
  const reviewStatus = (src.reviewStatus === "pending_review" || src.reviewStatus === "approved")
    ? src.reviewStatus
    : (scope === "general" ? "pending_review" : "approved");

  const category = typeof normalizeCategory === "function"
    ? normalizeCategory(src.category)
    : (String(src.category || "").trim() || "overig");

  const macros = {
    kcal: num(m.kcal ?? src.kcal, 0),
    fat: num(m.fat ?? src.fat, 0),
    carbs: num(m.carbs ?? src.carbs, 0),
    fiber: num(m.fiber ?? src.fiber, 0),
    protein: num(m.protein ?? src.protein, 0),
  };

  return {
    id: String(src.id || ""),
    name: String(src.name || "").trim(),
    brand: String(src.brand || "").trim(),
    category,
    packageVolume: num(src.packageVolume ?? src.volume ?? src.packSize, 0),
    unitVolume: num(src.unitVolume ?? src.portionSize, 0),
    unit,
    scope,
    ownerId: String(fallbackOwnerId || src.ownerId || ""),
    reviewStatus,
    macros,
    // Tijdelijke compatibiliteit tot alle callers macros.* lezen
    kcal: macros.kcal,
    fat: macros.fat,
    carbs: macros.carbs,
    fiber: macros.fiber,
    protein: macros.protein,
  };
}

function normalizeProductRecord(raw = {}, fallbackOwnerId = "") {
  return toProductDoc2027(raw, fallbackOwnerId);
}

function getCategoryList2027() {
  if (Array.isArray(PRODUCT_CATEGORIES_2027) && PRODUCT_CATEGORIES_2027.length > 0) {
    return PRODUCT_CATEGORIES_2027;
  }
  return [
    { id: "zuivel-eieren", label: "Zuivel & eieren" },
    { id: "vlees", label: "Vlees" },
    { id: "vis", label: "Vis" },
    { id: "groenten", label: "Groenten" },
    { id: "fruit", label: "Fruit" },
    { id: "brood-granen", label: "Brood & granen" },
    {id: "aardappelen", label: "Aardappelen"},
    { id: "pasta-rijst", label: "Pasta & rijst" },
    { id: "vetten-noten-sauzen", label: "Vetten, noten & sauzen" },
    { id: "dranken", label: "Dranken" },
    { id: "snacks-zoet", label: "Snacks & zoet" },
    { id: "gerecht", label: "Gerecht" },
    { id: "overig", label: "Overig" },
  ];
}

function getProductCategoryLabel(catIdOrLabel) {
  const normalized = typeof normalizeCategory === "function"
    ? normalizeCategory(catIdOrLabel)
    : String(catIdOrLabel || "overig");

  const match = getCategoryList2027().find(c => c.id === normalized);
  if (match) {
    if (currentLang === "en" && typeof getCategoryLabel === "function") {
      return getCategoryLabel(normalized, "en");
    }
    return match.label;
  }
  return typeof getCategoryLabel === "function"
    ? getCategoryLabel(normalized, currentLang)
    : "Overig";
}

function populateCategoryDropdowns(selectedEditorCategory = null) {
  const t = (typeof I18N !== "undefined" && I18N?.[currentLang]) ? I18N[currentLang] : (I18N?.nl || {});
  const cats = getCategoryList2027();

  const filterHtml =
    `<option value="">${escapeHtml(t.allCategories || "Alle categorieën")}</option>` +
    cats.map(c => `<option value="${c.id}">${escapeHtml(getProductCategoryLabel(c.id))}</option>`).join("");

  ["productDbCategoryFilter", "mealFoodCatFilter"].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const prev = el.value;
    el.innerHTML = filterHtml;
    if (prev && cats.some(c => c.id === prev)) el.value = prev;
    else el.value = "";
  });

  const baseEditorHtml = cats
    .map(c => `<option value="${c.id}">${escapeHtml(getProductCategoryLabel(c.id))}</option>`)
    .join("");

  const editorSelectHtml =
    baseEditorHtml +
    `<option value="__NEW__">${escapeHtml(t.newCategoryOption || "+ Nieuwe categorie…")}</option>`;

  ["editProdCategorySelect", "scanProdCat"].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;

    const isEditorSelect = id === "editProdCategorySelect";
    const currentTarget = selectedEditorCategory ?? el.value ?? "overig";
    const normalized = currentTarget === "__NEW__" && isEditorSelect
      ? "__NEW__"
      : (typeof normalizeCategory === "function" ? normalizeCategory(currentTarget) : "overig");

    el.innerHTML = isEditorSelect ? editorSelectHtml : baseEditorHtml;
    el.value = normalized;
  });
}

window.renderProductsTab = function () {
  const t = (typeof I18N !== "undefined" && I18N?.[currentLang]) ? I18N[currentLang] : (I18N?.nl || {});
  const listEl = document.getElementById("productsDbList");
  if (!listEl) return;

  populateCategoryDropdowns();

  const q = (document.getElementById("productDbSearch")?.value || "").toLowerCase().trim();
  const rawCat = document.getElementById("productDbCategoryFilter")?.value || "";
  const catFilter = rawCat ? normalizeCategory(rawCat) : "";
  const scopeFilter = document.getElementById("productDbScopeFilter")?.value || "all";

  const allRaw = (typeof productsMap !== "undefined" && productsMap instanceof Map)
    ? Array.from(productsMap.values())
    : (Array.isArray(userData?.products) ? userData.products : []);

  const countEl = document.getElementById("lblProductsCount");
  if (countEl && t.productsCount) {
    countEl.textContent = String(t.productsCount).replace("{0}", String(allRaw.length));
  }

  const normalized = allRaw.map(item => normalizeProductRecord(item));

  const filtered = normalized.filter(p => {
    const matchScope = scopeFilter === "all" || p.scope === scopeFilter;
    const catLabel = getProductCategoryLabel(p.category).toLowerCase();
    const matchQ = !q || `${p.name} ${p.brand} ${p.category} ${catLabel}`.toLowerCase().includes(q);
    const matchC = !catFilter || p.category === catFilter;
    return matchScope && matchQ && matchC;
  });

  if (filtered.length === 0) {
    listEl.innerHTML = `
      <div class="bg-white rounded-3xl p-6 text-center text-xs text-slate-400 border border-slate-100">
        ${escapeHtml(t.noProductsFound || "Geen producten gevonden.")}
      </div>`;
    return;
  }

  listEl.innerHTML = filtered.slice(0, 120).map(p => {
    const scopeBadge = p.scope === "private"
      ? `<span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold shrink-0">🔒 Privé</span>`
      : `<span class="px-2 py-0.5 rounded-full bg-teal-50 text-teal-700 text-[10px] font-bold shrink-0">🌐 Algemeen</span>`;
    const isFavorite = Array.isArray(userData?.favoriteProductIds) && userData.favoriteProductIds.includes(p.id);
    const favoriteLabel = isFavorite
      ? (currentLang === "en" ? "Remove from favorites" : "Verwijder uit favorieten")
      : (currentLang === "en" ? "Add to favorites" : "Toevoegen aan favorieten");

    const catLabel = getProductCategoryLabel(p.category);
    const metaParts = [
      p.brand,
      catLabel,
      p.packageVolume > 0 ? `${fmtInt(p.packageVolume)} ${p.unit}` : "",
    ].filter(Boolean).map(part => escapeHtml(String(part))).join(" · ");

    const unitHint = p.unitVolume > 0
      ? `<span class="text-[10px] text-slate-400 ml-1">(${fmtInt(p.unitVolume)} ${p.unit}/stuk)</span>`
      : "";

    return `
      <article onclick="openProductEditorModal('${escapeHtml(p.id)}')"
        class="bg-white rounded-2xl p-3.5 border border-slate-100 card-shadow cursor-pointer hover:border-teal-200 transition space-y-1.5">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <h3 class="text-sm font-extrabold text-slate-900 truncate">${escapeHtml(p.name)}</h3>
            <p class="text-[11px] text-slate-500 truncate">${metaParts}${unitHint}</p>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" class="fuel-favorite-toggle ${isFavorite ? "is-favorite" : ""}"
              data-product-favorite="${escapeHtml(p.id)}"
              title="${favoriteLabel}" aria-label="${favoriteLabel}" aria-pressed="${isFavorite}">
              ${isFavorite ? "★" : "☆"}
            </button>
            ${scopeBadge}
          </div>
        </div>
        <div class="text-[11px] font-semibold text-slate-700 tabular-nums">
          ${formatFuelMacrosLine(p.macros, "label")}
        </div>
      </article>
    `;
  }).join("");

  listEl.querySelectorAll("[data-product-favorite]").forEach(button => {
    button.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      window.toggleProductFavorite(button.dataset.productFavorite);
    });
  });
};

window.openProductEditorModal = function (productId = null) {
  const defaultScope = userData?.settings?.defaultProductList === "general" ? "general" : "private";
  const raw = (productId && typeof productsMap !== "undefined" && productsMap instanceof Map)
    ? productsMap.get(String(productId))
    : null;
  const p = raw ? normalizeProductRecord(raw) : null;
  const initialCategory = p ? p.category : "overig";

  populateCategoryDropdowns(initialCategory);

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  };

  const titleEl = document.getElementById("productEditorTitle");
  if (titleEl) {
    const t = (typeof I18N !== "undefined" && I18N?.[currentLang]) ? I18N[currentLang] : (I18N?.nl || {});
    titleEl.textContent = p
      ? (t.editProduct || "Product bewerken")
      : (t.newProduct || "Nieuw product");
  }

  setVal("editProductId", p ? p.id : "");
  setVal("prodNameInput", p ? p.name : "");
  setVal("prodBrandInput", p ? p.brand : "");
  setVal("editProdCategorySelect", initialCategory);
  setVal("editProdNewCategory", "");
  setVal("prodPackageVolumeInput", p?.packageVolume || "");
  setVal("prodUnitVolumeInput", p?.unitVolume || "");
  setVal("prodUnitInput", p ? p.unit : "mg");
  setVal("prodKcalInput", p ? Math.round(p.macros.kcal) : "");
  setVal("prodFatInput", p ? p.macros.fat : 0);
  setVal("prodCarbsInput", p ? p.macros.carbs : 0);
  setVal("prodFiberInput", p ? p.macros.fiber : 0);
  setVal("prodProteinInput", p ? p.macros.protein : 0);
  setVal("prodScopeInput", p ? p.scope : defaultScope);

  document.getElementById("newCategoryInputWrap")?.classList.add("hidden");
  document.getElementById("productEditorModal")?.classList.remove("hidden");
};

window.closeProductEditorModal = function () {
  document.getElementById("productEditorModal")?.classList.add("hidden");
};

window.toggleNewCategoryInput = function () {
  const val = document.getElementById("editProdCategorySelect")?.value;
  document.getElementById("newCategoryInputWrap")?.classList.toggle("hidden", val !== "__NEW__");
};

window.saveProductFromEditor = async function (event) {
  event?.preventDefault();
  const getVal = (id) => document.getElementById(id)?.value ?? "";

  const existingId = String(getVal("editProductId") || "").trim();
  const id = existingId || `prod_${Date.now()}`;
  const isNew = !existingId;
  const scope = getVal("prodScopeInput") === "general" ? "general" : "private";
  const unit = getVal("prodUnitInput") === "ml" ? "ml" : "mg";

const selectedCat = getVal("editProdCategorySelect") || "overig";
const customCat = getVal("editProdNewCategory").trim();
const rawCategory = (selectedCat === "__NEW__" && customCat) ? customCat : selectedCat;

  const uid = (typeof currentUser !== "undefined" && currentUser?.uid) ? currentUser.uid : "";
  const existing = (typeof productsMap !== "undefined" && productsMap instanceof Map)
    ? productsMap.get(id)
    : null;

  const product = toProductDoc2027({
    id,
    name: getVal("prodNameInput"),
    brand: getVal("prodBrandInput"),
    category: rawCategory,
    packageVolume: getVal("prodPackageVolumeInput"),
    unitVolume: getVal("prodUnitVolumeInput"),
    unit,
    scope,
    ownerId: existing?.ownerId || uid,
    reviewStatus: scope === "general"
      ? (isNew ? "pending_review" : (existing?.reviewStatus || "pending_review"))
      : "approved",
    macros: {
      kcal: getVal("prodKcalInput"),
      fat: getVal("prodFatInput"),
      carbs: getVal("prodCarbsInput"),
      fiber: getVal("prodFiberInput"),
      protein: getVal("prodProteinInput"),
    },
  }, uid);

  if (!product.name) return;

  if (typeof productsMap !== "undefined" && productsMap instanceof Map) {
    productsMap.set(product.id, product);
  }
  if (typeof saveProductToFirestore === "function") {
    await saveProductToFirestore(product);
  } else if (typeof persistUserData === "function") {
    await persistUserData();
  }

  closeProductEditorModal();
  if (typeof renderProductsTab === "function") renderProductsTab();
};

// ==================== 14. RECIPES BOOK (FR-FUEL-REC) ====================
const RECIPE_CATEGORIES = [
  { id: "all", label: "Alle" },
  { id: "salades", label: "Salades" },
  { id: "pastas", label: "Pasta's" },
  { id: "vlees", label: "Vlees" },
  { id: "vis", label: "Vis" },
  { id: "ovenschotels", label: "Ovenschotels" },
  { id: "soep", label: "Soep" },
  { id: "ontbijt", label: "Ontbijt" },
  { id: "sauzen", label: "Sauzen" },
  { id: "desserts", label: "Desserts" },
];

window.activeRecipeCategory = window.activeRecipeCategory || "all";

function normalizeRecipeCategory(cat) {
  const raw = String(cat || "").trim().toLowerCase();
  const map = {
    all: "all",
    alle: "all",
    salade: "salades",
    salades: "salades",
    pasta: "pastas",
    pastas: "pastas",
    "pasta's": "pastas",
    vlees: "vlees",
    vis: "vis",
    ovenschotel: "ovenschotels",
    ovenschotels: "ovenschotels",
    soep: "soep",
    ontbijt: "ontbijt",
    saus: "sauzen",
    sauzen: "sauzen",
    dessert: "desserts",
    desserts: "desserts",
  };
  return map[raw] || "salades";
}

function getRecipeCategoryLabel(cat) {
  const norm = normalizeRecipeCategory(cat);
  return RECIPE_CATEGORIES.find((c) => c.id === norm)?.label || "Salades";
}

// Firestore is the only source of truth for recipes, mealprep batches, and allocations.
const MEALPREP_MIGRATION_DOC = "mealprep_v1";
const STOCK_LOCATION_NAMES = {
  fridge: "Koelkast",
  freezer: "Diepvries",
  pantry: "Pantry",
};

window.recipesMap = (window.recipesMap instanceof Map) ? window.recipesMap : new Map();
window.stockBatches = Array.isArray(window.stockBatches) ? window.stockBatches : [];
window.mealprepBatches = Array.isArray(window.mealprepBatches) ? window.mealprepBatches : [];
window.mealprepStock = Array.isArray(window.mealprepStock) ? window.mealprepStock : [];

function getActiveFirebaseUid(expectedUid = "") {
  const authUid = auth.currentUser?.uid || "";
  const appUid = currentUser?.uid || "";
  if (!authUid) throw new Error("Aangemelde Firebase-gebruiker ontbreekt.");
  if ((appUid && appUid !== authUid) || (expectedUid && expectedUid !== authUid)) {
    throw new Error("De actieve Firebase-gebruiker is gewijzigd.");
  }
  return authUid;
}

function normalizeMacroValues(raw = {}) {
  const value = raw?.macros && typeof raw.macros === "object" ? raw.macros : raw;
  const number = key => {
    const parsed = Number(value?.[key] ?? raw?.[key] ?? 0);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return {
    kcal: number("kcal"),
    protein: number("protein"),
    carbs: number("carbs"),
    fat: number("fat"),
    fiber: number("fiber"),
  };
}

function getLegacyMacroSnapshot(source) {
  if (!source || typeof source !== "object") return null;
  const candidates = [
    source.macrosPerServing,
    source.macrosPerPortion,
    source.macros,
    source,
  ];
  const keys = ["kcal", "protein", "carbs", "fat", "fiber"];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== "object") continue;
    if (keys.some(key => candidate[key] !== undefined && candidate[key] !== null)) {
      return normalizeMacroValues(candidate);
    }
  }
  return null;
}

function migrationDocPart(value) {
  return encodeURIComponent(String(value || "unknown"))
    .replace(/%/g, "_")
    .replace(/[^A-Za-z0-9_-]/g, "_")
    .slice(0, 100);
}

function normalizeMealPrepDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  if (typeof value === "object" && typeof value.toDate === "function") {
    return normalizeMealPrepDate(value.toDate());
  }
  if (typeof value === "object" && Number.isFinite(Number(value.seconds))) {
    return normalizeMealPrepDate(new Date(Number(value.seconds) * 1000));
  }
  const text = String(value);
  const isoDate = text.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

function makeLegacyRecipeStub(legacyPrep, fallbackId, ownerId, fallbackStock = {}) {
  const defaultServings = Math.max(
    1,
    Number(legacyPrep?.defaultServings) ||
      Number(legacyPrep?.servings) ||
      Number(legacyPrep?.batchPortions) ||
      Number(fallbackStock.portions) ||
      1
  );
  const ingredientSnapshots = (Array.isArray(legacyPrep?.ingredients) ? legacyPrep.ingredients : [])
    .map(ingredient => normalizeMacroValues(ingredient));
  const derivedMacros = ingredientSnapshots.reduce((sum, macros) => {
    Object.keys(sum).forEach(key => { sum[key] += macros[key]; });
    return sum;
  }, { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 });
  const perServing =
    getLegacyMacroSnapshot(fallbackStock) ||
    getLegacyMacroSnapshot(legacyPrep) ||
    derivedMacros;
  const ingredients = (Array.isArray(legacyPrep?.ingredients) ? legacyPrep.ingredients : []).map(ingredient => {
    const amount = Math.max(0, Number(ingredient?.amount ?? ingredient?.grams) || 0);
    const ingredientPerServing = normalizeMacroValues(ingredient);
    return {
      productId: String(ingredient?.productId || ""),
      name: String(ingredient?.name || ""),
      amount: Number((amount * defaultServings).toFixed(2)),
      unit: ingredient?.unit === "ml" ? "ml" : "g",
      macros: Object.fromEntries(
        Object.entries(ingredientPerServing).map(([key, value]) => [key, Number((value * defaultServings).toFixed(2))])
      ),
    };
  });
  const macrosTotal = Object.fromEntries(
    Object.entries(perServing).map(([key, value]) => [key, Number((value * defaultServings).toFixed(2))])
  );

  return {
    id: fallbackId,
    title: String(legacyPrep?.name || legacyPrep?.title || fallbackStock.title || "Oud mealprep-recept"),
    category: normalizeRecipeCategory(legacyPrep?.category),
    defaultServings,
    servings: defaultServings,
    ingredients,
    instructions: String(legacyPrep?.instructions || legacyPrep?.notes || ""),
    notes: String(legacyPrep?.instructions || legacyPrep?.notes || ""),
    visibility: "private",
    macrosTotal,
    macrosPerServing: perServing,
    ownerId,
    migratedFromMealPrep: true,
    updatedAt: new Date().toISOString(),
  };
}

function snapshotLegacyMealPrepIngredients(ingredients, portions) {
  if (!Array.isArray(ingredients)) return [];
  const scale = Math.max(0, Number(portions) || 0);
  return ingredients.map(ingredient => {
    const amountPerServing = Math.max(0, Number(ingredient?.amount ?? ingredient?.grams) || 0);
    const macrosPerServing = getLegacyMacroSnapshot(ingredient) || normalizeMacroValues({});
    return {
      productId: String(ingredient?.productId || ""),
      name: String(ingredient?.name || ""),
      amount: Number((amountPerServing * scale).toFixed(2)),
      unit: ingredient?.unit === "ml" ? "ml" : "g",
      macros: Object.fromEntries(
        Object.entries(macrosPerServing).map(([key, value]) => [key, Number((value * scale).toFixed(2))])
      ),
    };
  }).filter(ingredient => ingredient.amount > 0);
}

async function commitMigrationWrites(writes) {
  for (let offset = 0; offset < writes.length; offset += 450) {
    const chunk = writes.slice(offset, offset + 450);
    const batch = writeBatch(db);
    chunk.forEach(({ ref, data }) => batch.set(ref, data, { merge: true }));
    await batch.commit();
  }
}

async function migrateLegacyMealPrepData(uid) {
  getActiveFirebaseUid(uid);
  const migrationRef = doc(db, "users", uid, "migrations", MEALPREP_MIGRATION_DOC);
  const migrationSnap = await getDoc(migrationRef);
  if (migrationSnap.exists() && migrationSnap.data()?.status === "completed") return;

  const [userSnap, recipesSnap, legacyStockSnap] = await Promise.all([
    getDoc(doc(db, "users", uid)),
    getDocs(collection(db, "users", uid, "recipes")),
    getDocs(collection(db, "users", uid, "stockBatches")),
  ]);
  const rootData = userSnap.exists() ? userSnap.data() : {};
  const recipeById = new Map();
  const recipeByTitle = new Map();
  const writes = [];
  const expected = { recipes: new Set(), mealprepBatches: new Set(), mealprepStock: new Set() };
  recipesSnap.forEach(recipeDoc => {
    const recipe = normalizeRecipeRecord({ ...recipeDoc.data(), id: recipeDoc.id }, uid);
    recipeById.set(recipe.id, recipe);
    if (recipe.title) recipeByTitle.set(recipe.title.trim().toLowerCase(), recipe);
    expected.recipes.add(recipe.id);
    writes.push({
      ref: doc(db, "users", uid, "recipes", recipe.id),
      data: { ...recipe, ownerId: uid },
    });
  });

  const legacyPrepById = new Map(
    (Array.isArray(rootData.mealPreps) ? rootData.mealPreps : [])
      .filter(prep => prep && prep.id)
      .map(prep => [String(prep.id), prep])
  );
  const migratedRecipeIds = new Map();

  const ensureLegacyRecipe = (prepId, legacyPrep, stock = {}) => {
    const key = String(prepId || legacyPrep?.id || stock.mealPrepId || stock.id || "legacy");
    const existingId = migratedRecipeIds.get(key);
    if (existingId) return existingId;

    const byId = recipeById.get(key);
    const title = String(legacyPrep?.name || legacyPrep?.title || stock.title || "").trim();
    const byTitle = title ? recipeByTitle.get(title.toLowerCase()) : null;
    const existing = byId || byTitle;
    if (existing) {
      migratedRecipeIds.set(key, existing.id);
      return existing.id;
    }

    const recipeId = migrationDocPart(key);
    const recipe = makeLegacyRecipeStub(legacyPrep, recipeId, uid, stock);
    recipeById.set(recipeId, recipe);
    recipeByTitle.set(recipe.title.trim().toLowerCase(), recipe);
    migratedRecipeIds.set(key, recipeId);
    expected.recipes.add(recipeId);
    writes.push({
      ref: doc(db, "users", uid, "recipes", recipeId),
      data: recipe,
    });
    return recipeId;
  };

  legacyPrepById.forEach((prep, prepId) => ensureLegacyRecipe(prepId, prep));

  const legacyAllocations = [];
  const oldFridgeMealPreps = Array.isArray(rootData.fridge)
    ? rootData.fridge.filter(item => item?.kind === "mealprep" && Number(item.portions) > 0)
    : [];
  const batchGroups = new Map();
  oldFridgeMealPreps.forEach((item, index) => {
    const prepId = String(item.mealPrepId || item.id || `legacy_${index}`);
    const legacyPrep = legacyPrepById.get(prepId) || null;
    const recipeId = ensureLegacyRecipe(prepId, legacyPrep, item);
    const productionDate = normalizeMealPrepDate(
      item.productionDate || item.preparedDate || legacyPrep?.productionDate
    );
    const macrosPerServing =
      getLegacyMacroSnapshot(item) ||
      getLegacyMacroSnapshot(legacyPrep) ||
      recipeById.get(recipeId)?.macrosPerServing ||
      normalizeMacroValues({});
    const groupKey = `${prepId}|${productionDate || "unknown"}|${JSON.stringify(macrosPerServing)}`;
    const group = batchGroups.get(groupKey) || {
      prepId,
      legacyPrep,
      recipeId,
      productionDate,
      macrosPerServing,
      allocations: [],
    };
    group.allocations.push({ item, index });
    batchGroups.set(groupKey, group);
  });

  batchGroups.forEach(group => {
    const totalPortions = group.allocations.reduce((sum, entry) => sum + Math.max(0, Number(entry.item.portions) || 0), 0);
    const recipe = recipeById.get(group.recipeId);
    const sourceId = `legacy_fridge_${migrationDocPart(group.prepId)}_${migrationDocPart(group.productionDate || "unknown")}_${migrationDocPart(JSON.stringify(group.macrosPerServing))}`;
    const batchId = sourceId;
    const macrosPerServing = group.macrosPerServing || recipe?.macrosPerServing || normalizeMacroValues({});
    const portionsTotal = Math.max(totalPortions, Number(group.legacyPrep?.batchPortions) || 0);
    const macrosTotal = Object.fromEntries(
      Object.entries(macrosPerServing).map(([key, value]) => [key, Number((value * portionsTotal).toFixed(2))])
    );
    const batch = {
      id: batchId,
      recipeId: group.recipeId || null,
      title: String(group.legacyPrep?.name || group.allocations[0]?.item?.name || recipe?.title || "Mealprep"),
      ingredients: snapshotLegacyMealPrepIngredients(group.legacyPrep?.ingredients, portionsTotal),
      portionsTotal,
      macrosTotal,
      macrosPerServing,
      productionDate: group.productionDate,
      ownerId: uid,
      migratedFrom: "userData.fridge",
      createdAt: new Date().toISOString(),
    };
    expected.mealprepBatches.add(batchId);
    writes.push({ ref: doc(db, "users", uid, "mealprepBatches", batchId), data: batch });

    group.allocations.forEach(({ item, index }) => {
      const sourceAllocationId = String(item.id || `${group.prepId}_${index}`);
      const stockId = `legacy_fridge_${migrationDocPart(sourceAllocationId)}`;
      const locationSource = String(item.locationName || item.locationId || item.location || "fridge");
      const locationId = mealPrepLocationId(locationSource);
      const stock = {
        id: stockId,
        batchId,
        recipeId: group.recipeId || null,
        title: batch.title,
        portions: Math.max(0, Number(item.portions) || 0),
        locationId,
        locationName: String(item.locationName || STOCK_LOCATION_NAMES[locationId] || locationSource),
        productionDate: group.productionDate,
        expiryDate: normalizeMealPrepDate(item.expiryDate || item.thtDate),
        macrosPerServing,
        ownerId: uid,
        migratedFrom: "userData.fridge",
      };
      expected.mealprepStock.add(stockId);
      writes.push({ ref: doc(db, "users", uid, "mealprepStock", stockId), data: stock });
    });
  });

  const oldBatchesById = new Map();
  (Array.isArray(rootData.stockBatches) ? rootData.stockBatches : []).forEach(batch => {
    if (batch?.id) oldBatchesById.set(String(batch.id), batch);
  });
  legacyStockSnap.forEach(stockDoc => oldBatchesById.set(stockDoc.id, { id: stockDoc.id, ...stockDoc.data() }));

  oldBatchesById.forEach(oldBatch => {
    if (!["recipe", "mealprep"].includes(String(oldBatch.kind || "").toLowerCase())) return;
    const oldId = String(oldBatch.id);
    const recipeId = oldBatch.refId
      ? (recipeById.has(String(oldBatch.refId)) ? String(oldBatch.refId) : null)
      : null;
    const recipe = recipeId ? recipeById.get(recipeId) : null;
    const batchId = `legacy_stockbatch_${migrationDocPart(oldId)}`;
    const stockId = `legacy_stockbatch_${migrationDocPart(oldId)}`;
    const portions = Math.max(0, Number(oldBatch.portions) || 0);
    const macrosPerServing = normalizeMacroValues(oldBatch.macrosPerServing || oldBatch);
    const batch = {
      id: batchId,
      recipeId,
      title: String(oldBatch.title || recipe?.title || "Mealprep"),
      ingredients: snapshotLegacyMealPrepIngredients(oldBatch.ingredients, 1),
      portionsTotal: portions,
      macrosTotal: Object.fromEntries(
        Object.entries(macrosPerServing).map(([key, value]) => [key, Number((value * portions).toFixed(2))])
      ),
      macrosPerServing,
      productionDate: normalizeMealPrepDate(oldBatch.productionDate || oldBatch.preparedDate),
      ownerId: uid,
      migratedFrom: "stockBatches",
      createdAt: oldBatch.createdAt || new Date().toISOString(),
    };
    const locationSource = String(oldBatch.locationName || oldBatch.locationId || oldBatch.location || "fridge");
    const locationId = mealPrepLocationId(locationSource);
    const stock = {
      id: stockId,
      batchId,
      recipeId,
      title: batch.title,
      portions,
      locationId,
      locationName: String(oldBatch.locationName || STOCK_LOCATION_NAMES[locationId] || locationSource),
      productionDate: batch.productionDate,
      expiryDate: normalizeMealPrepDate(oldBatch.expiryDate || oldBatch.thtDate),
      macrosPerServing,
      ownerId: uid,
      migratedFrom: "stockBatches",
    };
    expected.mealprepBatches.add(batchId);
    expected.mealprepStock.add(stockId);
    writes.push({ ref: doc(db, "users", uid, "mealprepBatches", batchId), data: batch });
    writes.push({ ref: doc(db, "users", uid, "mealprepStock", stockId), data: stock });
  });

  await commitMigrationWrites(writes);
  const [verifiedRecipes, verifiedBatches, verifiedStock] = await Promise.all([
    getDocs(collection(db, "users", uid, "recipes")),
    getDocs(collection(db, "users", uid, "mealprepBatches")),
    getDocs(collection(db, "users", uid, "mealprepStock")),
  ]);
  const hasAllIds = (snapshot, ids) => {
    const found = new Set(snapshot.docs.map(item => item.id));
    return Array.from(ids).every(id => found.has(id));
  };
  const expectedDocuments = new Map(writes.map(write => [write.ref.path, write.data]));
  const stableValue = value => {
    if (Array.isArray(value)) return `[${value.map(stableValue).join(",")}]`;
    if (value && typeof value === "object") {
      return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableValue(value[key])}`).join(",")}}`;
    }
    return JSON.stringify(value);
  };
  const hasExpectedData = (snapshot, collectionName) => {
    const found = new Map(snapshot.docs.map(item => [item.ref.path, item.data()]));
    const prefix = `users/${uid}/${collectionName}/`;
    for (const [path, expectedData] of expectedDocuments) {
      if (!path.startsWith(prefix)) continue;
      const actualData = found.get(path);
      if (!actualData) return false;
      if (Object.entries(expectedData).some(([key, value]) => stableValue(actualData[key]) !== stableValue(value))) {
        return false;
      }
    }
    return true;
  };
  if (
    !hasAllIds(verifiedRecipes, expected.recipes) ||
    !hasAllIds(verifiedBatches, expected.mealprepBatches) ||
    !hasAllIds(verifiedStock, expected.mealprepStock) ||
    !hasExpectedData(verifiedRecipes, "recipes") ||
    !hasExpectedData(verifiedBatches, "mealprepBatches") ||
    !hasExpectedData(verifiedStock, "mealprepStock")
  ) {
    throw new Error("De mealprep-migratie kon niet volledig worden geverifieerd.");
  }

  await setDoc(migrationRef, {
    status: "completed",
    ownerId: uid,
    completedAt: new Date().toISOString(),
    migratedRecipeCount: expected.recipes.size,
    migratedBatchCount: expected.mealprepBatches.size,
    migratedStockCount: expected.mealprepStock.size,
  }, { merge: true });
}

async function saveRecipeToFirestore(recipe) {
  const uid = getActiveFirebaseUid();
  if (!recipe?.id) throw new Error("Recept-id ontbreekt.");
  await setDoc(doc(db, "users", uid, "recipes", recipe.id), {
    ...recipe,
    ownerId: uid,
    updatedAt: new Date().toISOString(),
  }, { merge: true });
}

async function deleteRecipeFromFirestore(recipeId) {
  const uid = getActiveFirebaseUid();
  if (!recipeId) throw new Error("Recept-id ontbreekt.");
  await deleteDoc(doc(db, "users", uid, "recipes", String(recipeId)));
}

async function changeMealPrepStockPortions(stockId, delta, allocationSnapshot = null) {
  const uid = getActiveFirebaseUid();
  if (!stockId || !Number.isFinite(Number(delta))) {
    throw new Error("Ongeldige mealprep-voorraadmutatie.");
  }
  const stock = Array.isArray(window.mealprepStock) ? window.mealprepStock : [];
  const currentIndex = stock.findIndex(item => String(item.id) === String(stockId));
  const current = currentIndex >= 0 ? stock[currentIndex] : allocationSnapshot;
  if (!current) throw new Error("Mealprep-voorraadlocatie niet gevonden.");
  if (currentIndex < 0 && Number(delta) < 0) {
    throw new Error("Mealprep-voorraadlocatie is niet meer beschikbaar.");
  }

  const startingPortions = currentIndex >= 0 ? Number(current.portions) || 0 : 0;
  const portions = Number((startingPortions + Number(delta)).toFixed(2));
  if (portions < -0.0001) throw new Error("Onvoldoende porties op deze voorraadlocatie.");
  const batch = (Array.isArray(window.mealprepBatches) ? window.mealprepBatches : [])
    .find(item => String(item.id) === String(current.batchId));
  if (batch && Number(batch.portionsTotal) > 0) {
    const portionsAtOtherLocations = stock
      .filter(item => String(item.batchId) === String(current.batchId) && String(item.id) !== String(stockId))
      .reduce((sum, item) => sum + Math.max(0, Number(item.portions) || 0), 0);
    if (portionsAtOtherLocations + portions > Number(batch.portionsTotal) + 0.0001) {
      throw new Error("De voorraadverdeling mag niet groter zijn dan de bereide batch.");
    }
  }
  const ref = doc(db, "users", uid, "mealprepStock", String(stockId));

  if (portions <= 0.0001) {
    await deleteDoc(ref);
    if (currentIndex >= 0) stock.splice(currentIndex, 1);
    return null;
  }

  const updated = { ...current, id: String(stockId), portions, ownerId: uid };
  await setDoc(ref, updated, { merge: true });
  if (currentIndex >= 0) stock[currentIndex] = updated;
  else stock.push(updated);
  window.mealprepStock = stock;
  return updated;
}

async function saveStockBatchToFirestore(batch) {
  const uid = getActiveFirebaseUid();
  if (!batch?.id) throw new Error("Voorraad-id ontbreekt.");
  await setDoc(doc(db, "users", uid, "stockBatches", batch.id), {
    ...batch,
    ownerId: uid,
  }, { merge: true });
}

async function saveMealPrepBatchToFirestore(batchRecord, allocations) {
  const uid = getActiveFirebaseUid();
  if (!batchRecord?.id || !Array.isArray(allocations) || allocations.length === 0) {
    throw new Error("Mealprep-batch of voorraadverdeling ontbreekt.");
  }
  const firestoreBatch = writeBatch(db);
  firestoreBatch.set(
    doc(db, "users", uid, "mealprepBatches", batchRecord.id),
    { ...batchRecord, ownerId: uid },
    { merge: true }
  );
  allocations.forEach(allocation => {
    firestoreBatch.set(
      doc(db, "users", uid, "mealprepStock", allocation.id),
      { ...allocation, ownerId: uid },
      { merge: true }
    );
  });
  await firestoreBatch.commit();
}

async function loadRecipesAndStockFromFirestore(uid) {
  getActiveFirebaseUid(uid);
  window.recipesMap.clear();
  window.mealprepBatches = [];
  window.mealprepStock = [];
  window.stockBatches = [];
  await migrateLegacyMealPrepData(uid);
  const [recipesSnap, batchesSnap, mealprepStockSnap, stockSnap] = await Promise.all([
    getDocs(collection(db, "users", uid, "recipes")),
    getDocs(collection(db, "users", uid, "mealprepBatches")),
    getDocs(collection(db, "users", uid, "mealprepStock")),
    getDocs(collection(db, "users", uid, "stockBatches")),
  ]);

  recipesSnap.forEach(recipeDoc => {
    const recipe = normalizeRecipeRecord({ ...recipeDoc.data(), id: recipeDoc.id }, uid);
    if (recipe.id) window.recipesMap.set(recipe.id, recipe);
  });
  window.mealprepBatches = batchesSnap.docs.map(batchDoc => ({
    ...batchDoc.data(),
    id: batchDoc.id,
    ownerId: uid,
  }));
  window.mealprepStock = mealprepStockSnap.docs
    .map(stockDoc => ({ ...stockDoc.data(), id: stockDoc.id, ownerId: uid }))
    .filter(stock => Number(stock.portions) > 0);
  window.stockBatches = stockSnap.docs
    .map(stockDoc => ({ ...stockDoc.data(), id: stockDoc.id, ownerId: uid }))
    .filter(stock => !["recipe", "mealprep"].includes(String(stock.kind || "").toLowerCase()) && Number(stock.portions) > 0);

  if (typeof renderRecipesTab === "function") renderRecipesTab();
  if (typeof renderInventoryTab === "function") renderInventoryTab();
}

function normalizeRecipeRecord(raw = {}, fallbackOwnerId = "") {
  const src = (raw && typeof raw === "object") ? raw : {};
  const defaultServings = Math.max(1, Number(src.defaultServings ?? src.servings) || 1);
  const ingredients = (Array.isArray(src.ingredients) ? src.ingredients : [])
    .map(ingredient => {
      const productId = String(ingredient?.productId || "").trim();
      const amount = Math.max(0, Number(ingredient?.amount ?? ingredient?.grams) || 0);
      const unit = ingredient?.unit === "ml" ? "ml" : "g";
      const product = productsMap instanceof Map ? productsMap.get(productId) : null;
      const normalizedProduct = product ? normalizeProductRecord(product) : null;
      const macros = ingredient?.macros && typeof ingredient.macros === "object"
        ? normalizeMacroValues(ingredient.macros)
        : normalizedProduct
          ? Object.fromEntries(
              Object.entries(normalizeMacroValues(normalizedProduct))
                .map(([key, value]) => [key, Number((value * amount / 100).toFixed(2))])
            )
          : null;
      return {
        productId,
        name: String(ingredient?.name || normalizedProduct?.name || ""),
        amount,
        unit,
        ...(macros ? { macros } : {}),
      };
    })
    .filter(ingredient => (ingredient.productId || ingredient.name) && ingredient.amount > 0);
  const calculatedTotal = ingredients.reduce((total, ingredient) => {
    const macros = normalizeMacroValues(ingredient.macros);
    Object.keys(total).forEach(key => { total[key] += macros[key]; });
    return total;
  }, { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 });
  const storedMacrosTotal = src.macrosTotal || src.totals || src.macros;
  const macrosTotal = storedMacrosTotal && typeof storedMacrosTotal === "object"
    ? normalizeMacroValues(storedMacrosTotal)
    : calculatedTotal;
  const storedMacrosPerServing = src.macrosPerServing || src.macrosPerPortion || src.perServingMacros;
  const macrosPerServing = storedMacrosPerServing && typeof storedMacrosPerServing === "object"
    ? normalizeMacroValues(storedMacrosPerServing)
    : Object.fromEntries(
        Object.entries(macrosTotal).map(([key, value]) => [key, Number((value / defaultServings).toFixed(2))])
      );
  const instructions = String(src.instructions || src.notes || "");

  return {
    id: String(src.id || "").trim(),
    title: String(src.title || "").trim(),
    category: normalizeRecipeCategory(src.category),
    defaultServings,
    servings: defaultServings,
    imageUrl: String(src.imageUrl || src.photoUrl || "").trim(),
    instructions,
    notes: instructions,
    visibility: src.visibility === "friends" ? "friends" : "private",
    ingredients,
    macrosTotal,
    macrosPerServing,
    ownerId: String(src.ownerId || fallbackOwnerId || ""),
    updatedAt: src.updatedAt || null,
  };
}

function getSafeUserData() {
  if (typeof userData !== "undefined" && userData && typeof userData === "object") {
    return userData;
  }
  return window.userData && typeof window.userData === "object" ? window.userData : null;
}
window.getSafeUserData = getSafeUserData;

function getRecipesList() {
  if (!(window.recipesMap instanceof Map)) return [];
  return Array.from(window.recipesMap.values()).map(recipe => normalizeRecipeRecord(recipe));
}

function computeRecipeMacros(recipe) {
  const normalized = normalizeRecipeRecord(recipe);
  const map = productsMap instanceof Map ? productsMap : null;
  const total = normalized.ingredients.reduce((sum, ingredient) => {
    const product = map?.get(ingredient.productId);
    const productMacros = product ? normalizeMacroValues(normalizeProductRecord(product)) : null;
    const macros = ingredient.macros
      ? normalizeMacroValues(ingredient.macros)
      : Object.fromEntries(
          Object.entries(productMacros || normalizeMacroValues({}))
            .map(([key, value]) => [key, value * Number(ingredient.amount || 0) / 100])
        );
    Object.keys(sum).forEach(key => { sum[key] += macros[key]; });
    return sum;
  }, { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 });
  const perServing = Object.fromEntries(
    Object.entries(total).map(([key, value]) => [
      key,
      Number((value / normalized.defaultServings).toFixed(2)),
    ])
  );
  return { total, perServing };
}

function readRecipeIngredientsFromDom() {
  return Array.from(document.querySelectorAll("#recipeIngredientsContainer .recipe-ing-row"))
    .map(row => {
      const productId = row.querySelector(".ing-product")?.value || "";
      const amount = Number(row.querySelector(".ing-amount")?.value || 0);
      const unit = row.querySelector(".ing-unit")?.value === "ml" ? "ml" : "g";
      const product = productsMap.get(productId);
      const normalizedProduct = product ? normalizeProductRecord(product) : null;
      return {
        productId,
        name: normalizedProduct?.name || "",
        amount,
        unit,
        macros: Object.fromEntries(
          Object.entries(normalizeMacroValues(normalizedProduct || {}))
            .map(([key, value]) => [key, Number((value * amount / 100).toFixed(2))])
        ),
      };
    })
    .filter(ingredient => ingredient.productId && ingredient.amount > 0);
}

// Macro's zonder decimalen en met icoontjes in de mockup-volgorde: kcal, vet, koolhydraten, eiwit, vezels
function formatRecipeIconMacros(m = {}) {
  const r = (v) => (typeof fmtInt === "function" ? fmtInt(v) : String(Math.round(Number(v) || 0)));
  return `
    <span class="inline-flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] font-bold text-slate-700 tabular-nums">
      <span title="kcal">🔥 ${r(m.kcal)}</span>
      <span title="Vet (g)">🥑 ${r(m.fat)}</span>
      <span title="Koolhydraten (g)">🌾 ${r(m.carbs)}</span>
      <span title="Eiwit (g)">🥦 ${r(m.protein)}</span>
      <span title="Vezels (g)">🐟 ${r(m.fiber)}</span>
    </span>
  `;
}

function formatRecipeMacrosPreview(m) {
  const r = (v) => Math.round(Number(v) || 0);
  return `🔥 ${r(m.kcal)} · 🥑 ${r(m.fat)} · 🌾 ${r(m.carbs)} · 🥦 ${r(m.protein)} · 🐟 ${r(m.fiber)}`;
}

function getTodayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

// ==================== RENDEREN, CATEGORIEËN, KOPIËREN & OPSLAAN ====================

window.setRecipeCategoryFilter = function (catId) {
  window.activeRecipeCategory = catId === "all" ? "all" : normalizeRecipeCategory(catId);
  renderRecipesTab();
};

function renderRecipeCategoryFilterBar() {
  const active = normalizeRecipeCategory(window.activeRecipeCategory || "all");
  return `
    <div class="relative mb-3">
      <div id="recipeCategoryBar"
        onwheel="if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) { this.scrollLeft += event.deltaY; event.preventDefault(); }"
        onpointerdown="this.dataset.dragStartX = event.clientX; this.dataset.dragStartScroll = this.scrollLeft; this.dataset.dragging = '0';"
        onpointermove="if (this.dataset.dragStartX !== undefined && (event.buttons & 1)) { const dx = event.clientX - Number(this.dataset.dragStartX); if (Math.abs(dx) > 4) this.dataset.dragging = '1'; this.scrollLeft = Number(this.dataset.dragStartScroll) - dx; }"
        onpointerup="setTimeout(() => { delete this.dataset.dragStartX; this.dataset.dragging = '0'; }, 0);"
        onpointercancel="delete this.dataset.dragStartX; this.dataset.dragging = '0';"
        class="flex items-center gap-1.5 overflow-x-auto pb-1.5 pr-6 select-none cursor-grab active:cursor-grabbing"
        style="scrollbar-width: thin; -webkit-overflow-scrolling: touch; touch-action: pan-x;">
        ${RECIPE_CATEGORIES.map(cat => {
          const isActive = active === cat.id;
          const styleAttr = isActive
            ? "background-color:#0f766e;color:#ffffff;border-color:#0f766e;"
            : "background-color:#ffffff;color:#475569;border-color:#e2e8f0;";
          return `
            <button type="button"
              onclick="if (this.closest('#recipeCategoryBar')?.dataset.dragging === '1') return; window.setRecipeCategoryFilter('${cat.id}')"
              style="${styleAttr}"
              class="px-3 py-1.5 rounded-full text-xs font-bold border whitespace-nowrap shrink-0 transition">
              ${escapeHtml(cat.label)}
            </button>
          `;
        }).join("")}
      </div>
    </div>
  `;
}

function renderRecipeThumbnail(imageUrl, title) {
  const safeUrl = String(imageUrl || "").trim();
  const fallback = `
    <div style="width:56px;height:56px;min-width:56px;"
      class="rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center text-lg font-extrabold shrink-0 border border-slate-100">
      🍽️
    </div>`;
  if (!safeUrl) return fallback;

  return `
    <div style="width:56px;height:56px;min-width:56px;position:relative;overflow:hidden;"
      class="rounded-2xl shrink-0 border border-slate-100 bg-teal-50">
      <img src="${escapeHtml(safeUrl)}" alt="${escapeHtml(title || "Recept")}"
        loading="lazy"
        onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';"
        style="width:56px;height:56px;object-fit:cover;display:block;" />
      <span aria-hidden="true"
        style="display:none;position:absolute;inset:0;align-items:center;justify-content:center;"
        class="text-lg font-extrabold text-teal-700">
        🍽️
      </span>
    </div>
  `;
}

window.duplicateRecipe = async function (recipeId) {
  try {
    const source = getRecipesList().find(r => r.id === String(recipeId));
    if (!source) return;

    const copy = normalizeRecipeRecord({
      ...source,
      id: `rec_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      title: `${source.title} (${currentLang === "en" ? "copy" : "kopie"})`,
      updatedAt: new Date().toISOString(),
    }, getActiveFirebaseUid());
    await saveRecipeToFirestore(copy);
    window.recipesMap.set(copy.id, copy);
    renderRecipesTab();
  } catch (err) {
    console.error("duplicateRecipe failed:", err);
    showToast(
      currentLang === "en" ? "Recipe could not be duplicated." : "Recept kon niet worden gekopieerd.",
      "bg-rose-600"
    );
  }
};

window.deleteRecipe = async function (recipeId) {
  const recipe = getRecipesList().find((item) => String(item.id) === String(recipeId));
  if (!recipe) return;

  const message = currentLang === "en"
    ? `Delete "${recipe.title}" from your recipe book?`
    : `Recept "${recipe.title}" uit je receptenboek verwijderen?`;
  if (!window.confirm(message)) return;

  try {
    await deleteRecipeFromFirestore(recipe.id);
    window.recipesMap.delete(String(recipe.id));

    const ud = getSafeUserData();
    let favoritesChanged = false;
    if (ud) {
      const favorites = Array.isArray(ud.favoriteRecipeIds) ? ud.favoriteRecipeIds : [];
      const nextFavorites = favorites.filter((id) => String(id) !== String(recipe.id));
      if (nextFavorites.length !== favorites.length) {
        ud.favoriteRecipeIds = nextFavorites;
        favoritesChanged = true;
      }
    }

    if (favoritesChanged && typeof saveUserData === "function") await saveUserData(false);
    renderRecipesTab();
  } catch (err) {
    console.error("deleteRecipe failed:", err);
    showToast(
      currentLang === "en" ? "Recipe could not be deleted." : "Recept kon niet worden verwijderd.",
      "bg-rose-600"
    );
  }
};

window.renderRecipesTab = function () {
  const listEl = document.getElementById("recipesList");
  if (!listEl) return;

  const q = (document.getElementById("recipeSearchInput")?.value || "").toLowerCase().trim();
  const activeCat = window.activeRecipeCategory || "all";

  const recipes = getRecipesList().filter(r => {
    const catOk = activeCat === "all" || normalizeRecipeCategory(r.category) === activeCat;
    const searchOk = !q || r.title.toLowerCase().includes(q) || getRecipeCategoryLabel(r.category).toLowerCase().includes(q);
    return catOk && searchOk;
  });

  const filterBarHtml = renderRecipeCategoryFilterBar();
  const categoryFilterEl = document.getElementById("recipeCategoryFilterBar");
  if (categoryFilterEl) categoryFilterEl.innerHTML = filterBarHtml;

  if (recipes.length === 0) {
    const emptyText = q || activeCat !== "all"
      ? (currentLang === "en" ? "No recipes match this filter." : "Geen recepten gevonden voor deze filter.")
      : I18N[currentLang].emptyMealPreps;
    listEl.innerHTML = `
      <div class="bg-white rounded-3xl p-6 text-center text-xs text-slate-400 border border-slate-100">
        ${escapeHtml(emptyText)}
      </div>`;
    return;
  }

  const cardsHtml = recipes.map(r => {
    const { perServing } = computeRecipeMacros(r);
    const idEsc = escapeHtml(r.id);
    const isFavorite = Array.isArray(userData?.favoriteRecipeIds) && userData.favoriteRecipeIds.includes(r.id);
    const favoriteLabel = isFavorite
      ? (currentLang === "en" ? "Remove from favorites" : "Verwijder uit favorieten")
      : (currentLang === "en" ? "Add to favorites" : "Toevoegen aan favorieten");

    return `
      <article class="bg-white rounded-2xl p-3 border border-slate-100 card-shadow flex items-start justify-between gap-2.5">
        <div class="flex items-start gap-3 min-w-0 flex-1 cursor-pointer" onclick="openRecipeEditorModal('${idEsc}')">
          ${renderRecipeThumbnail(r.imageUrl, r.title)}
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1 min-w-0">
              <h3 class="text-sm font-extrabold text-slate-900 truncate flex-1">${escapeHtml(r.title)}</h3>
              <button type="button" class="fuel-favorite-toggle ${isFavorite ? "is-favorite" : ""}"
                data-recipe-favorite="${escapeHtml(r.id)}"
                title="${favoriteLabel}" aria-label="${favoriteLabel}" aria-pressed="${isFavorite}">
                ${isFavorite ? "★" : "☆"}
              </button>
            </div>
            <div class="flex items-center gap-1.5 flex-wrap mt-0.5">
              <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                ${r.defaultServings} ${r.defaultServings === 1
                  ? (currentLang === "en" ? "serving" : "portie")
                  : (currentLang === "en" ? "servings" : "porties")}
              </span>
              <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-50 text-teal-700">
                ${escapeHtml(getRecipeCategoryLabel(r.category))}
              </span>
            </div>
            <div class="mt-1">${formatRecipeIconMacros(perServing)}</div>
          </div>
        </div>

        <div class="flex items-center gap-1 shrink-0">
          <button type="button" onclick="openMealPrepBuilderModal('${idEsc}')"
            title="${currentLang === "en" ? "Prepare a mealprep" : "Mealpreppen"}" aria-label="${currentLang === "en" ? "Prepare a mealprep" : "Mealpreppen"}"
            class="px-2.5 h-8 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 flex items-center justify-center gap-1 text-xs font-extrabold transition">
            🍱 <span>${currentLang === "en" ? "Prep" : "Mealpreppen"}</span>
          </button>
          <button type="button" onclick="openRecipeEditorModal('${idEsc}')"
            title="Bewerken" aria-label="Bewerken"
            class="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center text-xs transition">
            ✏️
          </button>
          <button type="button" onclick="window.duplicateRecipe('${idEsc}')"
            title="Kopiëren" aria-label="Kopiëren"
            class="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center text-xs transition">
            ⧉
          </button>
          <button type="button" data-recipe-delete="${idEsc}"
            title="${currentLang === "en" ? "Delete recipe" : "Recept verwijderen"}"
            aria-label="${currentLang === "en" ? "Delete recipe" : "Recept verwijderen"}"
            class="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-600 text-slate-500 flex items-center justify-center text-xs transition">
            ✕
          </button>
        </div>
      </article>
    `;
  }).join("");

  listEl.innerHTML = `<div class="space-y-2.5">${cardsHtml}</div>`;
  listEl.querySelectorAll("[data-recipe-favorite]").forEach(button => {
    button.addEventListener("click", event => {
      window.toggleRecipeFavorite(button.dataset.recipeFavorite, event);
    });
  });
  listEl.querySelectorAll("[data-recipe-delete]").forEach(button => {
    button.addEventListener("click", () => {
      window.deleteRecipe(button.dataset.recipeDelete);
    });
  });
};

function buildProductOptionsHtml(selectedId = "", search = "") {
  const list = (typeof productsMap !== "undefined" && productsMap instanceof Map)
    ? Array.from(productsMap.values()).map(p => normalizeProductRecord(p))
    : [];
  const query = String(search || "").trim().toLocaleLowerCase("nl");
  const filtered = list.filter(product =>
    !query ||
    product.name.toLocaleLowerCase("nl").includes(query) ||
    String(product.brand || "").toLocaleLowerCase("nl").includes(query) ||
    String(product.category || "").toLocaleLowerCase("nl").includes(query) ||
    product.id === selectedId
  );
  filtered.sort((a, b) => a.name.localeCompare(b.name, "nl"));
  return `<option value="">${currentLang === "en" ? "Choose product..." : "Kies product…"}</option>` + filtered.map(p =>
    `<option value="${escapeHtml(p.id)}" ${p.id === selectedId ? "selected" : ""}>${escapeHtml(p.name)}</option>`
  ).join("");
}

window.filterRecipeProducts = function (input) {
  const row = input.closest(".recipe-ing-row");
  const select = row?.querySelector(".ing-product");
  if (!select) return;
  const selectedId = select.value;
  select.innerHTML = buildProductOptionsHtml(selectedId, input.value);
  select.value = selectedId;
};

window.syncRecipeProductSearch = function (select) {
  const row = select.closest(".recipe-ing-row");
  const input = row?.querySelector(".ing-product-search");
  const product = productsMap.get(select.value);
  if (input) input.value = product ? normalizeProductRecord(product).name : "";
};

window.updateRecipeMacrosPreview = function () {
  const previewEl = document.getElementById("recipeMacrosPreview");
  if (!previewEl) return;

  const servings = Math.max(1, Number(document.getElementById("recipeServingsInput")?.value) || 1);
  const ingredients = readRecipeIngredientsFromDom();
  const { total, perServing } = computeRecipeMacros({ servings, ingredients });

  previewEl.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
      <span class="font-bold text-slate-500">Totaal gerecht</span>
      <span class="font-extrabold text-slate-800 tabular-nums">${formatRecipeMacrosPreview(total)}</span>
    </div>
    <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] mt-1">
      <span class="font-bold text-teal-700">Per portie (÷ ${servings})</span>
      <span class="font-extrabold text-teal-800 tabular-nums">${formatRecipeMacrosPreview(perServing)}</span>
    </div>
  `;
};

window.addRecipeIngredientRow = function (ing = { productId: "", amount: 100, unit: "g" }) {
  const wrap = document.getElementById("recipeIngredientsContainer");
  if (!wrap) return;

  const row = document.createElement("div");
  row.className = "recipe-ing-row bg-slate-50 border border-slate-200/80 rounded-2xl p-2.5 space-y-2";
  const selectedProduct = productsMap.get(String(ing.productId || ""));
  const selectedProductName = selectedProduct ? normalizeProductRecord(selectedProduct).name : "";
  row.innerHTML = `
    <div class="flex items-center gap-2">
      <div class="min-w-0 flex-1 space-y-1.5">
        <input type="search" class="ing-product-search w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500"
          value="${escapeHtml(selectedProductName)}" placeholder="${currentLang === "en" ? "Search products..." : "Zoek producten…"}"
          aria-label="${currentLang === "en" ? "Search recipe ingredients" : "Zoek een ingrediënt"}"
          oninput="window.filterRecipeProducts(this)" />
        <select onchange="window.syncRecipeProductSearch(this); updateRecipeMacrosPreview()"
          aria-label="${currentLang === "en" ? "Choose ingredient" : "Ingrediënt kiezen"}"
          class="ing-product min-w-0 w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-800 truncate focus:outline-none focus:ring-2 focus:ring-teal-500">
        ${buildProductOptionsHtml(ing.productId)}
        </select>
      </div>
      <button type="button" onclick="this.closest('.recipe-ing-row').remove(); updateRecipeMacrosPreview();"
        class="w-8 h-8 rounded-xl bg-white border border-slate-200 text-slate-400 hover:text-rose-600 font-bold shrink-0">
        ✕
      </button>
    </div>
    <div class="flex items-center gap-2">
      <input type="number" min="0" step="1" value="${Number(ing.amount) || 0}" oninput="updateRecipeMacrosPreview()"
        class="ing-amount min-w-0 flex-1 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-extrabold text-slate-800 tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-500" />
      <select onchange="updateRecipeMacrosPreview()"
        class="ing-unit w-28 px-2.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-800 shrink-0 focus:outline-none focus:ring-2 focus:ring-teal-500">
        <option value="g" ${ing.unit !== "ml" ? "selected" : ""}>g (totale)</option>
        <option value="ml" ${ing.unit === "ml" ? "selected" : ""}>ml (totale)</option>
      </select>
    </div>
  `;
  wrap.appendChild(row);
  window.updateRecipeMacrosPreview();
};

window.openRecipeEditorModal = function (recipeId = null) {
  const existing = recipeId ? getRecipesList().find(r => r.id === String(recipeId)) : null;
  const wrap = document.getElementById("recipeIngredientsContainer");
  if (wrap) wrap.innerHTML = "";

  document.getElementById("recipeEditorTitle").textContent = existing
    ? (currentLang === "en" ? "Edit recipe" : "Recept bewerken")
    : (currentLang === "en" ? "New recipe" : "Nieuw recept");
  document.getElementById("editRecipeId").value = existing?.id || "";
  document.getElementById("recipeTitleInput").value = existing?.title || "";
  const catSel = document.getElementById("recipeCategorySelect");
  if (catSel) catSel.value = normalizeRecipeCategory(existing?.category);
  document.getElementById("recipeServingsInput").value = existing?.defaultServings || 1;
  const visibilitySelect = document.getElementById("recipeVisibilitySelect");
  if (visibilitySelect) visibilitySelect.value = existing?.visibility || "private";

  const fileInput = document.getElementById("recipeImageFileInput");
  if (fileInput) fileInput.value = "";
  if (typeof syncRecipeImagePreview === "function") {
    syncRecipeImagePreview(existing?.imageUrl || "");
  } else {
    const imgInput = document.getElementById("recipeImageInput");
    if (imgInput) imgInput.value = existing?.imageUrl || "";
  }

  document.getElementById("recipeNotesInput").value = existing?.instructions || "";

  const rows = existing?.ingredients?.length ? existing.ingredients : [{ productId: "", amount: 100, unit: "g" }];
  rows.forEach(addRecipeIngredientRow);

  window.updateRecipeMacrosPreview();
  document.getElementById("recipeEditorModal")?.classList.remove("hidden");
};

const RECIPE_IMAGE_MAX_SIDE = 320;
const RECIPE_IMAGE_MAX_BYTES = 45000;

async function compressRecipeImageFile(file) {
  if (!file || !file.type?.startsWith("image/")) {
    throw new Error("Kies een geldige afbeelding.");
  }

  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, RECIPE_IMAGE_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();

  for (const mime of ["image/webp", "image/jpeg"]) {
    let quality = 0.72;
    while (quality >= 0.4) {
      const dataUrl = canvas.toDataURL(mime, quality);
      const approxBytes = Math.round((dataUrl.length * 3) / 4);
      if (approxBytes <= RECIPE_IMAGE_MAX_BYTES || quality <= 0.45) {
        if (dataUrl.startsWith(`data:${mime}`) || mime === "image/jpeg") {
          return dataUrl;
        }
      }
      quality -= 0.1;
    }
  }

  return canvas.toDataURL("image/jpeg", 0.5);
}

function syncRecipeImagePreview(imageUrl = "") {
  const hiddenInput = document.getElementById("recipeImageInput");
  const preview = document.getElementById("recipeImagePreview");
  const clean = String(imageUrl || "").trim();

  if (hiddenInput) hiddenInput.value = clean;
  if (!preview) return;

  if (clean) {
    preview.src = clean;
    preview.classList.remove("hidden");
  } else {
    preview.removeAttribute("src");
    preview.classList.add("hidden");
  }
}

window.handleRecipeImageUpload = async function (input) {
  const file = input?.files?.[0];
  if (!file) return;

  try {
    const compressed = await compressRecipeImageFile(file);
    syncRecipeImagePreview(compressed);
  } catch (err) {
    console.warn("Kon receptfoto niet verkleinen:", err);
  } finally {
    input.value = "";
  }
};

window.clearRecipeImage = function () {
  const fileInput = document.getElementById("recipeImageFileInput");
  if (fileInput) fileInput.value = "";
  syncRecipeImagePreview("");
};

window.closeRecipeEditorModal = function () {
  document.getElementById("recipeEditorModal")?.classList.add("hidden");
};

window.saveRecipeFromEditor = async function (event) {
  event?.preventDefault();
  try {
    const id = String(document.getElementById("editRecipeId")?.value || "").trim() || `rec_${Date.now()}`;
    const ingredients = readRecipeIngredientsFromDom();
    const defaultServings = Math.max(1, Number(document.getElementById("recipeServingsInput")?.value) || 1);
    const { total: macrosTotal, perServing: macrosPerServing } = computeRecipeMacros({
      defaultServings,
      ingredients,
    });

    const recipe = normalizeRecipeRecord({
      id,
      title: document.getElementById("recipeTitleInput")?.value || "",
      category: document.getElementById("recipeCategorySelect")?.value || "salades",
      defaultServings,
      macrosTotal,
      macrosPerServing,
      visibility: document.getElementById("recipeVisibilitySelect")?.value || "private",
      imageUrl: document.getElementById("recipeImageInput")?.value || "",
      instructions: document.getElementById("recipeNotesInput")?.value || "",
      ingredients,
      updatedAt: new Date().toISOString(),
    }, getActiveFirebaseUid());

    if (!recipe.title) {
      showToast(
        currentLang === "en" ? "Enter a recipe title." : "Vul een recepttitel in.",
        "bg-rose-600"
      );
      return;
    }

    if (!(window.recipesMap instanceof Map)) {
      window.recipesMap = new Map();
    }
    await saveRecipeToFirestore(recipe);
    window.recipesMap.set(recipe.id, recipe);

    const searchEl = document.getElementById("recipeSearchInput");
    if (searchEl) searchEl.value = "";

    closeRecipeEditorModal();
    renderRecipesTab();
  } catch (err) {
    console.error("saveRecipeFromEditor failed:", err);
    showToast(
      currentLang === "en" ? "Recipe could not be saved." : "Recept kon niet worden opgeslagen.",
      "bg-rose-600"
    );
  }
};
// stocklocaties Helpers en FIFO render
const STOCK_LOCATION_LABELS = {
  fridge: "Koelkast",
  freezer: "Diepvries",
  pantry: "Voorraadkast",
};

function getStockExpiryMeta(expiryDateStr) {
  if (!expiryDateStr) {
    return { label: "Geen THT", badgeClass: "bg-slate-100 text-slate-500", rank: 999999 };
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const exp = new Date(`${expiryDateStr}T00:00:00`);
  if (Number.isNaN(exp.getTime())) {
    return { label: expiryDateStr, badgeClass: "bg-slate-100 text-slate-500", rank: 999999 };
  }
  const diffDays = Math.round((exp - today) / 86400000);
  if (diffDays < 0) {
    return { label: `Verlopen (${expiryDateStr})`, badgeClass: "bg-rose-100 text-rose-700", rank: diffDays };
  }
  if (diffDays <= 2) {
    return { label: `Bijna op (${expiryDateStr})`, badgeClass: "bg-amber-100 text-amber-800", rank: diffDays };
  }
  return { label: `THT ${expiryDateStr}`, badgeClass: "bg-emerald-50 text-emerald-700", rank: diffDays };
}

function getInventoryContainerEl() {
  return (
    document.getElementById("stockBatchesList") ||
    document.getElementById("inventoryList") ||
    document.getElementById("fuelStockList") ||
    null
  );
}

window.renderInventoryTab = function () {
  const listEl = typeof getInventoryContainerEl === "function"
    ? getInventoryContainerEl()
    : document.getElementById("stockBatchesList");
  if (!listEl) return;

  const locFilter =
    window.activeStockLocation ||
    document.getElementById("stockLocationFilter")?.value ||
    "all";

  const query = String(document.getElementById("inventorySearchInput")?.value || "")
    .trim()
    .toLowerCase();

  const getLocLabel = (loc) => {
    if (typeof STOCK_LOCATION_LABELS === "object" && STOCK_LOCATION_LABELS?.[loc]) {
      return STOCK_LOCATION_LABELS[loc];
    }
    if (typeof STOCK_LOC_META === "object" && STOCK_LOC_META?.[loc]?.label) {
      return STOCK_LOC_META[loc].label;
    }
    return loc || "Voorraad";
  };

  const batches = (Array.isArray(window.stockBatches) ? window.stockBatches : [])
    .filter((b) => b && Number(b.portions) > 0)
    .filter((b) => locFilter === "all" || b.location === locFilter)
    .filter((b) => {
      if (!query) return true;
      const locLabel = getLocLabel(b.location);
      const expLabel = typeof getStockExpiryMeta === "function" ? getStockExpiryMeta(b.expiryDate).label : "";
      return [b.title, locLabel, expLabel, b.servingLabel]
        .some((v) => String(v || "").toLowerCase().includes(query));
    })
    .slice()
    .sort((a, b) => {
      const ra = typeof getStockExpiryMeta === "function" ? getStockExpiryMeta(a.expiryDate).rank : 99;
      const rb = typeof getStockExpiryMeta === "function" ? getStockExpiryMeta(b.expiryDate).rank : 99;
      if (ra !== rb) return ra - rb;
      return String(a.productionDate || "").localeCompare(String(b.productionDate || ""));
    });

  if (batches.length === 0) {
    listEl.innerHTML = `
      <div class="bg-white rounded-3xl p-6 text-center text-xs text-slate-400 border border-slate-100">
        Geen voorraadbatches in deze weergave.
      </div>`;
    return;
  }

  listEl.innerHTML = batches.map((b) => {
    const exp = typeof getStockExpiryMeta === "function"
      ? getStockExpiryMeta(b.expiryDate)
      : { label: b.expiryDate || "-", badgeClass: "bg-slate-100 text-slate-700" };
    const locLabel = getLocLabel(b.location);

    const macrosLine =
      typeof formatFuelMacrosLine === "function" && b.macrosPerServing
        ? formatFuelMacrosLine(b.macrosPerServing, "label")
        : `${Math.round(b.macrosPerServing?.kcal || 0)} kcal`;

    const servingText = b.servingLabel ? ` (${escapeHtml(b.servingLabel)})` : "";
    const batchIdEsc = escapeHtml(String(b.id));

    return `
      <article class="bg-white rounded-2xl p-3 border border-slate-100 card-shadow flex items-start justify-between gap-3">
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2 flex-wrap">
            <h3 class="text-sm font-extrabold text-slate-900 truncate">${escapeHtml(b.title || "Batch")}</h3>
            <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">${escapeHtml(locLabel)}</span>
            <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${exp.badgeClass}">${escapeHtml(exp.label)}</span>
          </div>
          <p class="text-[11px] font-semibold text-slate-600 tabular-nums mt-1">
            ${Number(b.portions)} porties over${servingText} · prod. ${escapeHtml(b.productionDate || "-")} · ${macrosLine} / portie
          </p>
        </div>

        <div class="flex flex-col items-end gap-1.5 shrink-0">
          <button type="button" onclick="window.openConsumeStockModal?.('${batchIdEsc}')"
            class="px-2.5 py-1.5 rounded-xl bg-teal-600 text-white text-[11px] font-extrabold hover:bg-teal-700 transition">
            + Diary
          </button>
          <div class="flex items-center gap-1">
            <button type="button" onclick="window.openEditStockBatchModal?.('${batchIdEsc}')"
              aria-label="Batch bewerken" title="Bewerken"
              class="w-7 h-7 rounded-lg border border-slate-200 text-slate-600 text-xs flex items-center justify-center hover:bg-slate-50">
              ✏️
            </button>
            <button type="button" onclick="window.deleteStockBatch?.('${batchIdEsc}')"
              aria-label="Batch verwijderen" title="Verwijderen"
              class="w-7 h-7 rounded-lg border border-slate-200 text-rose-600 text-xs flex items-center justify-center hover:bg-rose-50">
              🗑️
            </button>
          </div>
        </div>
      </article>
    `;
  }).join("");
};

window._consumeStockBatchId = null;
window._consumeStockStatus = "consumed";

window.setConsumeStockStatus = function (status) {
  window._consumeStockStatus = status === "planned" ? "planned" : "consumed";
  const btnC = document.getElementById("consumeStatusConsumed");
  const btnP = document.getElementById("consumeStatusPlanned");
  const isPlanned = window._consumeStockStatus === "planned";

  if (btnC) {
    btnC.className = !isPlanned
      ? "px-3 py-2 rounded-xl text-xs font-extrabold border border-teal-600 bg-teal-50 text-teal-700"
      : "px-3 py-2 rounded-xl text-xs font-bold border border-slate-200 bg-white text-slate-600";
  }
  if (btnP) {
    btnP.className = isPlanned
      ? "px-3 py-2 rounded-xl text-xs font-extrabold border border-teal-600 bg-teal-50 text-teal-700"
      : "px-3 py-2 rounded-xl text-xs font-bold border border-slate-200 bg-white text-slate-600";
  }
};

window.openConsumeStockModal = function (batchId, preferredSlotIdx) {
  const productBatch = (Array.isArray(window.stockBatches) ? window.stockBatches : [])
    .find((b) => b && String(b.id) === String(batchId));
  const mealPrepAllocation = (Array.isArray(window.mealprepStock) ? window.mealprepStock : [])
    .find((b) => b && String(b.id) === String(batchId));
  const batch = mealPrepAllocation || productBatch;
  if (!batch) return;

  window._consumeStockBatchId = String(batch.id);
  window._consumeStockCollection = mealPrepAllocation ? "mealprepStock" : "stockBatches";
  const titleEl = document.getElementById("consumeStockTitle");
  const subEl = document.getElementById("consumeStockSubtitle");
  const dateEl = document.getElementById("consumeStockDate");
  const qtyEl = document.getElementById("consumeStockQty");

  if (titleEl) titleEl.textContent = batch.title || "Naar Diary";
  if (subEl) subEl.textContent = `${Number(batch.portions)} porties op voorraad${mealPrepAllocation ? ` · ${batch.locationName || batch.locationId}` : ""}`;

  // Standaard de bovenaan geselecteerde dag in de app
  const activeDate =
    (typeof selectedDate === "string" && selectedDate) ||
    window.currentDate ||
    window.activeDate ||
    window.selectedDate ||
    window.activeDiaryDate ||
    new Date().toISOString().slice(0, 10);
  if (dateEl) dateEl.value = activeDate;

  if (qtyEl) {
    qtyEl.value = 1;
    qtyEl.max = Number(batch.portions) || 1;
  }

  // Dynamische maaltijdsloten uit #sortableMealSlotsList / userData.mealSlots laden
  if (typeof populateConsumeStockMealSelect === "function") {
    populateConsumeStockMealSelect(preferredSlotIdx);
  }

  if (typeof window.setConsumeStockStatus === "function") {
    window.setConsumeStockStatus("consumed");
  }
  document.getElementById("consumeStockModal")?.classList.remove("hidden");
};

window.closeConsumeStockModal = function () {
  document.getElementById("consumeStockModal")?.classList.add("hidden");
  window._consumeStockBatchId = null;
  window._consumeStockCollection = null;
};

window.confirmConsumeStockToDiary = async function () {
  const batchId = window._consumeStockBatchId;
  if (!batchId) return;

  const dateRaw = document.getElementById("consumeStockDate")?.value;
  const dateKey =
    typeof resolveDiaryDateKey === "function"
      ? resolveDiaryDateKey(dateRaw)
      : dateRaw || new Date().toISOString().slice(0, 10);

  const mealRaw = document.getElementById("consumeStockMeal")?.value;
  const slotIdx =
    typeof resolveDiarySlotIndex === "function"
      ? resolveDiarySlotIndex(mealRaw)
      : /^\d+$/.test(String(mealRaw ?? "").trim())
        ? Number(mealRaw)
        : typeof activeMealSlotIndex === "number"
          ? activeMealSlotIndex
          : 0;

  const qty = Math.max(0.25, Number(document.getElementById("consumeStockQty")?.value) || 1);
  const status =
    document.getElementById("consumeStockStatus")?.value ||
    window._consumeStockStatus ||
    "consumed";

  if (typeof window.consumeStockBatchToDiary === "function") {
    await window.consumeStockBatchToDiary(batchId, qty, {
      dateKey,
      slotIdx,
      planned: status === "planned",
    });
  }

  if (typeof window.closeConsumeStockModal === "function") {
    window.closeConsumeStockModal();
  } else if (typeof closeModal === "function") {
    closeModal("consumeStockModal");
  }
};

// Verbruik vanuit voorraadbatch naar diary loggen
window.consumeStockBatchToDiary = async function (batchId, amount = 1, options = {}) {
  let mealPrepDiaryLog = null;
  let mealPrepStockSnapshot = null;
  let mealPrepStockDeducted = false;
  try {
    const qty = Math.max(0.01, Number(amount) || 1);
    const batches = Array.isArray(window.stockBatches) ? window.stockBatches : [];
    const idx = batches.findIndex((b) => b && String(b.id) === String(batchId));
    const mealPrepStock = Array.isArray(window.mealprepStock) ? window.mealprepStock : [];
    const mealPrepIdx = mealPrepStock.findIndex((b) => b && String(b.id) === String(batchId));
    const isMealPrepAllocation = mealPrepIdx >= 0;
    if (idx < 0 && !isMealPrepAllocation) return;

    const batch = isMealPrepAllocation ? mealPrepStock[mealPrepIdx] : batches[idx];
    const isPlanned = Boolean(options.planned);

    const rawDate =
      options.dateKey ||
      window.currentDate ||
      window.activeDate ||
      window.selectedDate ||
      window.activeDiaryDate ||
      new Date().toISOString().slice(0, 10);
    const dateKey =
      typeof resolveDiaryDateKey === "function" ? resolveDiaryDateKey(rawDate) : rawDate;

    const rawSlot =
      options.slotIdx !== undefined && options.slotIdx !== null && options.slotIdx !== ""
        ? options.slotIdx
        : options.meal;
    const slotIdx =
      typeof resolveDiarySlotIndex === "function"
        ? resolveDiarySlotIndex(rawSlot)
        : /^\d+$/.test(String(rawSlot ?? "").trim())
          ? Number(rawSlot)
          : 0;
    const slotKey = String(slotIdx);

    const currentPortions = Number(batch.portions) || 0;
    if (currentPortions <= 0 || qty > currentPortions + 0.0001) {
      showToast(
        currentLang === "en" ? "Not enough portions at this location." : "Niet genoeg porties op deze locatie.",
        "bg-rose-600"
      );
      return;
    }

    const consumedQty = isPlanned ? 0 : Math.min(qty, currentPortions);
    const logQty = isPlanned ? qty : consumedQty;
    const remaining = isPlanned
      ? currentPortions
      : Math.max(0, Number((currentPortions - consumedQty).toFixed(2)));

    const m = normalizeMacroValues(batch.macrosPerServing);
    const locLabel =
      batch.locationName ||
      (typeof STOCK_LOCATION_LABELS === "object" && STOCK_LOCATION_LABELS?.[batch.location || batch.locationId]) ||
      (typeof STOCK_LOC_META === "object" && STOCK_LOC_META?.[batch.location]?.label) ||
      batch.location ||
      batch.locationId ||
      "Voorraad";

    const titleText = batch.title || batch.name || "Voorraaditem";

    const servingGrams =
      Number(batch.servingSize) ||
      Number(batch.gramsPerServing) ||
      (Number(batch.totalGrams) && Number(batch.portions)
        ? Number(batch.totalGrams) / Number(batch.portions)
        : 0) ||
      0;

    const totalGrams = Math.round(servingGrams * logQty);
    const isRecipeBatch = batch.kind === "recipe" || Boolean(batch.refId);

    const diaryPayload = {
      id: `diary_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      dateKey,
      slotIdx,
      meal: slotKey,
      planned: isPlanned,
      status: isPlanned ? "planned" : "consumed",
      source: isMealPrepAllocation ? "mealprepStock" : "stock",
      sourceBatchId: isMealPrepAllocation ? batch.batchId : batch.id,
      sourceStockId: isMealPrepAllocation ? batch.id : null,
      stockCollection: isMealPrepAllocation ? "mealprepStock" : "stockBatches",
      stockAllocationSnapshot: isMealPrepAllocation ? { ...batch } : null,
      kind: isMealPrepAllocation ? "mealprep" : (batch.kind || "product"),
      refId: batch.refId ?? null,
      productKey: batch.productKey ?? null,
      title: titleText,
      name: titleText,
      location: batch.locationName || batch.locationId || batch.location || null,
      locationLabel: locLabel,
      servings: logQty,
      portions: logQty,
      isMealPrep: isMealPrepAllocation || (isRecipeBatch && totalGrams === 0),
      grams: totalGrams,
      amount: totalGrams || logQty,
      servingSize: servingGrams || batch.servingSize || null,
      servingUnit: batch.servingUnit ?? null,
      servingLabel: batch.servingLabel ?? null,
      kcal: (Number(m.kcal) || 0) * logQty,
      protein: (Number(m.protein) || 0) * logQty,
      carbs: (Number(m.carbs) || 0) * logQty,
      fat: (Number(m.fat) || 0) * logQty,
      fiber: (Number(m.fiber) || 0) * logQty,
      loggedAt: new Date().toISOString(),
    };

    // 1. Loggen naar Diary (recept-helper alleen bij verbruikt, anders direct in numeriek slot)
    let loggedViaHelper = false;
    if (
      !isPlanned &&
      !isMealPrepAllocation &&
      batch.kind === "recipe" &&
      batch.refId &&
      typeof window.logRecipeServingToDiary === "function"
    ) {
      await window.logRecipeServingToDiary(batch.refId, logQty, {
        dateKey,
        slotIdx,
        meal: slotKey,
        planned: false,
        sourceBatchId: batch.id,
      });
      loggedViaHelper = true;
    }

    if (!loggedViaHelper) {
      if (typeof getDayRecord === "function") {
        const dayRec = getDayRecord(dateKey);
        if (dayRec) {
          dayRec.meals = dayRec.meals || {};
          dayRec.meals[slotKey] = Array.isArray(dayRec.meals[slotKey])
            ? dayRec.meals[slotKey]
            : [];
          dayRec.meals[slotKey].push(diaryPayload);
          if (isMealPrepAllocation) {
            mealPrepDiaryLog = { items: dayRec.meals[slotKey], payload: diaryPayload };
            mealPrepStockSnapshot = { ...batch };
          }
        }
      } else {
        const udDiary = typeof getSafeUserData === "function" ? getSafeUserData() : window.userData;
        if (udDiary && typeof udDiary === "object") {
          udDiary.days = udDiary.days || {};
          udDiary.days[dateKey] = udDiary.days[dateKey] || {};
          udDiary.days[dateKey].meals = udDiary.days[dateKey].meals || {};
          udDiary.days[dateKey].meals[slotKey] = Array.isArray(udDiary.days[dateKey].meals[slotKey])
            ? udDiary.days[dateKey].meals[slotKey]
            : [];
          udDiary.days[dateKey].meals[slotKey].push(diaryPayload);
          if (isMealPrepAllocation) {
            mealPrepDiaryLog = { items: udDiary.days[dateKey].meals[slotKey], payload: diaryPayload };
            mealPrepStockSnapshot = { ...batch };
          }
        }
      }
    }

    if (isMealPrepAllocation && !mealPrepDiaryLog) {
      throw new Error("Dagboekdatum kon niet worden geopend.");
    }

    // 2. Voorraad alleen aanpassen bij 'Onmiddellijk verbruikt'
    if (!isPlanned && isMealPrepAllocation) {
      await changeMealPrepStockPortions(batch.id, -consumedQty, { ...batch });
      mealPrepStockDeducted = true;
      diaryPayload.deductedFromStock = true;
    } else if (!isPlanned) {
      batch.portions = remaining;

      if (remaining <= 0) {
        window.stockBatches.splice(idx, 1);
        if (typeof deleteStockBatchFromFirestore === "function") {
          try {
            await deleteStockBatchFromFirestore(batch.id);
          } catch (syncErr) {
            console.warn("deleteStockBatchFromFirestore mislukt (lokaal wel verwijderd):", syncErr);
          }
        }
      } else if (typeof saveStockBatchToFirestore === "function") {
        try {
          await saveStockBatchToFirestore(batch);
        } catch (syncErr) {
          console.warn("saveStockBatchFromFirestore mislukt (lokaal wel bijgewerkt):", syncErr);
        }
      }
    }

    // 3. Lokale state synchroniseren, opslaan en alle views hertekenen
    const ud = typeof getSafeUserData === "function" ? getSafeUserData() : null;
    if (ud && Array.isArray(ud.stockBatches)) {
      ud.stockBatches = window.stockBatches.slice();
    }

    if (typeof saveUserData === "function") {
      const saved = await saveUserData(false);
      if (saved === false && isMealPrepAllocation) {
        throw new Error("Dagboek kon niet naar Firestore worden opgeslagen.");
      }
    } else if (typeof saveUserDataLocal === "function") {
      if (isMealPrepAllocation) throw new Error("Dagboekopslag via Firestore is niet beschikbaar.");
      saveUserDataLocal();
    }

    if (typeof renderAllViews === "function") renderAllViews();
    if (typeof renderInventoryTab === "function") renderInventoryTab();
    if (typeof renderDiaryTab === "function") renderDiaryTab();
    if (typeof renderDiary === "function") renderDiary();
  } catch (err) {
    if (mealPrepDiaryLog) {
      const logIndex = mealPrepDiaryLog.items.indexOf(mealPrepDiaryLog.payload);
      if (logIndex >= 0) mealPrepDiaryLog.items.splice(logIndex, 1);
    }
    if (mealPrepStockDeducted && mealPrepDiaryLog?.payload?.sourceStockId) {
      try {
        await changeMealPrepStockPortions(
          mealPrepDiaryLog.payload.sourceStockId,
          Number(mealPrepDiaryLog.payload.portions) || 1,
          mealPrepStockSnapshot
        );
      } catch (restoreErr) {
        console.error("Mealprepvoorraad kon niet worden hersteld na logfout:", restoreErr);
      }
    }
    console.error("consumeStockBatchToDiary failed:", err);
    showToast(
      currentLang === "en" ? "Stock could not be logged." : "Voorraad kon niet worden gelogd.",
      "bg-rose-600"
    );
  }
};

const DEFAULT_MEAL_SLOTS = [
  "Breakfast 1",
  "Morning snack",
  "Lunch",
  "Afternoon snack",
  "Dinner",
  "Evening snack",
];

function getMealSlots() {
  const ud = typeof getSafeUserData === "function" ? getSafeUserData() : window.userData;
  const slots = Array.isArray(ud?.mealSlots) && ud.mealSlots.length
    ? ud.mealSlots
    : DEFAULT_MEAL_SLOTS;
  return slots.map((s, i) =>
    typeof s === "string" ? { id: `slot_${i}`, name: s } : { id: s.id || `slot_${i}`, name: s.name || `Slot ${i + 1}` }
  );
}

function renderCustomMealSlotsSettings() {
  const listEl =
  document.getElementById("sortableMealSlotsList") ||
  document.getElementById("customMealSlotsList");
if (!listEl) return;
  const slots = getMealSlots();

  listEl.innerHTML = slots.map((slot, idx) => `
    <div
      draggable="true"
      data-slot-idx="${idx}"
      ondragstart="window._dragMealSlotIdx = ${idx}"
      ondragover="event.preventDefault()"
      ondrop="moveMealSlot(window._dragMealSlotIdx, ${idx})"
      class="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2"
    >
      <span class="cursor-grab text-slate-400 select-none" title="Versleep">⠿</span>
      <input
        type="text"
        value="${escapeHtml(slot.name)}"
        onchange="renameMealSlot(${idx}, this.value)"
        class="flex-1 min-w-0 text-sm font-semibold text-slate-800 bg-transparent focus:outline-none focus:ring-1 focus:ring-teal-500 rounded px-1"
      />
      <button type="button" onclick="moveMealSlot(${idx}, ${idx - 1})" ${idx === 0 ? "disabled" : ""}
        class="w-7 h-7 rounded-lg border border-slate-200 text-xs disabled:opacity-30">↑</button>
      <button type="button" onclick="moveMealSlot(${idx}, ${idx + 1})" ${idx === slots.length - 1 ? "disabled" : ""}
        class="w-7 h-7 rounded-lg border border-slate-200 text-xs disabled:opacity-30">↓</button>
      <button type="button" onclick="removeMealSlot(${idx})" ${slots.length <= 1 ? "disabled" : ""}
        class="w-7 h-7 rounded-lg border border-rose-200 text-rose-500 text-xs hover:bg-rose-50 disabled:opacity-30">✕</button>
    </div>
  `).join("");
}

function escapeMealSlotHtml(value) {
  if (typeof escapeHtml === "function") return escapeHtml(String(value ?? ""));
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getActiveMealSlotsForSelect() {
  const ud =
    (typeof userData !== "undefined" && userData && typeof userData === "object"
      ? userData
      : null) ||
    (typeof getSafeUserData === "function" ? getSafeUserData() : null) ||
    window.userData;

  if (Array.isArray(ud?.mealSlots) && ud.mealSlots.length) {
    return ud.mealSlots.map((slot, idx) =>
      typeof slot === "string"
        ? { id: `slot_${idx}`, name: slot }
        : { id: slot?.id || `slot_${idx}`, name: slot?.name || `Slot ${idx + 1}` }
    );
  }

  if (typeof getMealSlots === "function") {
    return getMealSlots();
  }

  const domItems = Array.from(
    document.querySelectorAll("#sortableMealSlotsList input, #sortableMealSlotsList [data-slot-name]")
  );
  if (domItems.length) {
    return domItems.map((el, idx) => ({
      id: `slot_${idx}`,
      name: (el.value || el.dataset.slotName || `Slot ${idx + 1}`).trim(),
    }));
  }

  return [
    { id: "slot_0", name: "Breakfast 1" },
    { id: "slot_1", name: "Morning snack" },
    { id: "slot_2", name: "Lunch" },
    { id: "slot_3", name: "Afternoon snack" },
    { id: "slot_4", name: "Dinner" },
    { id: "slot_5", name: "Evening snack" },
  ];
}

function populateConsumeStockMealSelect(preferredSlotIdx) {
  const sel = document.getElementById("consumeStockMeal");
  if (!sel) return;

  const slots = getActiveMealSlotsForSelect();
  if (!slots.length) return;

  const prevVal = sel.value;
  sel.innerHTML = slots
    .map((slot, idx) => `<option value="${idx}">${escapeMealSlotHtml(slot.name)}</option>`)
    .join("");

  const fallbackIdx =
    typeof activeMealSlotIndex === "number" && activeMealSlotIndex >= 0
      ? activeMealSlotIndex
      : 0;

  let targetIdx = fallbackIdx;
  if (preferredSlotIdx !== undefined && preferredSlotIdx !== null && preferredSlotIdx !== "") {
    const parsed = Number(preferredSlotIdx);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed < slots.length) targetIdx = parsed;
  } else if (/^\d+$/.test(String(prevVal))) {
    const parsed = Number(prevVal);
    if (parsed >= 0 && parsed < slots.length) targetIdx = parsed;
  }

  sel.value = String(targetIdx);
}



async function persistMealSlotsAndRefresh(slots) {
  const ud =
    (typeof getSafeUserData === "function" ? getSafeUserData() : null) ||
    (typeof userData !== "undefined" ? userData : window.userData);

  if (ud && typeof ud === "object") {
    ud.mealSlots = Array.isArray(slots) ? slots : [];
  }

  if (typeof saveUserData === "function") {
    await saveUserData(false);
  }

  if (typeof renderCustomMealSlotsSettings === "function") {
    renderCustomMealSlotsSettings();
  }

  if (typeof populateConsumeStockMealSelect === "function") {
    populateConsumeStockMealSelect();
  } else if (typeof window.populateConsumeStockMealSelect === "function") {
    window.populateConsumeStockMealSelect();
  }

  if (typeof renderAllViews === "function") {
    renderAllViews();
  }
}

window.addNewMealSlotRow = async function () {
  const slots = getMealSlots();
  slots.push({ id: `slot_${Date.now()}`, name: `Maaltijd ${slots.length + 1}` });
  await persistMealSlotsAndRefresh(slots);
};

window.renameMealSlot = async function (idx, name) {
  const slots = getMealSlots();
  if (!slots[idx]) return;
  slots[idx].name = String(name || "").trim() || `Slot ${idx + 1}`;
  await persistMealSlotsAndRefresh(slots);
};

window.moveMealSlot = async function (fromIdx, toIdx) {
  const slots = getMealSlots();
  if (fromIdx == null || toIdx < 0 || toIdx >= slots.length || fromIdx === toIdx) return;
  const [moved] = slots.splice(fromIdx, 1);
  slots.splice(toIdx, 0, moved);
  await persistMealSlotsAndRefresh(slots);
};

window.removeMealSlot = async function (idx) {
  const slots = getMealSlots();
  if (slots.length <= 1 || !slots[idx]) return;
  slots.splice(idx, 1);
  await persistMealSlotsAndRefresh(slots);
};

function resolveDiarySlotIndex(mealValue) {
  if (mealValue === "" || mealValue === null || mealValue === undefined) {
    return typeof activeMealSlotIndex === "number" ? activeMealSlotIndex : 0;
  }
  if (/^\d+$/.test(String(mealValue).trim())) {
    return Number(mealValue);
  }
  const mapped = MEAL_KEY_TO_SLOT[String(mealValue).toLowerCase()];
  if (typeof mapped === "number") return mapped;
  return typeof activeMealSlotIndex === "number" ? activeMealSlotIndex : 0;
}

function resolveDiaryDateKey(dateValue) {
  if (dateValue) return String(dateValue);
  if (typeof selectedDate === "string" && selectedDate) return selectedDate;
  return (
    window.currentDate ||
    window.activeDate ||
    window.selectedDate ||
    new Date().toISOString().slice(0, 10)
  );
}

async function safeDeleteStockBatchFromFirestore(batchId) {
  if (typeof deleteStockBatchFromFirestore !== "function") return;
  try {
    await deleteStockBatchFromFirestore(batchId);
  } catch (err) {
    console.warn("Firestore batch delete overgeslagen/mislukt:", err);
  }
}

async function safeSaveStockBatchToFirestore(batch) {
  if (typeof saveStockBatchToFirestore !== "function") return;
  try {
    await saveStockBatchToFirestore(batch);
  } catch (err) {
    console.warn("Firestore batch save overgeslagen/mislukt:", err);
  }
}

// optionele delete-helper voor firestore
async function deleteStockBatchFromFirestore(batchId) {
  const uid = getActiveFirebaseUid();
  if (!batchId) throw new Error("Voorraad-id ontbreekt.");

  const batches = Array.isArray(window.stockBatches) ? window.stockBatches.slice() : [];
  const userData = typeof getSafeUserData === "function" ? getSafeUserData() : null;
  if (userData) userData.stockBatches = batches;

  await deleteDoc(doc(db, "users", uid, "stockBatches", String(batchId)));
  await setDoc(doc(db, "users", uid), { stockBatches: batches }, { merge: true });
}

window.activeStockLocation = window.activeStockLocation || "all";

const STOCK_LOC_META = {
  fridge: { label: "Koelkast", icon: "🧊" },
  freezer: { label: "Diepvries", icon: "❄️" },
  pantry: { label: "Pantry", icon: "🗄️" },
};

function formatInventoryDate(isoDate) {
  if (!isoDate) return "--/--";
  const parts = String(isoDate).split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

window.toggleInventorySearch = function () {
  const wrap = document.getElementById("inventorySearchWrap");
  if (!wrap) return;
  wrap.classList.toggle("hidden");
  if (!wrap.classList.contains("hidden")) {
    document.getElementById("inventorySearchInput")?.focus();
  }
};

window.setStockLocationFilter = function (loc) {
  window.activeStockLocation = loc || "all";
  document.querySelectorAll(".stock-loc-pill").forEach((btn) => {
    const active = btn.dataset.stockLoc === window.activeStockLocation;
    btn.className = active
      ? "stock-loc-pill px-3.5 py-1.5 rounded-full text-xs font-extrabold bg-teal-600 text-white shrink-0"
      : "stock-loc-pill px-3.5 py-1.5 rounded-full text-xs font-bold bg-slate-100 text-slate-600 shrink-0";
  });
  renderInventoryTab();
  
};

window.adjustStockBatchPortions = async function (batchId, delta) {
  const mealPrepAllocation = (Array.isArray(window.mealprepStock) ? window.mealprepStock : [])
    .find((item) => item && String(item.id) === String(batchId));
  if (mealPrepAllocation) {
    try {
      if (delta < 0) {
        await consumeStockBatchToDiary(batchId, Math.abs(delta));
      } else {
        await changeMealPrepStockPortions(batchId, Number(delta), mealPrepAllocation);
        renderInventoryTab();
      }
    } catch (err) {
      console.error("Mealprepvoorraad kon niet worden aangepast:", err);
      showToast(
        currentLang === "en" ? "Mealprep stock could not be updated." : "Mealprepvoorraad kon niet worden bijgewerkt.",
        "bg-rose-600"
      );
    }
    return;
  }

  const batch = (Array.isArray(window.stockBatches) ? window.stockBatches : [])
    .find((b) => b && b.id === String(batchId));
  if (!batch) return;

  if (delta < 0) {
    // - logt 1 portie naar Diary en trekt die af (FIFO-gedrag bij verbruik)
    await consumeStockBatchToDiary(batchId, Math.abs(delta));
    return;
  }

  // + verhoogt het aantal porties in dezelfde batch (bijv. correctie)
  batch.portions = Number((Number(batch.portions || 0) + Number(delta)).toFixed(2));
  if (typeof saveStockBatchToFirestore === "function") {
    await saveStockBatchToFirestore(batch);
  }
  renderInventoryTab();
};

window.deleteStockBatch = async function (batchId) {
  const mealPrepStock = Array.isArray(window.mealprepStock) ? window.mealprepStock : [];
  const mealPrepIdx = mealPrepStock.findIndex((item) => item && String(item.id) === String(batchId));
  if (mealPrepIdx >= 0) {
    const allocation = mealPrepStock[mealPrepIdx];
    try {
      await changeMealPrepStockPortions(allocation.id, -Number(allocation.portions), allocation);
      renderInventoryTab();
    } catch (err) {
      console.error("Mealprep-voorraadlocatie kon niet worden verwijderd:", err);
      showToast(
        currentLang === "en" ? "Mealprep stock could not be deleted." : "Mealprepvoorraad kon niet worden verwijderd.",
        "bg-rose-600"
      );
    }
    return;
  }

  const idx = (Array.isArray(window.stockBatches) ? window.stockBatches : [])
    .findIndex((b) => b && b.id === String(batchId));
  if (idx < 0) return;

  const [removed] = window.stockBatches.splice(idx, 1);
  if (typeof deleteStockBatchFromFirestore === "function" && removed?.id) {
    await deleteStockBatchFromFirestore(removed.id);
  }
  const ud = typeof getSafeUserData === "function" ? getSafeUserData() : null;
  if (ud && Array.isArray(ud.stockBatches)) {
    ud.stockBatches = window.stockBatches.slice();
  }
  renderInventoryTab();
};
// ==================== INVENTORY TAB RENDEREN ====================
window.renderInventoryTab = function () {
  const listEl = getInventoryContainerEl();
  if (!listEl) return;

  const locFilter = window.activeStockLocation || "all";
  const query = String(document.getElementById("inventorySearchInput")?.value || "")
    .trim()
    .toLowerCase();

  const batches = [
    ...(Array.isArray(window.stockBatches) ? window.stockBatches : [])
      .map(batch => ({ ...batch, stockCollection: "stockBatches" })),
    ...(Array.isArray(window.mealprepStock) ? window.mealprepStock : [])
      .map(allocation => ({
        ...allocation,
        kind: "mealprep",
        location: allocation.locationId,
        stockCollection: "mealprepStock",
      })),
  ]
    .filter((b) => b && Number(b.portions) > 0)
    .filter((b) => locFilter === "all" || b.location === locFilter)
    .filter((b) => {
      if (!query) return true;
      const locLabel = b.locationName || STOCK_LOC_META[b.location]?.label || b.location || "";
      return `${b.title || ""} ${locLabel}`.toLowerCase().includes(query);
    })
    .slice()
    .sort((a, b) => {
      const ra = getStockExpiryMeta(a.expiryDate).rank;
      const rb = getStockExpiryMeta(b.expiryDate).rank;
      if (ra !== rb) return ra - rb;
      return String(a.productionDate || "").localeCompare(String(b.productionDate || ""));
    });

  if (batches.length === 0) {
    listEl.innerHTML = `
      <div class="bg-white rounded-2xl p-6 text-center text-xs text-slate-400 border border-slate-200">
        Geen voorraadbatches in deze locatie.
      </div>`;
    return;
  }

  listEl.innerHTML = batches.map((b) => {
    const meta = {
      ...(STOCK_LOC_META[b.location] || { label: b.location || "Voorraad", icon: "📦" }),
      label: b.locationName || STOCK_LOC_META[b.location]?.label || b.location || "Voorraad",
    };
    const exp = getStockExpiryMeta(b.expiryDate);
    const prodShort = formatInventoryDate(b.productionDate);
    const expShort = b.expiryDate ? formatInventoryDate(b.expiryDate) : "--/--";
    const batchIdEsc = escapeHtml(String(b.id));

    return `
      <article class="bg-white rounded-2xl px-4 py-3 border border-slate-200 space-y-2.5">
        <div class="flex items-start justify-between gap-3">
          <h3 class="text-sm font-bold text-slate-900 leading-snug min-w-0">${escapeHtml(b.title || "Batch")}</h3>
          <button
            type="button"
            onclick="window.openConsumeStockModal('${batchIdEsc}')"
            title="Verbruik 1 portie en log in Diary"
            class="px-2.5 py-1 rounded-xl bg-teal-600 text-white text-[11px] font-extrabold hover:bg-teal-700 transition shrink-0"
          >
            + Diary
          </button>
        </div>

        <div class="flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap">
          <div class="flex items-center gap-2 text-xs text-slate-500 tabular-nums shrink-0 whitespace-nowrap">
            <span title="${escapeHtml(meta.label)}">${meta.icon}</span>
            <span>·</span>
            <span>📅 ${escapeHtml(prodShort)}</span>
            <span>·</span>
            <span class="${exp.rank < 0 ? "text-rose-600 font-bold" : exp.rank <= 2 ? "text-amber-700 font-bold" : ""}">
              ⏳ ${escapeHtml(expShort)}
            </span>
          </div>

          <div class="emp-stock-batch-actions flex items-center gap-1.5 shrink-0 ml-auto">
            <div class="emp-stock-portion-stepper inline-flex items-center rounded-xl border border-slate-200 bg-white overflow-hidden tabular-nums">
              <button type="button" onclick="adjustStockBatchPortions('${batchIdEsc}', -1)"
                title="1 portie verminderen"
                class="emp-stock-stepper-btn text-slate-700 hover:bg-slate-50 font-bold">−</button>
              <span class="min-w-[2.5rem] text-center text-xs font-extrabold text-slate-900 px-1.5">
                ${Number(b.portions)}
              </span>
              <button type="button" onclick="adjustStockBatchPortions('${batchIdEsc}', 1)"
                title="1 portie toevoegen"
                class="emp-stock-stepper-btn text-slate-700 hover:bg-slate-50 font-bold">+</button>
            </div>
            ${b.stockCollection === "mealprepStock" ? "" : `<button type="button" onclick="openEditStockBatchModal('${batchIdEsc}')"
              title="Batch bewerken"
              class="emp-stock-batch-icon-btn rounded-xl border border-slate-200 text-slate-500 hover:text-teal-700 hover:border-teal-200 flex items-center justify-center">
              ✏️
            </button>`}
            <button type="button" onclick="deleteStockBatch('${batchIdEsc}')"
              title="Batch verwijderen"
              class="emp-stock-batch-icon-btn rounded-xl border border-slate-200 text-slate-500 hover:text-rose-600 hover:border-rose-200 flex items-center justify-center">
              🗑️
            </button>
          </div>
        </div>
      </article>
    `;
  }).join("");
};
function getAvailableProductsForStock() {
  if (Array.isArray(window.sharedProducts) && window.sharedProducts.length) return window.sharedProducts;
  if (Array.isArray(window.products)) return window.products;
  const ud = typeof getSafeUserData === "function" ? getSafeUserData() : null;
  return Array.isArray(ud?.products) ? ud.products : [];
}

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

window.syncAddStockDefaults = function () {
  const prodSel = document.getElementById("addStockProductSelect");
  const selectedVal = String(prodSel?.value || "");

  const catalog = typeof window.getCatalogProductsForStock === "function"
    ? window.getCatalogProductsForStock()
    : { all: [] };

  const chosen =
    catalog.all.find((p) => p.key === selectedVal || String(p.id) === selectedVal) ||
    (typeof getAvailableProductsForStock === "function"
      ? getAvailableProductsForStock().find((p, i) => String(p.id ?? i) === selectedVal)
      : null);

  if (!chosen) return;

  const setNum = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = Number(v) || 0;
  };
  setNum("addStockKcal", chosen.kcal ?? chosen.calories ?? 0);
  setNum("addStockProtein", chosen.protein ?? chosen.proteins ?? 0);
  setNum("addStockCarbs", chosen.carbs ?? chosen.carbohydrates ?? 0);
  setNum("addStockFat", chosen.fat ?? chosen.fats ?? 0);

  const hintEl = document.getElementById("addStockProductServingHint");
  const qtyLabel = document.getElementById("addStockPortionsLabel");
  const servingLabel = chosen.servingLabel || "1 portie";

  if (hintEl) {
    const scopeLabel = chosen.scope === "personal" ? "Persoonlijk" : "Globaal / catalogus";
    hintEl.textContent = `${scopeLabel} · Standaard portie: ${servingLabel}`;
  }
  if (qtyLabel) {
    qtyLabel.textContent = `Aantal (${servingLabel})`;
  }
};

window.openAddStockModal = function () {
  const catalog = typeof window.getCatalogProductsForStock === "function"
    ? window.getCatalogProductsForStock()
    : { personal: [], global: [], all: [] };

  const prodSel = document.getElementById("addStockProductSelect");
  if (prodSel) {
    const groups = [];
    if (catalog.personal.length) {
      groups.push(
        `<optgroup label="Mijn producten (${catalog.personal.length})">` +
          catalog.personal
            .map(
              (p) =>
                `<option value="${escapeHtml(p.key)}">${escapeHtml(p.name)} (${escapeHtml(p.servingLabel)})</option>`
            )
            .join("") +
        `</optgroup>`
      );
    }
    if (catalog.global.length) {
      groups.push(
        `<optgroup label="Globaal / catalogus (${catalog.global.length})">` +
          catalog.global
            .map(
              (p) =>
                `<option value="${escapeHtml(p.key)}">${escapeHtml(p.name)} (${escapeHtml(p.servingLabel)})</option>`
            )
            .join("") +
        `</optgroup>`
      );
    }
    prodSel.innerHTML = groups.length
      ? groups.join("")
      : `<option value="">Geen producten beschikbaar</option>`;
  }

  const defaultLoc =
    window.activeStockLocation && window.activeStockLocation !== "all"
      ? window.activeStockLocation
      : "fridge";
  const locEl = document.getElementById("addStockLocation");
  if (locEl) locEl.value = defaultLoc;

  const qtyEl = document.getElementById("addStockPortions");
  if (qtyEl) {
    qtyEl.dataset.userEdited = "";
    qtyEl.value = "1";
  }

  const prodDateEl = document.getElementById("addStockProdDate");
  if (prodDateEl) prodDateEl.value = typeof todayIsoDate === "function" ? todayIsoDate() : "";

  const expDateEl = document.getElementById("addStockExpDate");
  if (expDateEl) expDateEl.value = "";

  window.syncAddStockDefaults();

  document.getElementById("addStockModal")?.classList.remove("hidden");
};

window.closeAddStockModal = function () {
  document.getElementById("addStockModal")?.classList.add("hidden");
};

window.saveNewStockFromModal = async function (event) {
  event?.preventDefault();
  try {
    const location = document.getElementById("addStockLocation")?.value || "fridge";
    const portions = Math.max(0.25, Number(document.getElementById("addStockPortions")?.value) || 1);
    const productionDate = document.getElementById("addStockProdDate")?.value || todayIsoDate();
    const expiryDate = document.getElementById("addStockExpDate")?.value || "";

    const prodSel = document.getElementById("addStockProductSelect");
    const selectedVal = String(prodSel?.value || "");
    const catalog = typeof window.getCatalogProductsForStock === "function"
      ? window.getCatalogProductsForStock()
      : { all: [] };
    const chosen =
      catalog.all.find((p) => p.key === selectedVal || String(p.id) === selectedVal) ||
      getAvailableProductsForStock().find((p, i) => String(p.id ?? i) === selectedVal);
    if (!chosen) {
      showToast(
        currentLang === "en" ? "Select a product first." : "Selecteer eerst een product.",
        "bg-rose-600"
      );
      return;
    }

    const rawAmt = chosen.servingAmount ?? chosen.servingSize ?? 1;
    const rawUnit = chosen.servingUnit ?? "portie";
    const normalized = typeof normalizeServingUnitAndAmount === "function"
      ? normalizeServingUnitAndAmount(rawAmt, rawUnit, chosen.servingGrams)
      : { amount: Number(rawAmt) || 1, unit: String(rawUnit || "portie") };
    const servingUnit = normalized.unit === "mg" ? "g" : normalized.unit;
    const servingSize = normalized.amount;
    const servingLabel = chosen.servingLabel || `${servingSize} ${servingUnit}`;
    const batch = {
      id: `batch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: "product",
      refId: chosen.id ?? null,
      productKey: chosen.key ?? null,
      title: chosen.name || chosen.title || "Product",
      location,
      portions,
      productionDate,
      expiryDate,
      servingSize,
      servingUnit,
      servingLabel,
      macrosPerServing: {
        kcal: Number(document.getElementById("addStockKcal")?.value) || 0,
        protein: Number(document.getElementById("addStockProtein")?.value) || 0,
        carbs: Number(document.getElementById("addStockCarbs")?.value) || 0,
        fat: Number(document.getElementById("addStockFat")?.value) || 0,
        fiber: Number(chosen.fiber) || 0,
      },
    };

    if (!Array.isArray(window.stockBatches)) window.stockBatches = [];
    window.stockBatches.push(batch);

    if (typeof saveStockBatchToFirestore === "function") {
      await saveStockBatchToFirestore(batch);
    }
    const ud = typeof getSafeUserData === "function" ? getSafeUserData() : null;
    if (ud) {
      ud.stockBatches = window.stockBatches.slice();
    }

    window.closeAddStockModal();
    if (typeof setStockLocationFilter === "function") {
      setStockLocationFilter(location);
    } else if (typeof renderInventoryTab === "function") {
      renderInventoryTab();
    }
  } catch (err) {
    console.error("saveNewStockFromModal failed:", err);
  }
};
function readUserProductsFromStorage() {
  const uid = window.currentUser?.uid || window.auth?.currentUser?.uid || "";
  const key =
    (uid && localStorage.getItem(`${USER_DATA_CACHE_PREFIX}${uid}`) ? `${USER_DATA_CACHE_PREFIX}${uid}` : null) ||
    Object.keys(localStorage).find((k) => k.startsWith(USER_DATA_CACHE_PREFIX));

  if (!key) return { personal: [], global: [] };

  try {
    const parsed = JSON.parse(localStorage.getItem(key) || "{}");
    const personal = [
      ...(Array.isArray(parsed.customProducts) ? parsed.customProducts : []),
      ...(Array.isArray(parsed.products) ? parsed.products : []),
      ...(Array.isArray(parsed.personalProducts) ? parsed.personalProducts : []),
    ];
    const global = [
      ...(Array.isArray(parsed.sharedProducts) ? parsed.sharedProducts : []),
      ...(Array.isArray(parsed.globalProducts) ? parsed.globalProducts : []),
    ];
    return { personal, global };
  } catch (_) {
    return { personal: [], global: [] };
  }
}
// ==================== 14. SETTINGS MODAL ====================
window.openSettingsModal = function (focusSection = null) {
  const t = I18N[currentLang];
  const w = userData.dashboardWidgets || DEFAULT_DASHBOARD_WIDGETS;
  const sched = userData.bodySchedule || { weighFreq: "weekly", weighDay: 1, measureFreq: "monthly", measureDay: 1 };
  const cyc = userData.cycleSettings || { avgCycleLength: 28, avgPeriodLength: 5 };

  const widgetLabels = {
    dailyScore: `🌟 ${t.widgetScoreTitle}`,
    streak: `🔥 ${t.widgetStreakTitle}`,
    steps: `👟 ${t.widgetStepsTitle}`,
    dailyGoals: `🎯 ${t.widgetDailyGoalsTitle}`,
    macros: `🔥 ${t.widgetMacrosTitle}`,
    quickActions: `⚡ ${t.widgetQuickActionsTitle}`,
    cycle: `🌸 ${t.widgetCycleTitle}`,
    body: `📏 ${t.widgetBodyTitle}`,
    goals: `🏆 ${t.widgetGoalsTitle}`,
    fridge: `🍱 ${t.widgetFridgeTitle}`,
    sport: `🏋️ ${t.widgetSportTitle}`,
    prs: `🏆 ${t.widgetPrsTitle}`
  };

  const savedOrder = Array.isArray(userData.dashboardWidgetOrder) ? userData.dashboardWidgetOrder : [...DEFAULT_WIDGET_ORDER];
  tempWidgetOrder = [...savedOrder.filter(k => widgetLabels[k])];
  Object.keys(widgetLabels).forEach(k => { if (!tempWidgetOrder.includes(k)) tempWidgetOrder.push(k); });

  renderSortableDashboardWidgetsList(widgetLabels, w);

  document.getElementById("settingWeighFreq").value = sched.weighFreq || "weekly";
  document.getElementById("settingMeasureFreq").value = sched.measureFreq || "monthly";
  toggleScheduleDaySelectors();
  document.getElementById("settingWeighDay").value = String(sched.weighDay ?? 1);
  document.getElementById("settingMeasureDay").value = String(sched.measureDay ?? 1);

  document.getElementById("settingCycleLength").value = cyc.avgCycleLength || 28;
  document.getElementById("settingPeriodLength").value = cyc.avgPeriodLength || 5;

  document.getElementById("settingWaterGoal").value = userData.waterGoal || 2500;
  document.getElementById("settingTrackWater").checked = shouldTrackWater();
  document.getElementById("settingStepGoal").value = userData.stepGoal || 10000;
  document.getElementById("settingGeminiKey").value = localStorage.getItem("empulse_gemini_api_key") || "";

  renderSortableMealSlots();
  document.getElementById("settingsModal")?.classList.remove("hidden");

  if (focusSection === "dashboard") {
    document.getElementById("settingsDashboardSection")?.scrollIntoView({ behavior: "smooth" });
  }
const _origOpenModal = window.openModal;
if (typeof _origOpenModal === "function" && !window._mealSlotsOpenModalHooked) {
  window._mealSlotsOpenModalHooked = true;
  window.openModal = function (id, ...args) {
    const res = _origOpenModal.apply(this, [id, ...args]);
    if (id === "settingsModal" && typeof renderCustomMealSlotsSettings === "function") {
      renderCustomMealSlotsSettings();
    }
    return res;
  };
}
};

function renderSortableDashboardWidgetsList(widgetLabels, checkedMap) {
  const box = document.getElementById("dashWidgetsCheckboxes");
  if (!box) return;
  box.innerHTML = tempWidgetOrder.map((key, idx) => `
    <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white border border-teal-100 text-xs font-bold text-slate-800">
      <label class="flex items-center gap-2.5 flex-1 min-w-0 cursor-pointer">
        <input type="checkbox" id="chk_dash_${key}" ${checkedMap[key] ? "checked" : ""} class="w-4 h-4 rounded text-teal-600 shrink-0" />
        <span class="truncate">${widgetLabels[key]}</span>
      </label>
      <div class="flex items-center gap-1 shrink-0">
        <button type="button" onclick="moveDashboardWidget(${idx}, -1)" class="w-7 h-7 rounded-lg bg-slate-100 hover:bg-teal-100 text-slate-700 font-extrabold text-xs" ${idx === 0 ? "disabled style='opacity:0.35'" : ""}>↑</button>
        <button type="button" onclick="moveDashboardWidget(${idx}, 1)" class="w-7 h-7 rounded-lg bg-slate-100 hover:bg-teal-100 text-slate-700 font-extrabold text-xs" ${idx === tempWidgetOrder.length - 1 ? "disabled style='opacity:0.35'" : ""}>↓</button>
      </div>
    </div>
  `).join("");
}

window.moveDashboardWidget = function (idx, dir) {
  const targetIdx = idx + dir;
  if (targetIdx < 0 || targetIdx >= tempWidgetOrder.length) return;
  const t = I18N[currentLang];
  const widgetLabels = {
    dailyScore: `🌟 ${t.widgetScoreTitle}`,
    streak: `🔥 ${t.widgetStreakTitle}`,
    steps: `👟 ${t.widgetStepsTitle}`,
    dailyGoals: `🎯 ${t.widgetDailyGoalsTitle}`,
    macros: `🔥 ${t.widgetMacrosTitle}`,
    quickActions: `⚡ ${t.widgetQuickActionsTitle}`,
    cycle: `🌸 ${t.widgetCycleTitle}`,
    body: `📏 ${t.widgetBodyTitle}`,
    goals: `🏆 ${t.widgetGoalsTitle}`,
    fridge: `🍱 ${t.widgetFridgeTitle}`,
    sport: `🏋️ ${t.widgetSportTitle}`,
    prs: `🏆 ${t.widgetPrsTitle}`
  };
  const currentChecks = {};
  tempWidgetOrder.forEach(k => {
    const el = document.getElementById(`chk_dash_${k}`);
    currentChecks[k] = el ? el.checked : !!(userData.dashboardWidgets?.[k]);
  });
  const [moved] = tempWidgetOrder.splice(idx, 1);
  tempWidgetOrder.splice(targetIdx, 0, moved);
  renderSortableDashboardWidgetsList(widgetLabels, currentChecks);
};

window.toggleScheduleDaySelectors = function () {
  const t = I18N[currentLang];
  const wFreq = document.getElementById("settingWeighFreq")?.value;
  const mFreq = document.getElementById("settingMeasureFreq")?.value;

  const wWrap = document.getElementById("weighDayWrap");
  const mWrap = document.getElementById("measureDayWrap");

  wWrap?.classList.toggle("hidden", wFreq === "daily");
  mWrap?.classList.toggle("hidden", mFreq === "daily");

  if (wFreq === "weekly") {
    document.getElementById("lblWeighDay").textContent = t.whichDayLabel;
    document.getElementById("settingWeighDay").innerHTML = t.daysOfWeek.map((d, i) => `<option value="${i}">${d}</option>`).join("");
  } else if (wFreq === "monthly") {
    document.getElementById("lblWeighDay").textContent = t.dayOfMonthLabel;
    document.getElementById("settingWeighDay").innerHTML = Array.from({ length: 28 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join("");
  }

  if (mFreq === "weekly") {
    document.getElementById("lblMeasureDay").textContent = t.whichDayLabel;
    document.getElementById("settingMeasureDay").innerHTML = t.daysOfWeek.map((d, i) => `<option value="${i}">${d}</option>`).join("");
  } else if (mFreq === "monthly") {
    document.getElementById("lblMeasureDay").textContent = t.dayOfMonthLabel;
    document.getElementById("settingMeasureDay").innerHTML = Array.from({ length: 28 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join("");
  }
};

let dragSourceIndex = null;

function renderSortableMealSlots() {
  const t = I18N[currentLang];
  const listEl = document.getElementById("sortableMealSlotsList");
  if (!listEl) return;
  listEl.innerHTML = userData.mealSlots.map((slot, idx) => `
    <div
      class="slot-drag-row flex items-center gap-2 bg-white p-2 rounded-xl border border-slate-200 transition-all"
      data-index="${idx}"
      draggable="true"
      ondragstart="handleSlotDragStart(event, ${idx})"
      ondragover="handleSlotDragOver(event)"
      ondragleave="handleSlotDragLeave(event)"
      ondrop="handleSlotDrop(event, ${idx})"
      ondragend="handleSlotDragEnd(event)"
    >
      <span
        class="touch-handle px-2 py-1 text-slate-400 hover:text-teal-600 font-black text-base select-none"
        ontouchstart="handleTouchStart(event, ${idx})"
        ontouchmove="handleTouchMove(event)"
        ontouchend="handleTouchEnd(event)"
        title="Drag"
      >⋮⋮</span>
      <input
        type="text"
        value="${slot.replace(/"/g, "&quot;")}"
        placeholder="${t.slotPlaceholder}"
        onchange="renameMealSlot(${idx}, this.value)"
        class="flex-1 text-xs font-bold text-slate-800 bg-transparent focus:outline-none"
      />
      <button type="button" onclick="moveMealSlot(${idx}, -1)" class="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold" ${idx === 0 ? "disabled" : ""}>↑</button>
      <button type="button" onclick="moveMealSlot(${idx}, 1)" class="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold" ${idx === userData.mealSlots.length - 1 ? "disabled" : ""}>↓</button>
      <button type="button" onclick="removeMealSlot(${idx})" class="px-2 py-1 rounded-lg bg-rose-50 text-rose-600 text-xs font-bold" ${userData.mealSlots.length <= 1 ? "disabled" : ""}>✕</button>
    </div>
  `).join("");
}

window.handleSlotDragStart = function (e, idx) {
  dragSourceIndex = idx;
  e.currentTarget.classList.add("dragging-slot");
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(idx));
  }
};

window.handleSlotDragOver = function (e) {
  e.preventDefault();
  e.currentTarget.classList.add("drag-over-slot");
};

window.handleSlotDragLeave = function (e) {
  e.currentTarget.classList.remove("drag-over-slot");
};

window.handleSlotDrop = function (e, targetIdx) {
  e.preventDefault();
  e.currentTarget.classList.remove("drag-over-slot");
  if (dragSourceIndex === null || dragSourceIndex === targetIdx) return;
  reorderMealSlotsAndMeals(dragSourceIndex, targetIdx);
  dragSourceIndex = null;
  renderSortableMealSlots();
};

window.handleSlotDragEnd = function (e) {
  e.currentTarget.classList.remove("dragging-slot");
  document.querySelectorAll(".slot-drag-row").forEach(el => el.classList.remove("drag-over-slot"));
};

let touchDragIdx = null;
let touchTargetIdx = null;

window.ontouchstart = function (e, idx) {
  touchDragIdx = idx;
  touchTargetIdx = idx;
  const row = e.currentTarget.closest(".slot-drag-row");
  if (row) row.classList.add("dragging-slot");
};

window.ontouchmove = function (e) {
  if (touchDragIdx === null) return;
  e.preventDefault();
  const touch = e.touches[0];
  const elem = document.elementFromPoint(touch.clientX, touch.clientY);
  const targetRow = elem ? elem.closest(".slot-drag-row") : null;
  document.querySelectorAll(".slot-drag-row").forEach(r => r.classList.remove("drag-over-slot"));
  if (targetRow) {
    targetRow.classList.add("drag-over-slot");
    touchTargetIdx = Number(targetRow.dataset.index);
  }
};

window.handleTouchEnd = function () {
  document.querySelectorAll(".slot-drag-row").forEach(r => r.classList.remove("dragging-slot", "drag-over-slot"));
  if (touchDragIdx !== null && touchTargetIdx !== null && touchDragIdx !== touchTargetIdx) {
    reorderMealSlotsAndMeals(touchDragIdx, touchTargetIdx);
    renderSortableMealSlots();
  }
  touchDragIdx = null;
  touchTargetIdx = null;
};

function reorderMealSlotsAndMeals(fromIdx, toIdx) {
  const [movedSlot] = userData.mealSlots.splice(fromIdx, 1);
  userData.mealSlots.splice(toIdx, 0, movedSlot);

  Object.values(userData.days).forEach(dayObj => {
    if (!dayObj.meals) return;
    const arr = userData.mealSlots.map((_, i) => {
      if (i === toIdx) return dayObj.meals[String(fromIdx)] || [];
      let oldIdx = i;
      if (fromIdx < toIdx && i >= fromIdx && i < toIdx) oldIdx = i + 1;
      else if (fromIdx > toIdx && i > toIdx && i <= fromIdx) oldIdx = i - 1;
      return dayObj.meals[String(oldIdx)] || [];
    });
    const newMeals = {};
    arr.forEach((items, i) => { newMeals[String(i)] = items; });
    dayObj.meals = newMeals;
  });
}

window.moveMealSlot = async function (fromIdx, toIdx) {
  const slots = getMealSlots();
  window._dragMealSlotIdx = null;
  if (fromIdx == null || toIdx < 0 || toIdx >= slots.length || fromIdx === toIdx) return;
  const [moved] = slots.splice(fromIdx, 1);
  slots.splice(toIdx, 0, moved);
  await persistMealSlotsAndRefresh(slots);
};

window.renameMealSlot = function (idx, val) {
  if (val && val.trim()) userData.mealSlots[idx] = val.trim();
};

window.addNewMealSlotRow = function () {
  userData.mealSlots.push(I18N[currentLang].newSlotDefault);
  renderSortableMealSlots();
};

window.removeMealSlot = function (idx) {
  if (userData.mealSlots.length <= 1) return;
  userData.mealSlots.splice(idx, 1);
  renderSortableMealSlots();
};

window.saveSettingsModal = async function () {
  const nextDash = {};
  Object.keys(DEFAULT_DASHBOARD_WIDGETS).forEach(k => {
    const chk = document.getElementById(`chk_dash_${k}`);
    nextDash[k] = chk ? chk.checked : DEFAULT_DASHBOARD_WIDGETS[k];
  });
  userData.dashboardWidgets = nextDash;
  userData.dashboardWidgetOrder = [...tempWidgetOrder];

  userData.bodySchedule = {
    weighFreq: document.getElementById("settingWeighFreq").value,
    weighDay: Number(document.getElementById("settingWeighDay").value || 1),
    measureFreq: document.getElementById("settingMeasureFreq").value,
    measureDay: Number(document.getElementById("settingMeasureDay").value || 1)
  };

  userData.cycleSettings = {
    avgCycleLength: Math.max(20, Math.min(45, Number(document.getElementById("settingCycleLength").value || 28))),
    avgPeriodLength: Math.max(2, Math.min(10, Number(document.getElementById("settingPeriodLength").value || 5)))
  };

  userData.waterGoal = Math.max(500, Number(document.getElementById("settingWaterGoal").value || 2500));
  userData.settings = {
    ...(userData.settings || {}),
    trackWater: Boolean(document.getElementById("settingTrackWater").checked)
  };
  userData.stepGoal = Math.max(1000, Number(document.getElementById("settingStepGoal").value || 10000));
  const keyVal = (document.getElementById("settingGeminiKey").value || "").trim();
  if (keyVal) localStorage.setItem("empulse_gemini_api_key", keyVal);

  await saveUserData(true);
  closeModal("settingsModal");
  renderAllViews();
};

// ==================== 15. AI NUTRITION LABEL SCANNER ====================
window.openScannerModal = function () {
  populateCategoryDropdowns();
  document.getElementById("scannerResultBox")?.classList.add("hidden");
  document.getElementById("scannerLoading")?.classList.add("hidden");
  document.getElementById("scannerModal")?.classList.remove("hidden");
};

window.processLabelImageWithGemini = async function (event) {
  const file = event.target.files?.[0];
  if (!file) return;

  if (!currentUser) {
    showToast(currentLang === "en" ? "Please log in first." : "Log eerst in om te scannen.", "bg-amber-600");
    return;
  }

  document.getElementById("scannerLoading")?.classList.remove("hidden");
  document.getElementById("scannerResultBox")?.classList.add("hidden");

  try {
    const idToken = await currentUser.getIdToken();
    const base64Data = await fileToBase64(file);

    const response = await fetch("/.netlify/functions/scan-label", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${idToken}`
      },
      body: JSON.stringify({
        imageBase64: base64Data,
        mimeType: file.type || "image/jpeg",
        lang: currentLang || "nl"
      })
    });

    const json = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(json.error || `Serverfout (${response.status})`);
    }

    const parsed = json.data || {};
    document.getElementById("scanProdName").value = parsed.name || "Scanned Product";
    document.getElementById("scanKcal").value = Number(parsed.kcal || 0);
    document.getElementById("scanProt").value = Number(parsed.protein || 0);
    document.getElementById("scanCarbs").value = Number(parsed.carbs || 0);
    document.getElementById("scanFat").value = Number(parsed.fat || 0);
    document.getElementById("scanFiber").value = Number(parsed.fiber || 0);
    document.getElementById("scanSalt").value = Number(parsed.salt || 0);

    document.getElementById("scannerLoading")?.classList.add("hidden");
    document.getElementById("scannerResultBox")?.classList.remove("hidden");
  } catch (err) {
    console.error("Label scan error:", err);
    document.getElementById("scannerLoading")?.classList.add("hidden");
    showToast("Scan error: " + err.message, "bg-rose-600");
  } finally {
    // Zodat je eventueel meteen dezelfde of een nieuwe foto opnieuw kunt kiezen
    event.target.value = "";
  }
};

window.saveScannedProduct = async function () {
  const name = (document.getElementById("scanProdName")?.value || "").trim();
  if (!name) return;

  const productObj = {
    id: `scan_${Date.now()}`,
    name,
    category: normalizeCategory(document.getElementById("scanProdCat")?.value || "Overig"),
    kcal: Number(document.getElementById("scanKcal")?.value || 0),
    protein: Number(document.getElementById("scanProt")?.value || 0),
    carbs: Number(document.getElementById("scanCarbs")?.value || 0),
    fat: Number(document.getElementById("scanFat")?.value || 0),
    fiber: Number(document.getElementById("scanFiber")?.value || 0),
    salt: Number(document.getElementById("scanSalt")?.value || 0),
    isCustom: true,
    updatedAt: new Date().toISOString()
  };

  await saveProductToSharedCloud(productObj);
  closeModal("scannerModal");
  renderProductsTab();
  showToast(I18N[currentLang].toastProductSaved, "bg-emerald-600");
};

// ==================== 16. MACRO PROFILES & WEEKLY SCHEDULE ====================
window.openMacroProfilesModal = function () {
  resetMacroProfileForm();
  renderMacroProfilesModalContent();
  document.getElementById("macroProfilesModal")?.classList.remove("hidden");
};

function renderMacroProfilesModalContent() {
  const t = I18N[currentLang];
  const listEl = document.getElementById("macroProfilesList");
  if (listEl) {
    listEl.innerHTML = userData.macroProfiles.map((p, idx) => `
      <div class="flex items-center justify-between p-3 rounded-2xl bg-slate-50 border border-slate-200 text-xs gap-2">
        <div class="min-w-0">
          <div class="font-extrabold text-slate-900 truncate">${escapeHtml(p.name)}</div>
          <div class="text-slate-500">${p.kcal} kcal • P:${p.protein}g • C:${p.carbs}g • F:${p.fat}g • Fib:${p.fiber}g</div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <button onclick="startEditMacroProfile('${p.id}')" class="px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-teal-700 font-bold">✏️ ${t.editBtn}</button>
          ${userData.macroProfiles.length > 1 ? `<button onclick="deleteMacroProfile(${idx})" class="text-rose-500 font-bold px-2">✕</button>` : ""}
        </div>
      </div>
    `).join("");
  }

  const schedGrid = document.getElementById("weeklyScheduleGrid");
  if (schedGrid) {
    schedGrid.innerHTML = t.daysOfWeek.map((dayName, dow) => `
      <div class="flex items-center justify-between text-xs py-1">
        <span class="font-bold text-slate-700">${dayName}</span>
        <select onchange="updateWeeklySchedule(${dow}, this.value)" class="px-2.5 py-1 rounded-xl bg-white border border-teal-200 font-bold text-teal-800">
          ${userData.macroProfiles.map(p => `<option value="${p.id}" ${userData.weeklySchedule[dow] === p.id ? "selected" : ""}>${escapeHtml(p.name)}</option>`).join("")}
        </select>
      </div>
    `).join("");
  }
}

window.startEditMacroProfile = function (profId) {
  const t = I18N[currentLang];
  const prof = userData.macroProfiles.find(p => p.id === profId);
  if (!prof) return;
  document.getElementById("editMacroProfId").value = prof.id;
  document.getElementById("lblNewProfileForm").textContent = t.editProfileForm;
  const cancelBtn = document.getElementById("btnCancelEditProfile");
  if (cancelBtn) {
    cancelBtn.textContent = t.cancel;
    cancelBtn.classList.remove("hidden");
  }
  document.getElementById("btnSaveMacroProfile").textContent = t.updateProfileBtn;

  document.getElementById("newProfName").value = prof.name;
  document.getElementById("newProfKcal").value = prof.kcal;
  document.getElementById("newProfProt").value = prof.protein;
  document.getElementById("newProfCarbs").value = prof.carbs;
  document.getElementById("newProfFat").value = prof.fat;
  document.getElementById("newProfFiber").value = prof.fiber;
};

window.resetMacroProfileForm = function () {
  const t = I18N[currentLang];
  document.getElementById("editMacroProfId").value = "";
  const lbl = document.getElementById("lblNewProfileForm");
  if (lbl) lbl.textContent = t.newProfileForm;
  document.getElementById("btnCancelEditProfile")?.classList.add("hidden");
  const saveBtn = document.getElementById("btnSaveMacroProfile");
  if (saveBtn) saveBtn.textContent = t.saveProfileBtn;

  const nameEl = document.getElementById("newProfName");
  if (nameEl) {
    nameEl.value = "";
    document.getElementById("newProfKcal").value = 2000;
    document.getElementById("newProfProt").value = 150;
    document.getElementById("newProfCarbs").value = 200;
    document.getElementById("newProfFat").value = 65;
    document.getElementById("newProfFiber").value = 30;
  }
};

window.saveMacroProfileForm = async function () {
  const name = (document.getElementById("newProfName")?.value || "").trim();
  if (!name) return;

  const editId = document.getElementById("editMacroProfId")?.value || "";
  const payload = {
    id: editId || `prof_${Date.now()}`,
    name,
    kcal: Number(document.getElementById("newProfKcal")?.value || 2000),
    protein: Number(document.getElementById("newProfProt")?.value || 150),
    carbs: Number(document.getElementById("newProfCarbs")?.value || 200),
    fat: Number(document.getElementById("newProfFat")?.value || 65),
    fiber: Number(document.getElementById("newProfFiber")?.value || 30)
  };

  if (editId) {
    const idx = userData.macroProfiles.findIndex(p => p.id === editId);
    if (idx >= 0) userData.macroProfiles[idx] = payload;
  } else {
    userData.macroProfiles.push(payload);
  }

  await saveUserData(true);
  resetMacroProfileForm();
  renderMacroProfilesModalContent();
  renderDiaryTab();
  renderDashboardTab();
};

window.deleteMacroProfile = async function (idx) {
  userData.macroProfiles.splice(idx, 1);
  await saveUserData(false);
  renderMacroProfilesModalContent();
  renderDiaryTab();
};

window.updateWeeklySchedule = async function (dow, profId) {
  userData.weeklySchedule[dow] = profId;
  await saveUserData(false);
};

// ==================== 17. SPORT, EXERCISE DATABASE, ROUTINES & HYBRID WORKOUT ENGINE ====================
function getAllExerciseObjects() {
  const map = new Map();
  DEFAULT_EXERCISES_CATALOG.forEach((entry) => {
    const [name, category, type, kcalRate] = entry;
    const normType = normalizeExerciseType(type);
    map.set(name.toLowerCase(), {
      name,
      category: normalizeExerciseCategory(category),
      type: normType,
      kcalRate: Number(kcalRate || (normType === "Cardio" ? 420 : 280)),
      regMethod: "",
      prMetrics: [],
      isDefault: true
    });
  });
  exercisesMap.forEach((exObj, key) => {
    if (exObj && exObj.name) {
      const normType = normalizeExerciseType(exObj.type);
      map.set(key, {
        name: exObj.name,
        category: normalizeExerciseCategory(exObj.category),
        type: normType,
        kcalRate: Number(exObj.kcalRate || (normType === "Cardio" ? 420 : 280)),
        regMethod: exObj.regMethod || "",
        prMetrics: Array.isArray(exObj.prMetrics) ? exObj.prMetrics : [],
        isDefault: false
      });
    }
  });
  if (Array.isArray(userData.customExercises)) {
    userData.customExercises.forEach(rawName => {
      const key = String(rawName || "").trim().toLowerCase();
      if (key && !map.has(key)) {
        map.set(key, {
          name: String(rawName).trim(),
          category: "Core / Functional",
          type: "Compound",
          kcalRate: 280,
          regMethod: "",
          prMetrics: [],
          isDefault: false
        });
      }
    });
  }
  if (userData.exerciseCatalogOverrides && typeof userData.exerciseCatalogOverrides === "object") {
    Object.entries(userData.exerciseCatalogOverrides).forEach(([origKey, def]) => {
      if (!def || !def.name) return;
      if (origKey && origKey.toLowerCase() !== def.name.toLowerCase()) {
        map.delete(origKey.toLowerCase());
      }
      const normType = normalizeExerciseType(def.type);
      map.set(def.name.toLowerCase(), {
        name: def.name,
        category: normalizeExerciseCategory(def.category),
        type: normType,
        kcalRate: Number(def.kcalRate || (normType === "Cardio" ? 420 : 280)),
        regMethod: def.regMethod || "",
        prMetrics: Array.isArray(def.prMetrics) ? def.prMetrics : [],
        isDefault: false
      });
    });
  }
  return Array.from(map.values()).sort((a, b) =>
    a.name.localeCompare(b.name, currentLang === "nl" ? "nl" : "en", { sensitivity: "base" })
  );
}

function getAllUniqueExerciseCategories() {
  const set = new Set(EXERCISE_CATEGORIES);
  getAllExerciseObjects().forEach(ex => {
    if (ex.category) set.add(normalizeExerciseCategory(ex.category));
  });
  return Array.from(set);
}

function getAllSortedExercises() {
  return getAllExerciseObjects().map(e => e.name);
}

function getExerciseMeta(exName) {
  if (!exName) return { name: "", category: "Core / Functional", type: "Compound", kcalRate: 280, regMethod: "", prMetrics: [] };
  const found = getAllExerciseObjects().find(e => e.name.toLowerCase() === exName.toLowerCase());
  return found || { name: exName, category: "Core / Functional", type: "Compound", kcalRate: 280, regMethod: "", prMetrics: [] };
}

function populateExerciseFilterDropdowns() {
  const t = I18N[currentLang];
  const cats = getAllUniqueExerciseCategories();
  const catOpts = `<option value="">${t.exerciseCategoryAll}</option>` +
    cats.map(c => `<option value="${c.replace(/"/g, "&quot;")}">${c}</option>`).join("");
  const typeOpts = `<option value="">${t.exerciseTypeAll}</option>` +
    EXERCISE_TYPES.map(tp => `<option value="${tp}">${tp}</option>`).join("");

  ["exerciseDbCategoryFilter", "workoutExCategoryFilter", "routineExCategoryFilter"].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      const prev = el.value;
      el.innerHTML = catOpts;
      if (prev && cats.includes(prev)) el.value = prev;
    }
  });
  const dbTypeEl = document.getElementById("exerciseDbTypeFilter");
  if (dbTypeEl) {
    const prev = dbTypeEl.value;
    dbTypeEl.innerHTML = typeOpts;
    if (prev) dbTypeEl.value = prev;
  }

  const editCatEl = document.getElementById("editExerciseCategorySelect");
  if (editCatEl) editCatEl.innerHTML = cats.map(c => `<option value="${c.replace(/"/g, "&quot;")}">${c}</option>`).join("");
  const editTypeEl = document.getElementById("editExerciseTypeSelect");
  if (editTypeEl) editTypeEl.innerHTML = EXERCISE_TYPES.map(tp => `<option value="${tp}">${tp}</option>`).join("");
}

function populateExerciseSelect(selectId = "exerciseSelect", searchQuery = "", categoryFilter = "") {
  const t = I18N[currentLang];
  const allObjs = getAllExerciseObjects();
  const q = (searchQuery || "").toLowerCase().trim();
  const normCat = categoryFilter ? normalizeExerciseCategory(categoryFilter).toLowerCase() : "";
  const filtered = allObjs.filter(ex => {
    const matchQ = !q || ex.name.toLowerCase().includes(q) || ex.category.toLowerCase().includes(q);
    const matchCat = !normCat || normalizeExerciseCategory(ex.category).toLowerCase() === normCat;
    return matchQ && matchCat;
  });

  const lbl = document.getElementById("lblExerciseSelect");
  if (lbl && selectId === "exerciseSelect") lbl.textContent = `${t.exerciseSelect} (${filtered.length}/${allObjs.length})`;
  const sel = document.getElementById(selectId);
  if (sel) {
    const currentVal = sel.value;
    if (filtered.length === 0) {
      sel.innerHTML = `<option value="">—</option>`;
    } else {
      sel.innerHTML = filtered.map(ex => `<option value="${escapeHtml(ex.name)}">${escapeHtml(ex.name)} (${escapeHtml(ex.category)})</option>`).join("");
     const prevVal = currentVal;

if (currentVal && filtered.some(ex => ex.name === currentVal)) {
  sel.value = currentVal;
} else if (sel.options.length > 0) {
  sel.selectedIndex = 0;
}

if (prevVal !== sel.value && selectId === "exerciseSelect") {
  onWorkoutExerciseSelected();
}
    }
  }
  if (selectId === "exerciseSelect") onWorkoutExerciseSelected();
}

window.filterWorkoutExerciseSelect = function () {
  const q = document.getElementById("workoutExSearchInput")?.value || "";
  const cat = document.getElementById("workoutExCategoryFilter")?.value || "";
  populateExerciseSelect("exerciseSelect", q, cat);
};

window.filterRoutineExerciseSelect = function () {
  const q = document.getElementById("routineExSearchInput")?.value || "";
  const cat = document.getElementById("routineExCategoryFilter")?.value || "";
  populateExerciseSelect("routineExerciseSelect", q, cat);
};

function estimateWorkoutKcal(meta, isCardio, durationMinutes, setsDetail) {
  const rate = Number(meta?.kcalRate || (isCardio ? 420 : 280));
  if (isCardio) {
    const mins = Math.max(1, Number(durationMinutes || 30));
    return Math.round((rate / 60) * mins);
  }
  const setCount = Math.max(1, Array.isArray(setsDetail) ? setsDetail.length : 1);
  const estMinutes = setCount * 2.5;
  return Math.max(10, Math.round((rate / 60) * estMinutes));
}

window.updateAutoEstimatedKcal = function () {
  const exName = document.getElementById("exerciseSelect")?.value || "";
  const meta = getExerciseMeta(exName);
  const isCardio = meta.type === "Cardio";
  const mins = Number(document.getElementById("cardioMinutesInput")?.value || 30);
  const badge = document.getElementById("autoEstimatedKcalBadge");
  if (badge) {
    const est = estimateWorkoutKcal(meta, isCardio, mins, tempWorkoutSets);
    badge.textContent = `~${est} kcal`;
  }
};

window.toggleWorkoutExtraDetails = function (forceState = null) {
  workoutExtraDetailsOpen = typeof forceState === "boolean" ? forceState : !workoutExtraDetailsOpen;
  const body = document.getElementById("workoutExtraDetailsBody");
  const chev = document.getElementById("extraDetailsChevron");
  if (body) body.classList.toggle("hidden", !workoutExtraDetailsOpen);
  if (chev) chev.textContent = workoutExtraDetailsOpen ? "▴" : "▾";
};

function renderWorkoutExtraDetailsHtml(rounds = 0, work = 30, rest = 30) {
  const t = I18N[currentLang];
  return `
    <div class="grid grid-cols-3 gap-2 pt-1 text-xs">
      <div>
        <label class="block text-[10px] font-bold text-slate-600 mb-1">${t.intRounds}</label>
        <input type="number" id="intRounds" min="0" value="${rounds}" onchange="updateAutoEstimatedKcal()" class="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-extrabold text-center" />
      </div>
      <div>
        <label class="block text-[10px] font-bold text-slate-600 mb-1">${t.intWork}</label>
        <input type="number" id="intWorkSec" min="5" value="${work}" class="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-extrabold text-center" />
      </div>
      <div>
        <label class="block text-[10px] font-bold text-slate-600 mb-1">${t.intRest}</label>
        <input type="number" id="intRestSec" min="0" value="${rest}" class="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-extrabold text-center" />
      </div>
    </div>
  `;
}

window.onWorkoutExerciseSelected = function () {
  const t = I18N[currentLang];
  const exName = document.getElementById("exerciseSelect")?.value || "";
  const meta = getExerciseMeta(exName);
  const badge = document.getElementById("selectedExerciseMetaBadge");
  if (badge) {
    badge.innerHTML = exName
      ? `🏷️ <span class="text-slate-700">${escapeHtml(meta.category)}</span> • <span class="px-2 py-0.5 rounded-full ${meta.type === "Cardio" ? "bg-sky-100 text-sky-800" : "bg-teal-100 text-teal-800"}">${escapeHtml(meta.type)}</span>`
      : "";
  }

  const logicNote = document.getElementById("selectedExerciseLogicNote");
  if (logicNote) {
    if (meta.type === "Cardio") {
      logicNote.textContent = t.cardioLogicNote || "Log duur in minuten; calorie-indicatie wordt automatisch berekend.";
      logicNote.classList.remove("hidden");
    } else if (exName) {
      logicNote.textContent = t.strengthLogicNote || "Log sets met herhalingen en gewicht (kg); hoogste gewicht wordt automatisch vergeleken met je PR.";
      logicNote.classList.remove("hidden");
    } else {
      logicNote.classList.add("hidden");
    }
  }

  const isCardio = meta.type === "Cardio";
  const dynArea = document.getElementById("dynamicStandardFieldsArea");
  if (dynArea) {
    if (isCardio) {
      const currentMins = Number(document.getElementById("cardioMinutesInput")?.value || 30);
      dynArea.innerHTML = `
        <div class="rounded-2xl bg-sky-50/80 border border-sky-200 p-3 space-y-2">
          <label id="lblCardioDuration" class="block text-xs font-extrabold text-sky-950">${t.cardioDurationLabel}</label>
          <div class="flex items-center gap-2">
            <input type="number" id="cardioMinutesInput" min="1" value="${currentMins}" oninput="updateAutoEstimatedKcal()" onchange="updateAutoEstimatedKcal()" class="w-28 px-3 py-2 rounded-xl bg-white border border-sky-300 text-sm font-black text-center" />
            <span id="lblCardioMinutesUnit" class="text-xs font-bold text-sky-900">${t.cardioMinutesUnit}</span>
          </div>
        </div>
      `;
    } else {
      dynArea.innerHTML = `
        <div class="rounded-2xl bg-slate-50 border border-slate-200 p-3 space-y-2.5">
          <div class="flex items-center justify-between">
            <span class="text-xs font-extrabold text-slate-800">${t.setsHeadingLabel || "Sets"}</span>
            <button type="button" onclick="addWorkoutSetRow()" class="px-2.5 py-1 rounded-xl bg-teal-600 text-white text-xs font-extrabold">${t.addSetBtn || "+ Set"}</button>
          </div>
          <div id="workoutSetsRowsContainer" class="space-y-1.5"></div>
        </div>
      `;
      renderWorkoutSetRows();
    }
  }

  const currentChSel = document.getElementById("workoutChallengeSelect")?.value || "";
  const currentChVal = document.getElementById("workoutChallengeValueInput")?.value || "";
  renderWorkoutChallengeSelector(currentChSel, currentChVal);

  updateAutoEstimatedKcal();
};

function getPrMetricOptions(type) {
  if (type === "Cardio") {
    return [
      { id: "longest_duration", label: "Langste duur (min)" },
      { id: "highest_kcal", label: "Hoogste kcal-schatting" }
    ];
  }
  return [
    { id: "max_weight", label: "Hoogste gewicht (kg)" },
    { id: "max_reps", label: "Meeste herhalingen (reps)" },
    { id: "total_volume", label: "Hoogste set-volume (reps × kg)" }
  ];
}

window.onEditorTypeChanged = function () {
  const type = document.getElementById("editExerciseTypeSelect")?.value || "Compound";
  const regSel = document.getElementById("editExerciseRegMethodSelect");
  if (regSel) {
    if (type === "Cardio") {
      regSel.innerHTML = `
        <option value="duration_min">Duur (min)</option>
        <option value="intervals">Intervallen / Ronden</option>
      `;
    } else {
      regSel.innerHTML = `
        <option value="sets_reps_kg">Sets × Reps × Kg</option>
        <option value="bodyweight_reps">Sets × Reps (Bodyweight)</option>
      `;
    }
  }
  renderPrConfigCheckboxes();
};

window.renderPrConfigCheckboxes = function (selectedMetrics = null) {
  const box = document.getElementById("prMetricCheckboxesContainer");
  if (!box) return;
  const type = document.getElementById("editExerciseTypeSelect")?.value || "Compound";
  const opts = getPrMetricOptions(type);
  const activeSet = new Set(
    Array.isArray(selectedMetrics) && selectedMetrics.length > 0
      ? selectedMetrics
      : [opts[0].id]
  );

  box.innerHTML = opts.map(opt => `
    <label class="flex items-center gap-2 text-xs font-bold text-amber-950 bg-white/80 px-2.5 py-1.5 rounded-xl border border-amber-200/70 cursor-pointer">
      <input type="checkbox" name="prMetricOpt" value="${opt.id}" ${activeSet.has(opt.id) ? "checked" : ""} class="rounded text-amber-600" />
      <span>${opt.label}</span>
    </label>
  `).join("");
};

window.openExerciseEditorModal = function (exerciseName = null, returnToWorkout = false) {
  const t = I18N[currentLang];
  populateExerciseFilterDropdowns();
  document.getElementById("exerciseEditorModalTitle").textContent = t.editExerciseModalTitle;
  document.getElementById("returnToWorkoutAfterExSave").value = returnToWorkout ? "1" : "0";

  if (exerciseName) {
    const meta = getExerciseMeta(exerciseName);
    document.getElementById("editExerciseOriginalName").value = meta.name;
    document.getElementById("editExerciseNameInput").value = meta.name;
    document.getElementById("editExerciseCategorySelect").value = EXERCISE_CATEGORIES.includes(meta.category) ? meta.category : "Core / Functional";
    document.getElementById("editExerciseTypeSelect").value = EXERCISE_TYPES.includes(meta.type) ? meta.type : "Compound";
    onEditorTypeChanged();
    const regSel = document.getElementById("editExerciseRegMethodSelect");
    if (regSel && meta.regMethod) regSel.value = meta.regMethod;
    const kcalInput = document.getElementById("editExerciseKcalRateInput");
    if (kcalInput) kcalInput.value = Number(meta.kcalRate || (meta.type === "Cardio" ? 420 : 280));
    renderPrConfigCheckboxes(meta.prMetrics);
  } else {
    document.getElementById("editExerciseOriginalName").value = "";
    document.getElementById("editExerciseNameInput").value = "";
    document.getElementById("editExerciseCategorySelect").value = "Legs & Glutes";
    document.getElementById("editExerciseTypeSelect").value = "Compound";
    onEditorTypeChanged();
    const kcalInput = document.getElementById("editExerciseKcalRateInput");
    if (kcalInput) kcalInput.value = 280;
    renderPrConfigCheckboxes();
  }
  document.getElementById("exerciseEditorModal")?.classList.remove("hidden");
};

window.saveExerciseDefinition = async function () {
  const t = I18N[currentLang];
  const origName = (document.getElementById("editExerciseOriginalName")?.value || "").trim();
  const newName = (document.getElementById("editExerciseNameInput")?.value || "").trim();
  const category = document.getElementById("editExerciseCategorySelect")?.value || "Core / Functional";
  const type = document.getElementById("editExerciseTypeSelect")?.value || "Compound";
  const regMethod = document.getElementById("editExerciseRegMethodSelect")?.value || "";
  const kcalRate = Math.max(50, Number(document.getElementById("editExerciseKcalRateInput")?.value || (type === "Cardio" ? 420 : 280)));
  const prMetrics = Array.from(document.querySelectorAll('input[name="prMetricOpt"]:checked')).map(el => el.value);
  if (!newName) return;

  const allObjs = getAllExerciseObjects();
  const duplicate = allObjs.some(
    ex => ex.name.toLowerCase() === newName.toLowerCase() && ex.name.toLowerCase() !== origName.toLowerCase()
  );
  if (duplicate) {
    showToast(t.toastDuplicateExercise, "bg-rose-600");
    return;
  }

  if (!userData.exerciseCatalogOverrides || typeof userData.exerciseCatalogOverrides !== "object") {
    userData.exerciseCatalogOverrides = {};
  }
  if (origName && origName.toLowerCase() !== newName.toLowerCase()) {
    delete userData.exerciseCatalogOverrides[origName.toLowerCase()];
    userData.workouts.forEach(w => { if (w.exercise === origName) w.exercise = newName; });
    userData.workoutRoutines.forEach(r => r.exercises.forEach(ex => { if (ex.exercise === origName) ex.exercise = newName; }));
  }

  const defObj = { name: newName, category, type, kcalRate, regMethod, prMetrics };
  userData.exerciseCatalogOverrides[newName.toLowerCase()] = defObj;
  await saveExerciseToSharedCloud(defObj, origName);
  await saveUserData(false);
  closeModal("exerciseEditorModal");

  populateExerciseFilterDropdowns();
  filterWorkoutExerciseSelect();
  filterRoutineExerciseSelect();
  renderExerciseDatabaseList();
  renderSportTab();

  if (document.getElementById("returnToWorkoutAfterExSave")?.value === "1") {
    document.getElementById("workoutExSearchInput").value = "";
    document.getElementById("workoutExCategoryFilter").value = "";
    populateExerciseSelect("exerciseSelect", "", "");
    document.getElementById("exerciseSelect").value = newName;
    onWorkoutExerciseSelected();
  }
  showToast(t.toastExerciseUpdated, "bg-teal-600");
};

window.renderExerciseDatabaseList = function () {
  const t = I18N[currentLang];
  const box = document.getElementById("exerciseDatabaseList");
  if (!box) return;
  const q = (document.getElementById("exerciseDbSearchInput")?.value || "").toLowerCase().trim();
  const catFilter = document.getElementById("exerciseDbCategoryFilter")?.value || "";
  const typeFilter = document.getElementById("exerciseDbTypeFilter")?.value || "";

  const normCatFilter = catFilter ? normalizeExerciseCategory(catFilter).toLowerCase() : "";
  const normTypeFilter = typeFilter ? normalizeExerciseType(typeFilter).toLowerCase() : "";
  const filtered = getAllExerciseObjects().filter(ex => {
    const matchQ = !q || ex.name.toLowerCase().includes(q) || ex.category.toLowerCase().includes(q) || ex.type.toLowerCase().includes(q);
    const matchCat = !normCatFilter || normalizeExerciseCategory(ex.category).toLowerCase() === normCatFilter;
    const matchType = !normTypeFilter || normalizeExerciseType(ex.type).toLowerCase() === normTypeFilter;
    return matchQ && matchCat && matchType;
  });

  box.innerHTML = filtered.map(ex => `
    <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-100 text-xs">
      <div class="min-w-0 flex-1">
        <div class="font-extrabold text-slate-900 truncate">${escapeHtml(ex.name)}</div>
        <div class="flex items-center gap-1.5 mt-0.5 flex-wrap">
          <span class="px-2 py-0.5 rounded-full bg-slate-200/80 text-slate-700 text-[10px] font-bold">${escapeHtml(ex.category)}</span>
          <span class="px-2 py-0.5 rounded-full ${ex.type === "Cardio" ? "bg-sky-100 text-sky-800" : "bg-teal-100 text-teal-800"} text-[10px] font-bold">${escapeHtml(ex.type)}</span>
          <span class="text-[10px] font-semibold text-amber-800">~${ex.kcalRate || (ex.type === "Cardio" ? 420 : 280)} kcal/u</span>
        </div>
      </div>
      <button type="button" onclick="openExerciseEditorModal('${ex.name.replace(/'/g, "\\'")}', false)" class="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-teal-300 text-slate-700 font-bold text-[11px] shrink-0">✏️ ${t.editBtn}</button>
    </div>
  `).join("");
};

function renderWorkoutSetRows() {
  const t = I18N[currentLang];
  const box = document.getElementById("workoutSetsRowsContainer");
  if (!box) return;
  box.innerHTML = tempWorkoutSets.map((s, idx) => `
    <div class="grid grid-cols-12 gap-1.5 items-center bg-white p-2 rounded-xl border border-slate-200">
      <span class="col-span-3 text-[11px] font-extrabold text-slate-600 pl-1">${t.setRowLabel.replace("{0}", idx + 1)}</span>
      <div class="col-span-4">
        <input type="number" step="1" min="0" value="${s.reps}" placeholder="${t.repsOrMins}"
          onchange="updateWorkoutSetVal(${idx}, 'reps', this.value)"
          class="w-full px-2 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-extrabold text-center" />
        <span class="block text-[9px] text-center text-slate-400 font-bold mt-0.5">${t.repsOrMins}</span>
      </div>
      <div class="col-span-4">
        <input type="number" step="0.5" min="0" value="${s.weight}" placeholder="${t.weightOrIncline}"
          onchange="updateWorkoutSetVal(${idx}, 'weight', this.value)"
          class="w-full px-2 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-extrabold text-center" />
        <span class="block text-[9px] text-center text-slate-400 font-bold mt-0.5">${t.weightOrIncline}</span>
      </div>
      <div class="col-span-1 text-right">
        ${tempWorkoutSets.length > 1
          ? `<button type="button" onclick="removeWorkoutSetRow(${idx})" class="text-rose-500 font-extrabold text-xs px-1">✕</button>`
          : ""}
      </div>
    </div>
  `).join("");
}

window.addWorkoutSetRow = function () {
  const last = tempWorkoutSets[tempWorkoutSets.length - 1] || { reps: 10, weight: 20 };
  tempWorkoutSets.push({ reps: last.reps, weight: last.weight });
  renderWorkoutSetRows();
  updateAutoEstimatedKcal();
};

window.removeWorkoutSetRow = function (idx) {
  if (tempWorkoutSets.length <= 1) return;
  tempWorkoutSets.splice(idx, 1);
  renderWorkoutSetRows();
  updateAutoEstimatedKcal();
};

window.updateWorkoutSetVal = function (idx, field, val) {
  if (!tempWorkoutSets[idx]) return;
  tempWorkoutSets[idx][field] = Number(val || 0);
  updateAutoEstimatedKcal();
};

function formatWorkoutSetsSummary(w) {
  const meta = getExerciseMeta(w.exercise);
  if (w.isCardio || meta.type === "Cardio") {
    const mins = Number(w.durationMinutes || w.reps || 30);
    return `⏱️ ${mins} ${I18N[currentLang].cardioMinutesUnit}`;
  }
  if (Array.isArray(w.setsDetail) && w.setsDetail.length > 0) {
    return w.setsDetail.map((s, i) => `S${i + 1}: ${s.reps}×${s.weight}kg`).join(" • ");
  }
  return `${w.sets || 1} × ${w.reps || 0} @ ${w.weight || 0}kg`;
}

function getChallengeTxt() {
  const lang = typeof currentLang !== "undefined" && currentLang === "en" ? "en" : "nl";
  return (typeof I18N !== "undefined" && I18N?.[lang]?.challenges) || {};
}

function getChallengeMetricMeta(metricType) {
  const tx = getChallengeTxt();
  switch (metricType) {
    case "steps":
      return {
        label: tx.metricStepsLabel || "Trappen / treden",
        unit: tx.metricStepsUnit || "trappen",
        field: "steps"
      };
    case "distance_km":
      return {
        label: tx.metricDistanceLabel || "Afstand",
        unit: tx.metricDistanceUnit || "km",
        field: "distanceKm"
      };
    case "duration_min":
    default:
      return {
        label: tx.metricDurationLabel || "Duur",
        unit: tx.metricDurationUnit || "min",
        field: "durationMinutes"
      };
  }
}

function getMatchingActiveChallengesForExercise(exerciseName) {
  ensureChallengesInitialized();
  const normEx = String(exerciseName || "").trim().toLowerCase();
  return (userData.challenges || []).filter(c => {
    if (c.status === "archived" || c.archived) return false;
    if (!normEx) return true;
    return !c.exerciseName || String(c.exerciseName).trim().toLowerCase() === normEx;
  });
}

function renderWorkoutChallengeSelector(selectedChallengeId = "", initChallengeValue = "") {
  const container = document.getElementById("workoutChallengeContainer");
  if (!container) return;

  ensureChallengesInitialized();
  const t = (typeof I18N !== "undefined" && I18N[currentLang]) ? I18N[currentLang] : {};
  const tx = getChallengeTxt();
  const selectedEx = document.getElementById("exerciseSelect")?.value || "";

  const activeChallenges = (userData.challenges || []).filter(c => c.status !== "archived" && !c.archived);
  if (activeChallenges.length === 0) {
    container.innerHTML = "";
    container.classList.add("hidden");
    return;
  }

  // Filter op oefening, maar behoud een al geselecteerde challenge altijd in de lijst
  const matching = activeChallenges.filter(c =>
    String(c.id) === String(selectedChallengeId) ||
    !c.exerciseName ||
    String(c.exerciseName).trim().toLowerCase() === selectedEx.trim().toLowerCase()
  );

  if (matching.length === 0) {
    container.innerHTML = "";
    container.classList.add("hidden");
    return;
  }

  const labelText = t.optionalChallengeLabel || "Challenge koppelen (optioneel)";
  const noneText = t.regularSessionOption || "Geen challenge (reguliere sessie)";

  const optionsHtml = matching.map(ch => {
    const id = String(ch.id);
    const title = escapeHtml(ch.title || ch.name || "Challenge");
    const meta = getChallengeMetricMeta(ch.metricType);
    const rules = [
      ch.targetMinutes ? `${ch.targetMinutes} ${tx.metricDurationUnit || "min"}` : null,
      ch.targetIncline !== null && ch.targetIncline !== undefined ? `${tx.inclineLabel || "helling"} ${ch.targetIncline}°` : null
    ].filter(Boolean).join(" • ");
    const suffix = rules ? ` (${escapeHtml(rules)} — ${escapeHtml(meta.unit)})` : ` (${escapeHtml(meta.unit)})`;
    const selectedAttr = id === String(selectedChallengeId) ? "selected" : "";
    return `<option value="${escapeHtml(id)}" ${selectedAttr}>${title}${suffix}</option>`;
  }).join("");

  container.innerHTML = `
    <div class="rounded-2xl bg-amber-50/70 border border-amber-200 p-3 space-y-2.5">
      <div>
        <label for="workoutChallengeSelect" class="block text-xs font-extrabold text-amber-950 mb-1">
          🏅 ${escapeHtml(labelText)}
        </label>
        <select id="workoutChallengeSelect" onchange="onWorkoutChallengeChanged()" class="w-full px-3 py-2 rounded-xl border border-amber-300 bg-white text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500">
          <option value="">${escapeHtml(noneText)}</option>
          ${optionsHtml}
        </select>
      </div>
      <div id="workoutChallengeMetricWrap" class="hidden"></div>
    </div>
  `;
  container.classList.remove("hidden");
  onWorkoutChallengeChanged(initChallengeValue);
}

window.onWorkoutChallengeChanged = function (presetValue = null) {
  const wrap = document.getElementById("workoutChallengeMetricWrap");
  const sel = document.getElementById("workoutChallengeSelect");
  if (!wrap || !sel) return;

  const chId = sel.value;
  if (!chId) {
    wrap.innerHTML = "";
    wrap.classList.add("hidden");
    return;
  }

  const ch = (userData.challenges || []).find(c => String(c.id) === String(chId));
  if (!ch) {
    wrap.innerHTML = "";
    wrap.classList.add("hidden");
    return;
  }

  const t = (typeof I18N !== "undefined" && I18N[currentLang]) ? I18N[currentLang] : {};
  const tx = getChallengeTxt();
  const meta = getChallengeMetricMeta(ch.metricType);

  // Stel eventuele vaste duur van de challenge alvast in op cardioMinutesInput
  if (ch.targetMinutes) {
    const minsInput = document.getElementById("cardioMinutesInput");
    if (minsInput && (!minsInput.value || Number(minsInput.value) === 30)) {
      minsInput.value = Number(ch.targetMinutes);
      if (typeof updateAutoEstimatedKcal === "function") updateAutoEstimatedKcal();
    }
  }

  if (ch.metricType === "duration_min") {
    const infoHint = ch.targetIncline !== null && ch.targetIncline !== undefined
      ? ` (${escapeHtml(tx.inclineLabel || "helling")} ${ch.targetIncline}°)`
      : "";
    wrap.innerHTML = `
      <p class="text-[11px] font-semibold text-amber-900">
        ⏱️ ${escapeHtml(meta.label)} wordt automatisch overgenomen uit de ingevulde duur in minuten${infoHint}.
      </p>
    `;
    wrap.classList.remove("hidden");
    return;
  }

  const placeholder = ch.metricType === "steps"
    ? (t.placeholderSteps || "Bijv. 850")
    : (t.placeholderDistance || "Bijv. 3.2");
  const stepAttr = ch.metricType === "steps" ? "1" : "0.01";
  const currentVal = presetValue !== null && presetValue !== ""
    ? presetValue
    : (document.getElementById("workoutChallengeValueInput")?.value || "");

  wrap.innerHTML = `
    <label for="workoutChallengeValueInput" class="block text-[11px] font-extrabold text-amber-950 mb-1">
      ${escapeHtml(meta.label)} (${escapeHtml(meta.unit)})
    </label>
    <input
      type="number"
      id="workoutChallengeValueInput"
      step="${stepAttr}"
      min="0"
      value="${escapeHtml(currentVal)}"
      placeholder="${escapeHtml(placeholder)}"
      class="w-full px-3 py-2 rounded-xl bg-white border border-amber-300 text-xs font-extrabold text-slate-900"
    />
  `;
  wrap.classList.remove("hidden");
};

window.openWorkoutModalForChallenge = function (challengeId) {
  if (typeof ensureChallengesInitialized === "function") {
    ensureChallengesInitialized();
  }
  const challenges = Array.isArray(userData?.challenges) ? userData.challenges : [];
  const ch = challenges.find(c => String(c?.id) === String(challengeId));
  window.openWorkoutModal(null, challengeId, ch?.exerciseName || "");
};

window.openWorkoutModal = function (workoutId = null, preselectedChallengeId = "", preselectedExercise = "") {
  const t = (typeof I18N !== "undefined" && I18N?.[currentLang]) ? I18N[currentLang] : (I18N?.nl || {});

  if (typeof populateExerciseFilterDropdowns === "function") {
    populateExerciseFilterDropdowns();
  }

  const searchInput = document.getElementById("workoutExSearchInput");
  if (searchInput) searchInput.value = "";
  const catFilter = document.getElementById("workoutExCategoryFilter");
  if (catFilter) catFilter.value = "";

  if (typeof populateExerciseSelect === "function") {
    populateExerciseSelect("exerciseSelect", "", "");
  }

  const ensureOptionExists = (exerciseName) => {
    const selectEl = document.getElementById("exerciseSelect");
    if (!selectEl || !exerciseName) return;
    const exists = Array.from(selectEl.options).some(opt => opt.value === exerciseName);
    if (!exists) {
      const opt = document.createElement("option");
      opt.value = exerciseName;
      opt.textContent = exerciseName;
      selectEl.appendChild(opt);
    }
    selectEl.value = exerciseName;
  };

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el && val !== undefined) el.textContent = String(val);
  };
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  };

  let initRounds = 0, initWork = 30, initRest = 30;
  let initMins = 30;
  let initChallengeId = preselectedChallengeId || "";
  let initChallengeVal = "";

  const workouts = Array.isArray(userData?.workouts) ? userData.workouts : [];
  const challenges = Array.isArray(userData?.challenges) ? userData.challenges : [];

  if (workoutId) {
    const w = workouts.find(item => String(item?.id) === String(workoutId));
    if (!w) return;

    setText("workoutModalTitle", t.editWorkoutModalTitle || t.workoutModalTitle || "Workout bewerken");
    setVal("editWorkoutId", String(w.id ?? ""));

    if (w.exercise) {
      ensureOptionExists(String(w.exercise));
    }

    initMins = Number(w.durationMinutes || w.reps || 30) || 30;
    initChallengeId = w.challengeId || "";
    initChallengeVal = w.challengeValue ?? w.steps ?? w.distanceKm ?? "";

    if (Array.isArray(w.setsDetail) && w.setsDetail.length > 0) {
      tempWorkoutSets = w.setsDetail.map(s => ({
        reps: Number(s?.reps || 0) || 0,
        weight: Number(s?.weight || 0) || 0
      }));
    } else {
      const cnt = Math.max(1, Number(w.sets || 1) || 1);
      tempWorkoutSets = Array.from({ length: cnt }, () => ({
        reps: Number(w.reps || 10) || 10,
        weight: Number(w.weight || 0) || 0
      }));
    }

    initRounds = Number(w.interval?.rounds || 0) || 0;
    initWork = Number(w.interval?.work || 30) || 30;
    initRest = Number(w.interval?.rest || 30) || 30;
  } else {
    setText("workoutModalTitle", t.workoutModalTitle || "Nieuwe workout");
    setVal("editWorkoutId", "");
    initMins = 30;
    tempWorkoutSets = [{ reps: 10, weight: 20 }];

    if (preselectedExercise) {
      ensureOptionExists(String(preselectedExercise));
    }

    if (initChallengeId) {
      const ch = challenges.find(c => String(c?.id) === String(initChallengeId));
      if (ch?.targetMinutes) initMins = Number(ch.targetMinutes) || 30;
    }
  }

  if (typeof onWorkoutExerciseSelected === "function") onWorkoutExerciseSelected();

  const minsInput = document.getElementById("cardioMinutesInput");
  if (minsInput) minsInput.value = initMins;

  if (typeof renderWorkoutChallengeSelector === "function") {
    renderWorkoutChallengeSelector(initChallengeId, initChallengeVal);
  }

  const extraBody = document.getElementById("workoutExtraDetailsBody");
  if (extraBody && typeof renderWorkoutExtraDetailsHtml === "function") {
    extraBody.innerHTML = renderWorkoutExtraDetailsHtml(initRounds, initWork, initRest);
  }

  if (typeof toggleWorkoutExtraDetails === "function") {
    toggleWorkoutExtraDetails(initRounds > 0);
  }
  if (typeof updateAutoEstimatedKcal === "function") {
    updateAutoEstimatedKcal();
  }

  document.getElementById("workoutModal")?.classList.remove("hidden");
};

window.saveWorkoutLog = async function () {
  const editId = document.getElementById("editWorkoutId")?.value || "";
  const exercise = document.getElementById("exerciseSelect")?.value || "";
  if (!exercise) return;
  const meta = getExerciseMeta(exercise);
  const isCardio = meta.type === "Cardio";

  let setsDetail = [];
  let sets = 1;
  let maxWeight = 0;
  let avgReps = 0;
  let durationMinutes = 0;

  if (isCardio) {
    durationMinutes = Math.max(1, Number(document.getElementById("cardioMinutesInput")?.value || 30));
    avgReps = durationMinutes;
    setsDetail = [{ reps: durationMinutes, weight: 0 }];
  } else {
    setsDetail = tempWorkoutSets.map(s => ({
      reps: Number(s.reps || 0),
      weight: Number(s.weight || 0)
    }));
    sets = setsDetail.length;
    maxWeight = setsDetail.reduce((m, s) => Math.max(m, s.weight), 0);
    avgReps = setsDetail.length ? Math.round(setsDetail.reduce((sum, s) => sum + s.reps, 0) / setsDetail.length) : 0;
  }

  // Challenge-koppeling uitlezen
  ensureChallengesInitialized();
  const selectedChallengeId = document.getElementById("workoutChallengeSelect")?.value || "";
  const linkedChallenge = selectedChallengeId
    ? (userData.challenges || []).find(c => String(c.id) === String(selectedChallengeId))
    : null;

  let challengeValue = null;
  let stepsVal = null;
  let distanceKmVal = null;
  let isChallengePr = false;

  if (linkedChallenge) {
    const chMeta = getChallengeMetricMeta(linkedChallenge.metricType);
    if (linkedChallenge.metricType === "duration_min") {
      challengeValue = durationMinutes || avgReps;
    } else {
      const rawVal = Number(document.getElementById("workoutChallengeValueInput")?.value || 0);
      challengeValue = rawVal > 0 ? rawVal : 0;
      if (linkedChallenge.metricType === "steps") stepsVal = challengeValue;
      if (linkedChallenge.metricType === "distance_km") distanceKmVal = challengeValue;
    }

    const prevBest = (userData.workouts || [])
      .filter(w => String(w.challengeId) === String(linkedChallenge.id) && String(w.id) !== String(editId))
      .reduce((maxVal, w) => Math.max(maxVal, Number(w[chMeta.field] ?? w.challengeValue ?? 0)), 0);

    if (challengeValue > 0 && challengeValue > prevBest) {
      isChallengePr = true;
    }
  }

  const rounds = Number(document.getElementById("intRounds")?.value || 0);
  const work = Number(document.getElementById("intWorkSec")?.value || 30);
  const rest = Number(document.getElementById("intRestSec")?.value || 30);
  const estimatedKcal = estimateWorkoutKcal(meta, isCardio, durationMinutes, setsDetail);

  const prevMax = isCardio ? 0 : userData.workouts
    .filter(w => w.exercise === exercise && String(w.id) !== String(editId))
    .reduce((m, w) => Math.max(m, Number(w.weight || 0)), 0);
  const isPr = (!isCardio && maxWeight > 0 && maxWeight > prevMax) || isChallengePr;

  const payloadFields = {
    exercise,
    isCardio,
    durationMinutes,
    sets,
    reps: avgReps,
    weight: maxWeight,
    setsDetail,
    estimatedKcal,
    interval: rounds > 0 ? { rounds, work, rest } : null,
    challengeId: linkedChallenge ? linkedChallenge.id : null,
    challengeValue,
    steps: stepsVal,
    distanceKm: distanceKmVal,
    isPr
  };

  if (editId) {
    const idx = userData.workouts.findIndex(w => String(w.id) === String(editId));
    if (idx >= 0) {
      userData.workouts[idx] = {
        ...userData.workouts[idx],
        ...payloadFields
      };
    }
  } else {
    userData.workouts.push({
      id: Date.now().toString(),
      date: selectedDate,
      ...payloadFields
    });
  }

  await saveUserData(false);
  closeModal("workoutModal");
  renderSportTab();
  renderDashboardTab();
  if (isPr) showToast(I18N[currentLang].toastNewPr, "bg-amber-500 text-slate-950");
  else showToast(I18N[currentLang].toastSaved, "bg-emerald-600");
};

window.deleteWorkoutLog = async function (workoutId) {
  userData.workouts = userData.workouts.filter(w => String(w.id) !== String(workoutId));
  await saveUserData(false);
  renderSportTab();
  renderDashboardTab();
};

window.openQuickLogRoutineModal = function () {
  const t = I18N[currentLang];
  const box = document.getElementById("quickLogRoutinesList");
  if (!box) return;
  if (!userData.workoutRoutines || userData.workoutRoutines.length === 0) {
    box.innerHTML = `<p class="text-xs text-slate-400 italic py-3 text-center">${t.emptyRoutines}</p>`;
  } else {
    box.innerHTML = userData.workoutRoutines.map(r => {
      const exSummary = r.exercises.map(ex => {
        const meta = getExerciseMeta(ex.exercise);
        return meta.type === "Cardio"
          ? `${ex.exercise} (${ex.durationMinutes || ex.setsDetail?.[0]?.reps || 30} min)`
          : `${ex.exercise} (${ex.setsDetail.length} sets)`;
      }).join(" • ");
      return `
        <div class="rounded-2xl bg-indigo-50/80 border border-indigo-200 p-3 flex items-center justify-between gap-2">
          <div class="min-w-0 flex-1">
            <div class="font-extrabold text-xs text-indigo-950">📋 ${r.name}</div>
            <p class="text-[11px] text-slate-600 truncate mt-0.5">${exSummary}</p>
          </div>
          <button type="button" onclick="logFullWorkoutRoutine('${r.id}'); closeModal('quickLogRoutineModal');" class="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shrink-0">${t.logFullRoutineBtn}</button>
        </div>
      `;
    }).join("");
  }
  document.getElementById("quickLogRoutineModal")?.classList.remove("hidden");
};

window.openRoutineBuilderModal = function (routineId = null) {
  const t = I18N[currentLang];
  populateExerciseFilterDropdowns();
  document.getElementById("routineExSearchInput").value = "";
  document.getElementById("routineExCategoryFilter").value = "";
  populateExerciseSelect("routineExerciseSelect", "", "");

  if (routineId) {
    const routine = userData.workoutRoutines.find(r => r.id === routineId);
    if (!routine) return;
    document.getElementById("routineBuilderTitle").textContent = t.editRoutineTitle;
    document.getElementById("editRoutineId").value = routine.id;
    document.getElementById("routineNameInput").value = routine.name;
    tempRoutineExercises = routine.exercises.map(ex => ({
      exercise: ex.exercise,
      durationMinutes: Number(ex.durationMinutes || ex.setsDetail?.[0]?.reps || 30),
      setsDetail: (ex.setsDetail || [{ reps: 10, weight: 20 }]).map(s => ({ ...s }))
    }));
  } else {
    document.getElementById("routineBuilderTitle").textContent = t.createRoutineTitle;
    document.getElementById("editRoutineId").value = "";
    document.getElementById("routineNameInput").value = "";
    tempRoutineExercises = [];
  }

  renderRoutineBuilderExercises();
  document.getElementById("routineBuilderModal")?.classList.remove("hidden");
};

window.addExerciseToRoutine = function () {
  const exName = document.getElementById("routineExerciseSelect")?.value || "";
  if (!exName) return;
  const meta = getExerciseMeta(exName);
  tempRoutineExercises.push({
    exercise: exName,
    durationMinutes: 30,
    setsDetail: meta.type === "Cardio"
      ? [{ reps: 30, weight: 0 }]
      : [
          { reps: 10, weight: 20 },
          { reps: 10, weight: 20 },
          { reps: 10, weight: 20 }
        ]
  });
  renderRoutineBuilderExercises();
};

window.removeExerciseFromRoutine = function (exIdx) {
  tempRoutineExercises.splice(exIdx, 1);
  renderRoutineBuilderExercises();
};

window.addSetToRoutineExercise = function (exIdx) {
  const item = tempRoutineExercises[exIdx];
  if (!item) return;
  const last = item.setsDetail[item.setsDetail.length - 1] || { reps: 10, weight: 20 };
  item.setsDetail.push({ reps: last.reps, weight: last.weight });
  renderRoutineBuilderExercises();
};

window.removeSetFromRoutineExercise = function (exIdx, setIdx) {
  const item = tempRoutineExercises[exIdx];
  if (!item || item.setsDetail.length <= 1) return;
  item.setsDetail.splice(setIdx, 1);
  renderRoutineBuilderExercises();
};

window.updateRoutineSetVal = function (exIdx, setIdx, field, val) {
  if (!tempRoutineExercises[exIdx]?.setsDetail[setIdx]) return;
  tempRoutineExercises[exIdx].setsDetail[setIdx][field] = Number(val || 0);
};

window.updateRoutineCardioMinutes = function (exIdx, val) {
  if (!tempRoutineExercises[exIdx]) return;
  const mins = Math.max(1, Number(val || 30));
  tempRoutineExercises[exIdx].durationMinutes = mins;
  tempRoutineExercises[exIdx].setsDetail = [{ reps: mins, weight: 0 }];
};

function renderRoutineBuilderExercises() {
  const t = I18N[currentLang];
  const box = document.getElementById("routineExercisesList");
  if (!box) return;
  box.innerHTML = tempRoutineExercises.map((exObj, exIdx) => {
    const meta = getExerciseMeta(exObj.exercise);
    const isCardio = meta.type === "Cardio";
    return `
      <div class="rounded-2xl bg-slate-50 border border-slate-200 p-3 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="font-extrabold text-xs text-slate-900">${exIdx + 1}. ${exObj.exercise} <span class="text-[10px] font-bold text-slate-500">(${escapeHtml(meta.category)})</span></span>
          <div class="flex items-center gap-1.5">
            ${!isCardio ? `<button type="button" onclick="addSetToRoutineExercise(${exIdx})" class="px-2 py-0.5 rounded-lg bg-indigo-100 text-indigo-800 text-[11px] font-extrabold">${t.addSetBtn}</button>` : ""}
            <button type="button" onclick="removeExerciseFromRoutine(${exIdx})" class="text-rose-500 font-extrabold text-xs px-1">✕</button>
          </div>
        </div>
        ${isCardio
          ? `<div class="flex items-center gap-2 bg-sky-50 p-2 rounded-xl border border-sky-200 text-xs">
              <span class="font-bold text-sky-900">${t.cardioDurationLabel}:</span>
              <input type="number" min="1" value="${exObj.durationMinutes || exObj.setsDetail?.[0]?.reps || 30}" onchange="updateRoutineCardioMinutes(${exIdx}, this.value)" class="w-20 px-2 py-1 rounded bg-white border border-sky-300 text-center font-black" />
              <span class="font-bold text-sky-800">${t.cardioMinutesUnit}</span>
            </div>`
          : `<div class="space-y-1.5">
              ${exObj.setsDetail.map((s, sIdx) => `
                <div class="grid grid-cols-12 gap-1.5 items-center bg-white p-1.5 rounded-xl border border-slate-200 text-xs">
                  <span class="col-span-3 text-[11px] font-bold text-slate-600 pl-1">${t.setRowLabel.replace("{0}", sIdx + 1)}</span>
                  <input type="number" value="${s.reps}" onchange="updateRoutineSetVal(${exIdx}, ${sIdx}, 'reps', this.value)" class="col-span-4 px-2 py-1 rounded bg-slate-50 border text-center font-extrabold" placeholder="Reps" />
                  <input type="number" step="0.5" value="${s.weight}" onchange="updateRoutineSetVal(${exIdx}, ${sIdx}, 'weight', this.value)" class="col-span-4 px-2 py-1 rounded bg-slate-50 border text-center font-extrabold" placeholder="Kg" />
                  <div class="col-span-1 text-right">
                    ${exObj.setsDetail.length > 1 ? `<button type="button" onclick="removeSetFromRoutineExercise(${exIdx}, ${sIdx})" class="text-rose-500 font-bold">✕</button>` : ""}
                  </div>
                </div>
              `).join("")}
            </div>`
        }
      </div>
    `;
  }).join("");
}

window.saveWorkoutRoutine = async function () {
  const name = (document.getElementById("routineNameInput")?.value || "").trim();
  if (!name || tempRoutineExercises.length === 0) return;

  const editId = document.getElementById("editRoutineId")?.value || "";
  const routineObj = {
    id: editId || `routine_${Date.now()}`,
    name,
    exercises: tempRoutineExercises.map(ex => {
      const meta = getExerciseMeta(ex.exercise);
      const isCardio = meta.type === "Cardio";
      return {
        exercise: ex.exercise,
        isCardio,
        durationMinutes: isCardio ? Number(ex.durationMinutes || ex.setsDetail?.[0]?.reps || 30) : 0,
        setsDetail: isCardio
          ? [{ reps: Number(ex.durationMinutes || ex.setsDetail?.[0]?.reps || 30), weight: 0 }]
          : ex.setsDetail.map(s => ({ reps: Number(s.reps || 0), weight: Number(s.weight || 0) }))
      };
    })
  };

  if (editId) {
    const idx = userData.workoutRoutines.findIndex(r => r.id === editId);
    if (idx >= 0) userData.workoutRoutines[idx] = routineObj;
    else userData.workoutRoutines.push(routineObj);
  } else {
    userData.workoutRoutines.push(routineObj);
  }

  await saveUserData(false);
  closeModal("routineBuilderModal");
  renderSportTab();
  showToast(I18N[currentLang].toastRoutineSaved, "bg-indigo-600");
};

window.deleteWorkoutRoutine = async function (routineId) {
  userData.workoutRoutines = userData.workoutRoutines.filter(r => r.id !== routineId);
  await saveUserData(false);
  renderSportTab();
};

window.logFullWorkoutRoutine = async function (routineId) {
  const routine = userData.workoutRoutines.find(r => r.id === routineId);
  if (!routine) return;

  let anyPr = false;
  routine.exercises.forEach((exObj, idx) => {
    const meta = getExerciseMeta(exObj.exercise);
    const isCardio = exObj.isCardio || meta.type === "Cardio";
    const setsDetail = (exObj.setsDetail || []).map(s => ({ reps: Number(s.reps || 0), weight: Number(s.weight || 0) }));
    const maxWeight = isCardio ? 0 : setsDetail.reduce((m, s) => Math.max(m, s.weight), 0);
    const avgReps = isCardio
      ? Number(exObj.durationMinutes || setsDetail[0]?.reps || 30)
      : (setsDetail.length ? Math.round(setsDetail.reduce((sum, s) => sum + s.reps, 0) / setsDetail.length) : 0);
    const prevMax = isCardio ? 0 : userData.workouts
      .filter(w => w.exercise === exObj.exercise)
      .reduce((m, w) => Math.max(m, Number(w.weight || 0)), 0);
    const isPr = !isCardio && maxWeight > 0 && maxWeight > prevMax;
    if (isPr) anyPr = true;

    userData.workouts.push({
      id: `${Date.now()}_${idx}`,
      date: selectedDate,
      routineName: routine.name,
      exercise: exObj.exercise,
      isCardio,
      durationMinutes: isCardio ? avgReps : 0,
      sets: isCardio ? 1 : setsDetail.length,
      reps: avgReps,
      weight: maxWeight,
      setsDetail,
      estimatedKcal: estimateWorkoutKcal(meta, isCardio, avgReps, setsDetail),
      interval: null,
      isPr
    });
  });

  await saveUserData(false);
  renderSportTab();
  renderDashboardTab();
  if (anyPr) showToast(I18N[currentLang].toastNewPr, "bg-amber-500 text-slate-950");
  else showToast(I18N[currentLang].toastRoutineLogged, "bg-emerald-600");
};

function renderSportTab() {
  const t = I18N[currentLang];
  const sportTitleEl = document.getElementById("lblSportTitle");
  if (sportTitleEl) sportTitleEl.textContent = `${t.sportTitle} (${selectedDate})`;
  populateExerciseFilterDropdowns();
  renderExerciseDatabaseList();
  ensureChallengesInitialized();
  renderChallengesSection();

  const routinesEl = document.getElementById("workoutRoutinesList");
  if (routinesEl) {
    if (!userData.workoutRoutines || userData.workoutRoutines.length === 0) {
      routinesEl.innerHTML = `<p class="text-xs text-slate-400 italic py-2 text-center">${t.emptyRoutines}</p>`;
    } else {
      routinesEl.innerHTML = userData.workoutRoutines.map(r => {
        const exSummary = r.exercises.map(ex => {
          const meta = getExerciseMeta(ex.exercise);
          return (ex.isCardio || meta.type === "Cardio")
            ? `${ex.exercise} (${ex.durationMinutes || ex.setsDetail?.[0]?.reps || 30} min)`
            : `${ex.exercise} (${ex.setsDetail.length} sets)`;
        }).join(" • ");
        return `
          <div class="rounded-2xl bg-indigo-50/70 border border-indigo-200/80 p-3.5 space-y-2">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="font-extrabold text-sm text-indigo-950">📋 ${r.name}</div>
                <p class="text-[11px] text-slate-600 mt-0.5">${exSummary}</p>
              </div>
              <button onclick="deleteWorkoutRoutine('${r.id}')" class="text-rose-500 font-bold text-xs p-1">✕</button>
            </div>
            <div class="flex flex-wrap gap-1.5">
              <button onclick="logFullWorkoutRoutine('${r.id}')" class="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-2xs">${t.logFullRoutineBtn}</button>
              <button onclick="openRoutineBuilderModal('${r.id}')" class="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-bold">✏️ ${t.editBtn}</button>
            </div>
          </div>
        `;
      }).join("");
    }
  }

  const prMap = {};
  userData.workouts.forEach(w => {
    if (!w.isCardio && w.weight > 0) prMap[w.exercise] = Math.max(prMap[w.exercise] || 0, Number(w.weight));
  });
  const prBadgesEl = document.getElementById("prSummaryBadges");
  if (prBadgesEl) {
    prBadgesEl.innerHTML = Object.entries(prMap).map(([ex, maxW]) => `
      <div class="shrink-0 px-3 py-2 rounded-2xl bg-amber-50 border border-amber-200 text-xs font-extrabold text-amber-900">
        🏆 ${ex}: ${maxW} kg
      </div>
    `).join("");
  }

  const listEl = document.getElementById("workoutsList");
  if (!listEl) return;
  const dayWorkouts = [...userData.workouts].filter(w => w.date === selectedDate).reverse();
  if (dayWorkouts.length === 0) {
    listEl.innerHTML = `<p class="text-xs text-slate-400 italic py-3 text-center">${t.emptyDashWorkoutsToday}</p>`;
    return;
  }
  listEl.innerHTML = dayWorkouts.map(w => {
    const meta = getExerciseMeta(w.exercise);
    const isCardio = w.isCardio || meta.type === "Cardio";
    const mins = Number(w.durationMinutes || w.reps || 30);
    const estKcal = Number(w.estimatedKcal || estimateWorkoutKcal(meta, isCardio, mins, w.setsDetail));
    const linkedCh = w.challengeId
      ? (userData.challenges || []).find(c => String(c.id) === String(w.challengeId))
      : null;
    const chMeta = linkedCh ? getChallengeMetricMeta(linkedCh.metricType) : null;
    const chVal = linkedCh ? (w[chMeta.field] ?? w.challengeValue ?? null) : null;

    const detailHtml = isCardio
      ? `<div class="mt-1.5 flex flex-wrap gap-1.5">
          <span class="px-2.5 py-0.5 rounded-lg bg-sky-50 border border-sky-200 text-[11px] font-extrabold text-sky-900">⏱️ ${mins} ${t.cardioMinutesUnit}</span>
          ${linkedCh && chVal !== null && linkedCh.metricType !== "duration_min"
            ? `<span class="px-2.5 py-0.5 rounded-lg bg-amber-100 border border-amber-300 text-[11px] font-extrabold text-amber-950">🏅 ${chVal} ${chMeta.unit}</span>`
            : ""}
          <span class="px-2.5 py-0.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-extrabold text-amber-900">~${estKcal} kcal</span>
        </div>`
      : (Array.isArray(w.setsDetail) && w.setsDetail.length > 0
          ? `<div class="flex flex-wrap gap-1 mt-1.5">${w.setsDetail.map((s, i) => `
              <span class="px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-700">
                Set ${i + 1}: <strong>${s.reps}</strong> × <strong>${s.weight} kg</strong>
              </span>
            `).join("")} <span class="px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-extrabold text-amber-900">~${estKcal} kcal</span></div>`
          : `<div class="text-slate-600 font-semibold mt-0.5">${w.sets} sets × ${w.reps} @ ${w.weight}kg • ~${estKcal} kcal</div>`);

    return `
      <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-100 text-xs flex items-start justify-between gap-2">
        <div class="min-w-0 flex-1">
          <div class="font-extrabold text-slate-900 flex items-center gap-1.5 flex-wrap">
            <span>${w.exercise}</span>
            <span class="px-2 py-0.5 rounded-full bg-slate-200/80 text-slate-600 text-[10px] font-bold">${escapeHtml(meta.category)}</span>
            ${linkedCh ? `<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-extrabold">🏅 ${escapeHtml(linkedCh.title)}</span>` : ""}
            ${w.routineName ? `<span class="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-bold">${w.routineName}</span>` : ""}
            ${w.isPr ? `<span class="px-1.5 py-0.5 rounded bg-amber-300 text-slate-950 text-[10px] font-black">PR!</span>` : ""}
          </div>
          ${detailHtml}
          ${!isCardio && w.interval ? `<div class="text-[11px] text-teal-700 font-bold mt-1">⏱️ Interval: ${w.interval.rounds}x (${w.interval.work}s / ${w.interval.rest}s)</div>` : ""}
        </div>
        <div class="flex flex-col items-end gap-1.5 shrink-0">
          <span class="text-[11px] font-bold text-slate-400">${w.date}</span>
          <div class="flex items-center gap-1">
            <button onclick="openWorkoutModal('${w.id}')" class="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-teal-300 text-slate-700 font-bold text-[11px]">✏️ ${t.editBtn}</button>
            <button onclick="deleteWorkoutLog('${w.id}')" class="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold text-[11px]">✕</button>
          </div>
        </div>
      </div>
    `;
  }).join("");
}

// ==================== CHALLENGES (NL / EN via I18N) ====================
function getChallengeStats(challenge) {
  const logs = (userData.workouts || []).filter((w) => String(w.challengeId) === String(challenge.id));
  if (!logs.length) {
    return { bestValue: null, bestLog: null, attemptCount: 0 };
  }

  const meta = getChallengeMetricMeta(challenge.metricType);
  let bestLog = null;
  let bestValue = -Infinity;

  logs.forEach((log) => {
    const val = Number(log[meta.field] ?? log.challengeValue ?? 0);
    if (val > bestValue) {
      bestValue = val;
      bestLog = log;
    }
  });

  return {
    bestValue: bestValue > -Infinity ? bestValue : null,
    bestLog,
    attemptCount: logs.length
  };
}

window.toggleNewChallengeForm = function (show = null) {
  const form = document.getElementById("newChallengeFormBox");
  if (!form) return;
  const shouldShow = typeof show === "boolean" ? show : form.classList.contains("hidden");
  form.classList.toggle("hidden", !shouldShow);
};

window.createChallengeFromForm = async function () {
  const tx = getChallengeTxt();
  const title = (document.getElementById("newChallengeTitleInput")?.value || "").trim();
  const exerciseName = document.getElementById("newChallengeExerciseSelect")?.value || "";
  const metricType = document.getElementById("newChallengeMetricSelect")?.value || "steps";
  const targetMinutesRaw = document.getElementById("newChallengeMinutesInput")?.value || "";
  const targetInclineRaw = document.getElementById("newChallengeInclineInput")?.value || "";

  if (!title || !exerciseName) return;

  ensureChallengesInitialized();
  userData.challenges.unshift({
    id: `ch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title,
    exerciseName,
    metricType,
    targetMinutes: targetMinutesRaw !== "" ? Number(targetMinutesRaw) : null,
    targetIncline: targetInclineRaw !== "" ? Number(targetInclineRaw) : null,
    status: "active",
    createdAt: new Date().toISOString(),
    archivedAt: null
  });

  await saveUserData(false);
  renderChallengesSection();
  showToast(tx.toastChallengeSaved || "Saved", "bg-teal-600");
};

window.archiveChallenge = async function (challengeId) {
  const tx = getChallengeTxt();
  const target = (userData.challenges || []).find((c) => String(c.id) === String(challengeId));
  if (!target || target.status === "archived") return;
  if (!confirm(tx.archiveConfirm || "Archiveer deze challenge?")) return;

  target.status = "archived";
  target.archivedAt = new Date().toISOString();

  await saveUserData(false);
  renderChallengesSection();
  showToast(tx.toastChallengeArchived || "Archived", "bg-slate-700");
};

window.renderChallengesSection = function () {
  const root = document.getElementById("challengesSectionContainer");
  if (!root) return;

  ensureChallengesInitialized();
  const tx = getChallengeTxt();
  const locale = typeof currentLang !== "undefined" && currentLang === "en" ? "en-US" : "nl-BE";
  const allChallenges = Array.isArray(userData.challenges) ? userData.challenges : [];
  const active = allChallenges.filter((c) => c.status !== "archived" && !c.archived);
  const archived = allChallenges.filter((c) => c.status === "archived" || c.archived);

  const exerciseOptions = getAllExerciseObjects()
    .map((ex) => `<option value="${escapeHtml(ex.name)}">${escapeHtml(ex.name)} (${escapeHtml(ex.category)})</option>`)
    .join("");

  const metricOptions = ["steps", "distance_km", "duration_min"]
    .map((mType) => {
      const m = getChallengeMetricMeta(mType);
      return `<option value="${escapeHtml(mType)}">${escapeHtml(m.label)} (${escapeHtml(m.unit)})</option>`;
    })
    .join("");

  const renderCard = (ch) => {
    const meta = getChallengeMetricMeta(ch.metricType);
    const stats = getChallengeStats(ch);
    const isArchived = ch.status === "archived" || ch.archived;

    const rulesText = [
      ch.targetMinutes ? `${ch.targetMinutes} ${tx.metricDurationUnit || "min"}` : null,
      ch.targetIncline !== null && ch.targetIncline !== undefined
        ? `${tx.inclineLabel || "incline"} ${ch.targetIncline}°`
        : null
    ].filter(Boolean).join(" • ");

    const archivedDate = ch.archivedAt ? new Date(ch.archivedAt).toLocaleDateString(locale) : "";

    return `
      <div class="p-3.5 rounded-2xl border ${isArchived ? "bg-slate-50/80 border-slate-200 opacity-85" : "bg-amber-50/60 border-amber-200"} text-xs space-y-2">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="font-extrabold text-slate-900 flex items-center gap-1.5 flex-wrap">
              <span>🏅 ${escapeHtml(ch.title)}</span>
            </div>
            <div class="text-[11px] text-slate-600 font-semibold mt-0.5">
              ${escapeHtml(tx.exerciseLabel || "Exercise")}: <strong>${escapeHtml(ch.exerciseName)}</strong>${rulesText ? ` (${escapeHtml(rulesText)})` : ""}
            </div>
          </div>
          <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${
            isArchived ? "bg-slate-200 text-slate-700" : "bg-emerald-100 text-emerald-800"
          }">
            ${isArchived ? (tx.statusArchived || "Archived") : (tx.statusActive || "Active")}
          </span>
        </div>

        <div class="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
          <div class="font-extrabold text-amber-950">
            🏆 ${escapeHtml(tx.prLabel || "PR")}: ${stats.bestValue !== null ? `${stats.bestValue} ${escapeHtml(meta.unit)}` : (tx.noAttemptsYet || "-")}
          </div>
          <span class="text-[11px] font-bold text-slate-500">${stats.attemptCount} ${escapeHtml(tx.attemptsSuffix || "")}</span>
        </div>

        ${
          !isArchived
            ? `<div class="flex items-center justify-between gap-2 pt-0.5">
                 <button type="button" onclick="openWorkoutModalForChallenge('${escapeHtml(ch.id)}')" class="px-3 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-extrabold text-[11px]">
                   + ${escapeHtml(tx.logAttemptBtn || "Log poging")}
                 </button>
                 <button type="button" onclick="archiveChallenge('${escapeHtml(ch.id)}')" class="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-slate-400 text-slate-700 font-bold text-[11px]">
                   📦 ${escapeHtml(tx.archiveBtn || "Archive")}
                 </button>
               </div>`
            : `<div class="text-[10px] font-semibold text-slate-500">
                 ${escapeHtml((tx.archivedInfo || "{date}").replace("{date}", archivedDate))}
               </div>`
        }
      </div>
    `;
  };

  root.innerHTML = `
    <div class="rounded-2xl bg-white border border-slate-200 p-3.5 space-y-3">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-sm font-extrabold text-slate-900">🏅 ${escapeHtml(tx.heading || "Challenges")}</h3>
        <button type="button" onclick="toggleNewChallengeForm()" class="px-2.5 py-1 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-extrabold">
          ${escapeHtml(tx.newChallengeBtn || "+")}
        </button>
      </div>

      <div id="newChallengeFormBox" class="hidden rounded-2xl bg-slate-50 border border-slate-200 p-3 space-y-2.5 text-xs">
        <div class="font-extrabold text-slate-800">${escapeHtml(tx.createTitle || "")}</div>
        <div>
          <label class="block text-[11px] font-bold text-slate-600 mb-1">${escapeHtml(tx.titleLabel || "")}</label>
          <input type="text" id="newChallengeTitleInput" placeholder="${escapeHtml(tx.titlePlaceholder || "")}" class="w-full px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold" />
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">${escapeHtml(tx.exerciseLabel || "")}</label>
            <select id="newChallengeExerciseSelect" class="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold">
              ${exerciseOptions}
            </select>
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">${escapeHtml(tx.metricLabel || "")}</label>
            <select id="newChallengeMetricSelect" class="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold">
              ${metricOptions}
            </select>
          </div>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">${escapeHtml(tx.targetMinutesLabel || "")}</label>
            <input type="number" id="newChallengeMinutesInput" min="1" placeholder="15" class="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">${escapeHtml(tx.targetInclineLabel || "")}</label>
            <input type="number" id="newChallengeInclineInput" step="0.5" min="0" placeholder="8" class="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold" />
          </div>
        </div>
        <div class="flex justify-end gap-1.5 pt-1">
          <button type="button" onclick="toggleNewChallengeForm(false)" class="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 font-bold text-xs">
            ${escapeHtml(tx.cancelBtn || "Cancel")}
          </button>
          <button type="button" onclick="createChallengeFromForm()" class="px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-extrabold text-xs">
            ${escapeHtml(tx.saveChallengeBtn || "Save")}
          </button>
        </div>
      </div>

      <div class="space-y-2">
        ${
          active.length
            ? active.map(renderCard).join("")
            : `<p class="text-xs text-slate-400 italic py-2 text-center">${escapeHtml(tx.noActiveChallenges || "")}</p>`
        }
      </div>

      ${
        archived.length
          ? `<details class="pt-1">
               <summary class="cursor-pointer text-xs font-bold text-slate-500 hover:text-slate-700">
                 📦 ${escapeHtml(tx.archivedHeading || "")} (${archived.length})
               </summary>
               <div class="space-y-2 mt-2">
                 ${archived.map(renderCard).join("")}
               </div>
             </details>`
          : ""
      }
    </div>
  `;
};

// ==================== 18. BODY TAB ====================
function computeCyclePhaseForDate(targetDateStr) {
  const t = I18N[currentLang];
  if (!userData.cycleLogs || userData.cycleLogs.length === 0) return null;

  const sorted = [...userData.cycleLogs].sort((a, b) => b.startDate.localeCompare(a.startDate));
  const latest = sorted.find(c => c.startDate <= targetDateStr) || sorted[0];
  if (!latest) return null;

  const start = new Date(latest.startDate + "T12:00:00");
  const curr = new Date(targetDateStr + "T12:00:00");
  const diffDays = Math.floor((curr - start) / (1000 * 60 * 60 * 24));
  const cycleLen = Number(userData.cycleSettings?.avgCycleLength || 28);
  const periodLen = Number(userData.cycleSettings?.avgPeriodLength || 5);

  const cycleDay = diffDays >= 0 ? (diffDays % cycleLen) + 1 : 1;
  const daysUntilNext = cycleLen - cycleDay + 1;
  const nextDate = new Date(curr);
  nextDate.setDate(nextDate.getDate() + daysUntilNext);
  const nextDateStr = nextDate.toISOString().slice(0, 10);

  let phaseName = "";
  let phaseTip = "";
  if (cycleDay <= periodLen) {
    phaseName = t.phaseMenstrual.replace("{0}", periodLen);
    phaseTip = t.phaseMenstrualTip;
  } else if (cycleDay <= 13) {
    phaseName = t.phaseFollicular.replace("{0}", periodLen + 1);
    phaseTip = t.phaseFollicularTip;
  } else if (cycleDay <= 16) {
    phaseName = t.phaseOvulation;
    phaseTip = t.phaseOvulationTip;
  } else {
    phaseName = t.phaseLuteal.replace("{0}", cycleLen);
    phaseTip = t.phaseLutealTip;
  }

  return {
    cycleDay,
    cycleLen,
    dayBadge: t.cycleDayBadge.replace("{0}", cycleDay).replace("{1}", cycleLen),
    nextPeriodText: t.nextPeriodIn.replace("{0}", daysUntilNext).replace("{1}", nextDateStr),
    phaseName,
    phaseTip
  };
}

window.openCycleModal = function () {
  document.getElementById("cycleStartDateInput").value = selectedDate;
  document.getElementById("cycleNotesInput").value = "";
  document.getElementById("cycleEnergyNotesInput").value = "";
  document.getElementById("cycleModal")?.classList.remove("hidden");
};

window.saveCycleEntry = async function () {
  const startDate = document.getElementById("cycleStartDateInput")?.value;
  if (!startDate) return;
  userData.cycleLogs.push({
    id: Date.now().toString(),
    startDate,
    flow: document.getElementById("cycleFlowSelect")?.value || "medium",
    energy: document.getElementById("cycleEnergySelect")?.value || "normal",
    energyNotes: (document.getElementById("cycleEnergyNotesInput")?.value || "").trim(),
    notes: (document.getElementById("cycleNotesInput")?.value || "").trim()
  });
  await saveUserData(true);
  closeModal("cycleModal");
  renderBodyTab();
  renderDashboardTab();
};

window.deleteCycleLog = async function (id) {
  userData.cycleLogs = userData.cycleLogs.filter(c => c.id !== id);
  await saveUserData(false);
  renderBodyTab();
  renderDashboardTab();
};

window.openBodyMeasurementModal = function (mode = "both") {
  document.getElementById("measDateInput").value = selectedDate;
  ["measWeightInput", "measWaistInput", "measHipsInput", "measChestInput", "measThighInput", "measArmInput", "measNeckInput"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });

  const t = (typeof I18N !== "undefined" && I18N[currentLang]) ? I18N[currentLang] : I18N.nl;
  const bW = document.getElementById("btnModeWeight");
  const bC = document.getElementById("btnModeCm");
  const bB = document.getElementById("btnModeBoth");
  if (bW && t.measModeWeight) bW.textContent = t.measModeWeight;
  if (bC && t.measModeCm) bC.textContent = t.measModeCm;
  if (bB && t.measModeBoth) bB.textContent = t.measModeBoth;

  document.getElementById("bodyMeasurementModal")?.classList.remove("hidden");
  if (typeof applyBodyModalMode === "function") {
    applyBodyModalMode(mode);
  }
};

window.saveBodyMeasurement = async function () {
  const date = document.getElementById("measDateInput")?.value || selectedDate;
  const mode = document.getElementById("measInputMode")?.value || "both";
  const allowWeight = mode === "weight" || mode === "both";
  const allowCm = mode === "cm" || mode === "both";

  const entry = {
    id: Date.now().toString(),
    date,
    weight: allowWeight && document.getElementById("measWeightInput")?.value
      ? Number(document.getElementById("measWeightInput").value)
      : null,
    waist: allowCm && document.getElementById("measWaistInput")?.value
      ? Number(document.getElementById("measWaistInput").value)
      : null,
    hips: allowCm && document.getElementById("measHipsInput")?.value
      ? Number(document.getElementById("measHipsInput").value)
      : null,
    chest: allowCm && document.getElementById("measChestInput")?.value
      ? Number(document.getElementById("measChestInput").value)
      : null,
    thigh: allowCm && document.getElementById("measThighInput")?.value
      ? Number(document.getElementById("measThighInput").value)
      : null,
    arm: allowCm && document.getElementById("measArmInput")?.value
      ? Number(document.getElementById("measArmInput").value)
      : null,
    neck: allowCm && document.getElementById("measNeckInput")?.value
      ? Number(document.getElementById("measNeckInput").value)
      : null
  };

  const hasAnyValue = [
    entry.weight, entry.waist, entry.hips, entry.chest, entry.thigh, entry.arm, entry.neck
  ].some((v) => typeof v === "number" && !Number.isNaN(v));
  if (!hasAnyValue) return;

  userData.bodyMeasurements = Array.isArray(userData.bodyMeasurements) ? userData.bodyMeasurements : [];
  userData.bodyMeasurements.push(entry);

  await saveUserData(true);
  closeModal("bodyMeasurementModal");

  if (typeof renderAllViews === "function") {
    renderAllViews();
  } else {
    renderBodyTab?.();
    renderProgressTab?.();
    renderDashboardTab?.();
  }
};

window.deleteBodyMeasurement = async function (id) {
  userData.bodyMeasurements = userData.bodyMeasurements.filter(m => m.id !== id);
  await saveUserData(false);
  renderBodyTab();
  renderProgressTab();
  renderDashboardTab();
};

function formatScheduleHuman(freq, dayVal) {
  const t = I18N[currentLang];
  if (freq === "daily") return t.freqDaily;
  if (freq === "weekly") return `${t.freqWeekly} (${t.daysOfWeek[Number(dayVal)] || ""})`;
  return `${t.freqMonthly} (${dayVal})`;
}

function renderBodyTab() {
  const t = I18N[currentLang];

  const info = computeCyclePhaseForDate(selectedDate);
  const statusCard = document.getElementById("cycleStatusCard");
  if (statusCard) {
    if (!info) {
      statusCard.innerHTML = `<p class="text-xs text-slate-600">${t.cycleNoData}</p>`;
    } else {
      statusCard.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="px-2.5 py-1 rounded-full bg-rose-600 text-white text-xs font-extrabold">${info.dayBadge}</span>
          <span class="text-[11px] font-bold text-rose-800">${info.nextPeriodText}</span>
        </div>
        <div class="text-sm font-extrabold text-slate-900 pt-1">${info.phaseName}</div>
        <p class="text-xs text-slate-700 leading-relaxed">${info.phaseTip}</p>
      `;
    }
  }

  const cycHist = document.getElementById("cycleHistoryList");
  if (cycHist) {
    cycHist.innerHTML = [...userData.cycleLogs].sort((a, b) => b.startDate.localeCompare(a.startDate)).slice(0, 6).map(c => `
      <div class="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 border border-slate-100 text-xs">
        <div>
          <strong class="text-slate-800">🩸 ${c.startDate}</strong>
          <span class="text-slate-500 ml-2">${escapeHtml(c.flow)} • ${escapeHtml(c.energy)}${c.notes ? ` • ${escapeHtml(c.notes)}` : ""}</span>
          ${c.energyNotes ? `<p class="text-slate-600 mt-1">${escapeHtml(c.energyNotes)}</p>` : ""}
        </div>
        <button onclick="deleteCycleLog('${c.id}')" class="text-rose-500 font-bold px-1.5">✕</button>
      </div>
    `).join("");
  }

  const sched = userData.bodySchedule || { weighFreq: "weekly", weighDay: 1, measureFreq: "monthly", measureDay: 1 };
  const schedInfoEl = document.getElementById("lblBodyScheduleInfo");
  if (schedInfoEl) {
    schedInfoEl.textContent = t.scheduleSummaryText
      .replace("{0}", formatScheduleHuman(sched.weighFreq, sched.weighDay))
      .replace("{1}", formatScheduleHuman(sched.measureFreq, sched.measureDay));
  }

  if (typeof renderCycleContextHints === "function") {
    renderCycleContextHints(selectedDate);
  }

  const sortedMeas = [...userData.bodyMeasurements].sort((a, b) => b.date.localeCompare(a.date));
  const latestWeightEntry = sortedMeas.find(m => m.weight != null && m.weight !== "") || {};
  const latestCmEntry = sortedMeas.find(m =>
    [m.waist, m.hips, m.chest, m.thigh, m.arm, m.neck].some(v => v != null && v !== "")
  ) || {};

  const metricsCards = [
    { label: t.latestWeight, val: latestWeightEntry.weight ? `${latestWeightEntry.weight} kg` : "-" },
    { label: t.latestWaist, val: latestCmEntry.waist ? `${latestCmEntry.waist} cm` : "-" },
    { label: t.latestHips, val: latestCmEntry.hips ? `${latestCmEntry.hips} cm` : "-" },
    { label: t.latestChest, val: latestCmEntry.chest ? `${latestCmEntry.chest} cm` : "-" },
    { label: t.latestThigh, val: latestCmEntry.thigh ? `${latestCmEntry.thigh} cm` : "-" },
    { label: t.latestArm, val: latestCmEntry.arm ? `${latestCmEntry.arm} cm` : "-" },
    { label: t.latestNeck, val: latestCmEntry.neck ? `${latestCmEntry.neck} cm` : "-" }
  ];
  const latestGrid = document.getElementById("latestBodyMetricsGrid");
  if (latestGrid) {
    latestGrid.innerHTML = metricsCards.map(mc => `
      <div class="rounded-2xl bg-slate-50 border border-slate-100 p-2.5 text-center">
        <div class="text-[10px] font-bold text-slate-500 uppercase">${mc.label}</div>
        <div class="text-sm font-black text-slate-900 mt-0.5">${mc.val}</div>
      </div>
    `).join("");
  }

  const measList = document.getElementById("bodyMeasurementsList");
  if (measList) {
    if (sortedMeas.length === 0) {
      measList.innerHTML = `<p class="text-xs text-slate-400 italic text-center py-3">${t.emptyMeasurements}</p>`;
    } else {
      measList.innerHTML = sortedMeas.map(m => {
        const parts = [];
        if (m.weight) parts.push(`⚖️ ${m.weight} kg`);
        if (m.waist) parts.push(`${t.latestWaist}: ${m.waist}cm`);
        if (m.hips) parts.push(`${t.latestHips}: ${m.hips}cm`);
        if (m.chest) parts.push(`${t.latestChest}: ${m.chest}cm`);
        if (m.thigh) parts.push(`${t.latestThigh}: ${m.thigh}cm`);
        if (m.arm) parts.push(`${t.latestArm}: ${m.arm}cm`);
        if (m.neck) parts.push(`${t.latestNeck}: ${m.neck}cm`);
        return `
          <div class="flex items-center justify-between p-3 rounded-2xl bg-slate-50 border border-slate-100 text-xs gap-2">
            <div>
              <div class="font-extrabold text-teal-800">${m.date}</div>
              <div class="text-slate-700 font-semibold mt-0.5">${parts.join(" • ")}</div>
            </div>
            <button onclick="deleteBodyMeasurement('${m.id}')" class="text-rose-500 font-bold px-2">✕</button>
          </div>
        `;
      }).join("");
    }
    if (typeof renderProgressCharts === "function") {
    renderProgressCharts();
  }
  }

  const grid = document.getElementById("photosGrid");
  if (grid) {
    grid.innerHTML = userData.photos.map((ph, idx) => `
      <div class="relative rounded-2xl overflow-hidden border border-slate-200 bg-slate-100">
        <img src="${ph.dataUrl}" alt="${ph.date}" class="w-full h-40 object-cover" />
        <div class="p-2 bg-white flex items-center justify-between text-[11px] font-bold">
          <span>${ph.date}</span>
          <button onclick="deletePhoto(${idx})" class="text-rose-500">✕</button>
        </div>
      </div>
    `).join("");
  }

  const baBox = document.getElementById("beforeAfterBox");
  if (baBox) {
    if (userData.photos.length >= 2) {
      baBox.classList.remove("hidden");
      const opts = userData.photos.map((ph, i) => `<option value="${i}">${ph.date}</option>`).join("");
      const leftSel = document.getElementById("compareLeftSelect");
      const rightSel = document.getElementById("compareRightSelect");
      if (leftSel && rightSel) {
        if (!leftSel.innerHTML) {
          leftSel.innerHTML = opts;
          rightSel.innerHTML = opts;
          leftSel.value = "0";
          rightSel.value = String(userData.photos.length - 1);
        } else {
          leftSel.innerHTML = opts;
          rightSel.innerHTML = opts;
          rightSel.value = String(userData.photos.length - 1);
        }
        renderBeforeAfter();
      }
    } else {
      baBox.classList.add("hidden");
    }
  }
}

window.handleProgressPhotoUpload = async function (event) {
  const file = event.target.files?.[0];
  if (!file) return;

  try {
    const compressedDataUrl = await compressImageToDataUrl(file, 720, 0.78);

    // Bescherming tegen te grote base64-strings in het Firestore user-document
    if (typeof compressedDataUrl === "string" && compressedDataUrl.length > 550_000) {
      showToast(
        currentLang === "en"
          ? "Photo is too large to store safely in your profile."
          : "Foto is te groot om veilig in je profiel op te slaan.",
        "bg-amber-600"
      );
      return;
    }

    userData.photos = Array.isArray(userData.photos) ? userData.photos : [];
    userData.photos.push({
      id: Date.now().toString(),
      date: selectedDate,
      dataUrl: compressedDataUrl
    });

    await saveUserData(true);
    renderBodyTab();
  } finally {
    event.target.value = "";
  }
};

window.renderBeforeAfter = function () {
  const lIdx = Number(document.getElementById("compareLeftSelect")?.value || 0);
  const rIdx = Number(document.getElementById("compareRightSelect")?.value || 0);
  if (userData.photos[lIdx]) document.getElementById("compareLeftImg").src = userData.photos[lIdx].dataUrl;
  if (userData.photos[rIdx]) document.getElementById("compareRightImg").src = userData.photos[rIdx].dataUrl;
};

window.deletePhoto = async function (idx) {
  userData.photos.splice(idx, 1);
  await saveUserData(false);
  renderBodyTab();
};

// ==================== 19. GOALS TAB ====================
window.updateGoalDateLabel = function () {
  const t = I18N[currentLang];
  const type = document.getElementById("goalTypeSelect")?.value;
  const freq = document.getElementById("goalFreqSelect")?.value;
  const isDeadlineMode = (type === "exercise" || type === "weight" || type === "waist" || freq === "deadline");
  document.getElementById("lblGoalDate").textContent = isDeadlineMode ? t.goalDateTargetLabel : t.goalDateUntilLabel;
  document.getElementById("lblGoalDateHint").textContent = isDeadlineMode ? t.goalDateHintDeadline : t.goalDateHintRecurring;
};

window.openGoalModal = function (goalId = null) {
  const t = (typeof I18N !== "undefined" && I18N?.[currentLang]) ? I18N[currentLang] : (I18N?.nl || {});
  if (typeof populateExerciseSelect === "function") {
    populateExerciseSelect("goalExerciseSelect", "", "");
  }

  const goals = Array.isArray(userData?.goals) ? userData.goals : [];
  const g = goalId ? goals.find(item => String(item?.id) === String(goalId)) : null;
  if (goalId && !g) return;

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  };
  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el && val !== undefined) el.textContent = String(val);
  };

  const fallbackDate = typeof selectedDate === "string" ? selectedDate : "";

  if (g) {
    setText("goalModalTitle", t.editGoalModalTitle || t.goalModalTitle || "Doel bewerken");
    setVal("editGoalId", String(g.id ?? ""));
    setVal("goalTypeSelect", g.goalType || "habit");
    setVal("goalTitleInput", g.title || "");
    setVal("goalFreqSelect", g.freq || "daily");
    setVal("goalDateInput", g.targetDate || fallbackDate);
    setVal("goalCounterTargetInput", g.targetVal ?? 10);
    setVal("goalCounterUnitInput", g.unit || "");
    setVal("goalStartValInput", g.startVal ?? "");
    setVal("goalTargetValInput", g.targetVal ?? "");
    if (g.exercise) setVal("goalExerciseSelect", g.exercise);
    setVal("goalExerciseRepsInput", g.targetReps ?? 8);
    setVal("goalExerciseWeightInput", g.targetWeight ?? 40);
  } else {
    setText("goalModalTitle", t.goalModalTitle || "Nieuw doel");
    setVal("editGoalId", "");
    setVal("goalTypeSelect", "habit");
    setVal("goalTitleInput", "");
    setVal("goalFreqSelect", "daily");
    setVal("goalDateInput", fallbackDate);
    setVal("goalCounterTargetInput", 10);
    setVal("goalCounterUnitInput", "");
    setVal("goalStartValInput", "");
    setVal("goalTargetValInput", "");
    setVal("goalExerciseRepsInput", 8);
    setVal("goalExerciseWeightInput", 40);
  }

  if (typeof toggleGoalTypeFields === "function") toggleGoalTypeFields();
  document.getElementById("goalModal")?.classList.remove("hidden");
};

window.toggleGoalTypeFields = function () {
  const type = document.getElementById("goalTypeSelect")?.value;
  const isNumeric = (type === "weight" || type === "waist");
  const isCounter = (type === "counter");
  const isExercise = (type === "exercise");
  document.getElementById("goalNumericFields")?.classList.toggle("hidden", !isNumeric);
  document.getElementById("goalCounterFields")?.classList.toggle("hidden", !isCounter);
  document.getElementById("goalExerciseFields")?.classList.toggle("hidden", !isExercise);
  document.getElementById("goalFreqWrap")?.classList.toggle("hidden", isExercise);
  document.getElementById("goalDateWrap")?.classList.toggle("col-span-2", isExercise);

  if (isCounter) {
    document.getElementById("goalFreqSelect").value = "daily";
  } else if (isExercise) {
    document.getElementById("goalFreqSelect").value = "deadline";
  }

  if (isNumeric && !document.getElementById("editGoalId")?.value) {
    const sortedMeas = [...userData.bodyMeasurements].sort((a, b) => b.date.localeCompare(a.date));
    const latestVal = type === "weight"
      ? sortedMeas.find(m => m.weight)?.weight
      : sortedMeas.find(m => m.waist)?.waist;
    if (latestVal) document.getElementById("goalStartValInput").value = latestVal;
  }
  updateGoalDateLabel();
};

window.saveGoal = async function () {
  const editId = document.getElementById("editGoalId")?.value || "";
  const goalType = document.getElementById("goalTypeSelect")?.value || "habit";
  const isNumeric = (goalType === "weight" || goalType === "waist");
  const isCounter = (goalType === "counter");
  const isExercise = (goalType === "exercise");

  const selectedExercise = isExercise ? (document.getElementById("goalExerciseSelect")?.value || "") : null;
  const targetReps = isExercise ? Math.max(1, Number(document.getElementById("goalExerciseRepsInput")?.value || 1)) : null;
  const targetWeight = isExercise ? Math.max(0, Number(document.getElementById("goalExerciseWeightInput")?.value || 0)) : null;

  let title = (document.getElementById("goalTitleInput")?.value || "").trim();
  if (!title && isExercise && selectedExercise) {
    title = `${selectedExercise} (${targetReps} × ${targetWeight} kg)`;
  }
  if (!title) return;

  const goalPayload = {
    id: editId || Date.now().toString(),
    goalType,
    title,
    exercise: selectedExercise,
    targetReps,
    targetWeight,
    startVal: isNumeric ? Number(document.getElementById("goalStartValInput")?.value || 0) : null,
    targetVal: isNumeric
      ? Number(document.getElementById("goalTargetValInput")?.value || 0)
      : (isCounter ? Math.max(1, Number(document.getElementById("goalCounterTargetInput")?.value || 1)) : null),
    unit: isCounter ? (document.getElementById("goalCounterUnitInput")?.value || "").trim() : null,
    freq: isExercise ? "deadline" : (isCounter ? "daily" : (document.getElementById("goalFreqSelect")?.value || "daily")),
    targetDate: document.getElementById("goalDateInput")?.value || selectedDate,
    completed: false
  };

  if (editId) {
    const idx = userData.goals.findIndex(g => String(g.id) === String(editId));
    if (idx >= 0) {
      goalPayload.completed = !!userData.goals[idx].completed;
      userData.goals[idx] = goalPayload;
    } else {
      userData.goals.push(goalPayload);
    }
  } else {
    userData.goals.push(goalPayload);
  }

  await saveUserData(true);
  closeModal("goalModal");
  renderProgressTab();
  renderDashboardTab();
};

function renderSingleGoalCardHtml(g, compact = false) {
  const t = (typeof I18N !== "undefined" && I18N[currentLang]) ? I18N[currentLang] : I18N.nl;
  const measurements = Array.isArray(userData?.bodyMeasurements) ? userData.bodyMeasurements : [];
  const sortedMeas = [...measurements].sort((a, b) =>
    String(b?.date || "").localeCompare(String(a?.date || ""))
  );

  const safeId = escapeHtml(String(g?.id ?? ""));
  const safeTitle = escapeHtml(String(g?.title || ""));
  const safeUnit = escapeHtml(String(g?.unit || ""));
  const safeFreq = escapeHtml(String(g?.freq || ""));
  const safeTargetDate = escapeHtml(String(g?.targetDate || ""));

  const editDeleteBtns = !compact ? `
    <div class="flex items-center gap-1 shrink-0">
      <button onclick="openGoalModal('${safeId}')" class="px-2 py-1 rounded-lg bg-white border border-slate-200 hover:border-teal-300 text-slate-700 font-bold text-[11px]">✏️ ${escapeHtml(t.editBtn || "")}</button>
      <button onclick="deleteGoalById('${safeId}')" class="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold text-[11px]">✕</button>
    </div>
  ` : "";

  if (g?.goalType === "exercise") {
    const prList = typeof computeStrengthPRList === "function" ? computeStrengthPRList() : [];
    const safePrList = Array.isArray(prList) ? prList : [];
    const exerciseKey = String(g?.exercise || "").toLowerCase();
    const matchingPr = safePrList.find(p => String(p?.exercise || "").toLowerCase() === exerciseKey);
    const targetWeight = Number(g?.targetWeight || 0);
    const targetReps = Math.max(1, Number(g?.targetReps || 1));
    const currentWeight = matchingPr ? Number(matchingPr.weight || 0) : 0;
    const pct = targetWeight > 0
      ? Math.max(0, Math.min(100, Math.round((currentWeight / targetWeight) * 100)))
      : (matchingPr && Number(matchingPr.reps || 0) >= targetReps ? 100 : 0);

    return `
      <div class="p-3 rounded-2xl bg-indigo-50/60 border border-indigo-200/80 space-y-2 text-xs">
        <div class="flex items-center justify-between gap-2">
          <div class="font-extrabold text-slate-900">🏋️ ${safeTitle}</div>
          <div class="flex items-center gap-2">
            <span class="font-black text-indigo-700">${pct}%</span>
            ${editDeleteBtns}
          </div>
        </div>
        <div class="w-full h-2 bg-indigo-100 rounded-full overflow-hidden">
          <div class="h-full bg-indigo-600 rounded-full transition-all" style="width:${pct}%"></div>
        </div>
        <div class="flex flex-wrap justify-between gap-1 text-[11px] font-bold text-slate-600">
          <span>${escapeHtml(String(g?.exercise || ""))}</span>
          <span class="text-indigo-800">${escapeHtml(t.goalExerciseRepsLabel || "")}: ${targetReps} • ${targetWeight} kg</span>
          <span>📅 ${safeTargetDate}</span>
        </div>
      </div>
    `;
  }

  if (g?.goalType === "weight" || g?.goalType === "waist") {
    const unit = g.goalType === "weight" ? "kg" : "cm";
    const latestRec = g.goalType === "weight"
      ? sortedMeas.find(m => m?.weight !== null && m?.weight !== undefined)
      : sortedMeas.find(m => m?.waist !== null && m?.waist !== undefined);
    const fallbackNum = Number(g?.startVal ?? 0) || 0;
    const currentVal = latestRec
      ? Number((g.goalType === "weight" ? latestRec.weight : latestRec.waist) ?? fallbackNum)
      : fallbackNum;
    const startVal = Number(g?.startVal ?? currentVal) || 0;
    const targetVal = Number(g?.targetVal ?? currentVal) || 0;

    const totalDiff = Math.abs(targetVal - startVal);
    let pct = 0;
    if (totalDiff > 0) {
      const achieved = targetVal < startVal ? (startVal - currentVal) : (currentVal - startVal);
      pct = Math.max(0, Math.min(100, Math.round((achieved / totalDiff) * 100)));
    } else if (currentVal === targetVal) {
      pct = 100;
    }

    return `
      <div class="p-3 rounded-2xl bg-teal-50/60 border border-teal-200/80 space-y-2 text-xs">
        <div class="flex items-center justify-between gap-2">
          <div class="font-extrabold text-slate-900">${g.goalType === "weight" ? "⚖️" : "📏"} ${safeTitle}</div>
          <div class="flex items-center gap-2">
            <span class="font-black text-teal-700">${pct}%</span>
            ${editDeleteBtns}
          </div>
        </div>
        <div class="w-full h-2 bg-teal-100 rounded-full overflow-hidden">
          <div class="h-full bg-teal-600 rounded-full transition-all" style="width:${pct}%"></div>
        </div>
        <div class="flex justify-between text-[11px] font-bold text-slate-600">
          <span>Start: ${startVal}${unit}</span>
          <span class="text-teal-800">Nu: ${currentVal}${unit}</span>
          <span>Doel: ${targetVal}${unit}</span>
        </div>
      </div>
    `;
  }

  const isDaily = g?.freq === "daily";
  const day = getDayRecord(selectedDate);
  const dayProg = day?.dailyGoalsProgress?.[g?.id];

  if (g?.goalType === "counter") {
    const target = Math.max(1, Number(g?.targetVal || 1));
    const rawCurrent = typeof dayProg === "object" ? Number(dayProg?.value || 0) : (dayProg ? target : 0);
    const current = Number.isFinite(rawCurrent) ? Math.max(0, rawCurrent) : 0;
    const pct = Math.min(100, Math.round((current / target) * 100));
    const isDone = current >= target;
    return `
      <div class="p-3 rounded-2xl bg-slate-50 border ${isDone ? "border-emerald-300 bg-emerald-50/40" : "border-slate-200"} space-y-2 text-xs">
        <div class="flex items-center justify-between gap-2">
          <div class="font-extrabold text-slate-900">🔢 ${safeTitle}</div>
          <div class="flex items-center gap-2">
            <span class="font-black ${isDone ? "text-emerald-600" : "text-teal-700"}">${current} / ${target} ${safeUnit} (${pct}%)</span>
            ${editDeleteBtns}
          </div>
        </div>
        <div class="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
          <div class="h-full ${isDone ? "bg-emerald-500" : "bg-teal-600"} rounded-full transition-all" style="width:${pct}%"></div>
        </div>
        ${!compact ? `
          <div class="flex items-center gap-2 pt-0.5">
            <button onclick="adjustDailyGoalCounterOnDate('${safeId}', -1, ${target})" class="px-2.5 py-1 rounded-lg bg-white border font-extrabold">-1</button>
            <button onclick="adjustDailyGoalCounterOnDate('${safeId}', 1, ${target})" class="px-3 py-1 rounded-lg bg-teal-600 text-white font-extrabold">+1 ${safeUnit}</button>
          </div>
        ` : ""}
      </div>
    `;
  }

  const checkedState = isDaily
    ? (typeof dayProg === "object" ? !!dayProg?.done : !!dayProg)
    : !!g?.completed;

  return `
    <div class="flex items-center justify-between p-3 rounded-2xl bg-slate-50 border border-slate-100 text-xs gap-2">
      <label class="flex items-center gap-2.5 cursor-pointer min-w-0 flex-1">
        <input type="checkbox" ${checkedState ? "checked" : ""} onchange="${isDaily ? `toggleDailyGoalDoneOnDate('${safeId}')` : `toggleGoalById('${safeId}')`}" class="rounded text-teal-600 w-4 h-4 shrink-0" />
        <div class="min-w-0">
          <div class="font-bold ${checkedState ? "line-through text-slate-400" : "text-slate-900"} truncate">${safeTitle}</div>
          <div class="text-[11px] text-slate-500 uppercase font-semibold">${safeFreq} • ${safeTargetDate}</div>
        </div>
      </label>
      ${editDeleteBtns}
    </div>
  `;
}

function renderProgressTab() {
  const listEl = document.getElementById("goalsList");
  if (!listEl) return;
  const goals = Array.isArray(userData?.goals) ? userData.goals : [];
  listEl.innerHTML = goals.map(g => renderSingleGoalCardHtml(g, false)).join("");
}

window.toggleGoalById = async function (goalId) {
  const g = userData.goals.find(item => String(item.id) === String(goalId));
  if (!g) return;
  g.completed = !g.completed;
  await saveUserData(false);
  renderProgressTab();
  renderDashboardTab();
};

window.deleteGoalById = async function (goalId) {
  userData.goals = userData.goals.filter(item => String(item.id) !== String(goalId));
  await saveUserData(false);
  renderProgressTab();
  renderDashboardTab();
};

// ==================== 20. JSON BACKUP & UTILITIES ====================
window.exportJsonBackup = function () {
  const blob = new Blob([JSON.stringify({ userData, customProducts: Array.from(productsMap.values()).filter(p => p.isCustom) }, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `EMpulse_backup_${selectedDate}.json`;
  a.click();
  URL.revokeObjectURL(url);
};

window.importJsonBackup = async function (event) {
  const input = event?.target;
  const file = input?.files?.[0];
  if (!file) return;

  try {
    const text = await file.text();
    const parsed = safeJsonParse(text);

    if (!parsed || typeof parsed !== "object") {
      throw new Error("Ongeldig JSON-bestand.");
    }

    // 1. UserData importeren & migreren (met window.userData sync)
    if (parsed.userData && typeof parsed.userData === "object") {
      applyMigratedUserData(parsed.userData);

      // Taal ook direct mee-synchroniseren indien aanwezig in backup
      if (userData.lang === "nl" || userData.lang === "en") {
        currentLang = userData.lang;
        safeSetStorage("empulse_lang", currentLang);
        if (typeof applyStaticTranslations === "function") {
          applyStaticTranslations();
        }
      }

      await saveUserData(true);
    }

    // 2. Custom producten importeren (ondersteunt zowel array als object)
    const customList = Array.isArray(parsed.customProducts)
      ? parsed.customProducts
      : (parsed.customProducts && typeof parsed.customProducts === "object"
          ? Object.values(parsed.customProducts)
          : []);

    if (customList.length > 0 && typeof saveProductToSharedCloud === "function") {
      for (const p of customList) {
        if (!p || typeof p !== "object") continue;
        const category = typeof normalizeCategory === "function"
          ? normalizeCategory(p.category)
          : p.category;
        await saveProductToSharedCloud({ ...p, category });
      }
    }

    if (typeof renderAllViews === "function") {
      renderAllViews();
    }
  } catch (err) {
    console.error("JSON-import mislukt:", err);
    if (typeof showToast === "function") {
      showToast("Import mislukt: controleer het JSON-bestand.", "error");
    } else {
      alert("Import mislukt: controleer of het een geldig JSON-backupbestand is.");
    }
  } finally {
    // Input leegmaken zodat je eventueel hetzelfde bestand opnieuw kunt kiezen
    if (input) input.value = "";
  }
};

window.closeModal = function (id) {
  document.getElementById(id)?.classList.add("hidden");
};

function showToast(msg, bgClass = "bg-slate-900") {
  const el = document.getElementById("toastBanner");
  if (!el) return;
  el.className = `fixed top-4 left-1/2 -translate-x-1/2 z-50 max-w-sm w-[92%] rounded-2xl px-4 py-3 text-xs font-bold text-white shadow-xl flex items-center justify-between gap-2 ${bgClass}`;
  el.textContent = msg;
  el.classList.remove("hidden");
  setTimeout(() => el.classList.add("hidden"), 3400);
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function compressImageToDataUrl(file, maxDim = 720, quality = 0.78) {
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width > height) { height = Math.round((height * maxDim) / width); width = maxDim; }
        else { width = Math.round((width * maxDim) / height); height = maxDim; }
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d").drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.src = url;
  });
}

function getCyclePhaseKeyForDate(dateStr) {
  if (typeof computeCyclePhaseForDate === "function") {
    const info = computeCyclePhaseForDate(dateStr);
    if (!info) return null;
    const raw = String(info.phaseKey || info.phase || info.name || "").toLowerCase();
    if (raw.includes("menstru")) return "menstrual";
    if (raw.includes("follic")) return "follicular";
    if (raw.includes("ovul")) return "ovulation";
    if (raw.includes("lute")) return "luteal";
  }
  return null;
}

function setBodyMeasureMode(mode = "both") {
  const modeInput = document.getElementById("measInputMode");
  if (modeInput) modeInput.value = mode;

  const weightRow = document.getElementById("measWeightRow");
  const cmGrid = document.getElementById("measCmGrid");
  if (weightRow) weightRow.classList.toggle("hidden", mode === "cm");
  if (cmGrid) cmGrid.classList.toggle("hidden", mode === "weight");

  const activeCls = "py-1.5 rounded-xl text-[11px] font-extrabold bg-white text-teal-700 shadow-2xs";
  const inactiveCls = "py-1.5 rounded-xl text-[11px] font-bold text-slate-600";

  const bW = document.getElementById("btnModeWeight");
  const bC = document.getElementById("btnModeCm");
  const bB = document.getElementById("btnModeBoth");
  if (bW) bW.className = mode === "weight" ? activeCls : inactiveCls;
  if (bC) bC.className = mode === "cm" ? activeCls : inactiveCls;
  if (bB) bB.className = mode === "both" ? activeCls : inactiveCls;
}

// Roep deze aan bij het openen van bodyMeasurementModal:
// openBodyMeasurementModal(mode = "both")
function applyBodyModalMode(mode = "both") {
  setBodyMeasureMode(mode);
  if (mode === "weight") {
    const wEl = document.getElementById("measWeightInput");
    if (wEl) setTimeout(() => wEl.focus(), 50);
  } else if (mode === "cm") {
    const waistEl = document.getElementById("measWaistInput");
    if (waistEl) setTimeout(() => waistEl.focus(), 50);
  }
}

function renderCycleContextHints(refDateStr) {
  const phase = getCyclePhaseKeyForDate(refDateStr);
  const t = (typeof I18N !== "undefined" && I18N[currentLang]) ? I18N[currentLang] : I18N.nl;

  // 1. Dagboek cyclus-hint
  const diaryBanner = document.getElementById("diaryCycleContextBanner");
  if (diaryBanner) {
    let msg = "";
    if (phase === "luteal") msg = t.diaryCycleHintLuteal;
    else if (phase === "menstrual") msg = t.diaryCycleHintMenstrual;
    else if (phase === "follicular") msg = t.diaryCycleHintFollicular;
    else if (phase === "ovulation") msg = t.diaryCycleHintOvulation;

    diaryBanner.textContent = msg;
    diaryBanner.classList.toggle("hidden", !msg);
  }

  // 2. Body tab gewichts- & vochtcontext bij luteale fase
  const bodyCtx = document.getElementById("bodyCycleWeightContext");
  if (bodyCtx) {
    const showLutealWeightNote = phase === "luteal";
    bodyCtx.textContent = showLutealWeightNote ? t.lutealWeightContext : "";
    bodyCtx.classList.toggle("hidden", !showLutealWeightNote);
  }
}
window.setBodyMeasureMode = setBodyMeasureMode;

function ensureFavoritesArray() {
  if (!Array.isArray(userData.favoriteMeals)) {
    userData.favoriteMeals = [];
  }
  if (!Array.isArray(userData.favoriteProductIds)) {
    userData.favoriteProductIds = [];
  }
  if (!Array.isArray(userData.favoriteRecipeIds)) {
    userData.favoriteRecipeIds = [];
  }
}

async function toggleFuelFavoriteId(field, id) {
  ensureFavoritesArray();
  const favoriteId = String(id || "").trim();
  if (!favoriteId) return;

  const favorites = userData[field];
  const index = favorites.indexOf(favoriteId);
  if (index === -1) favorites.push(favoriteId);
  else favorites.splice(index, 1);

  await saveUserData(false);
}

window.toggleProductFavorite = async function (productId, event) {
  event?.stopPropagation();
  await toggleFuelFavoriteId("favoriteProductIds", productId);
  if (typeof renderProductsTab === "function") renderProductsTab();
};

window.toggleRecipeFavorite = async function (recipeId, event) {
  event?.stopPropagation();
  await toggleFuelFavoriteId("favoriteRecipeIds", recipeId);
  if (typeof renderRecipesTab === "function") renderRecipesTab();
}

window.saveMealSlotAsFavorite = async function (slotIdx) {
  ensureFavoritesArray();
  const t = (typeof I18N !== "undefined" && I18N[currentLang]) ? I18N[currentLang] : I18N.nl;
  const { day } = calculateDayTotals(selectedDate);
  const items = day?.meals?.[String(slotIdx)] || [];
  if (!items.length) return;

  const slotName = userData.mealSlots?.[slotIdx] || "Maaltijd";
  const suggestedName = items.length === 1
    ? `${slotName}: ${items[0].name}`
    : `${slotName} (${items.map(i => i.name).slice(0, 2).join(" + ")})`;

  const chosenName = window.prompt(t.favoritePromptName, suggestedName);
  if (chosenName === null) return;
  const finalName = chosenName.trim() || suggestedName;

  const favEntry = {
    id: Date.now().toString(),
    name: finalName,
    slotIndex: Number(slotIdx),
    items: items.map(item => ({
      productId: item.productId || null,
      mealPrepId: item.mealPrepId || null,
      recipeId: item.recipeId || null,
      isMealPrep: Boolean(item.isMealPrep),
      isRecipe: Boolean(item.isRecipe),
      name: item.name,
      grams: item.grams != null ? Number(item.grams) : null,
      portions: item.portions != null ? Number(item.portions) : null,
      kcal: Number(item.kcal || 0),
      protein: Number(item.protein || 0),
      carbs: Number(item.carbs || 0),
      fat: Number(item.fat || 0),
      fiber: Number(item.fiber || 0),
      salt: Number(item.salt || 0)
    }))
  };

  userData.favoriteMeals.unshift(favEntry);
  await saveUserData(true);
  if (typeof showToast === "function") showToast(t.favoriteSavedToast, "bg-emerald-600");
};

window.deleteFavoriteMeal = async function (favId) {
  ensureFavoritesArray();
  userData.favoriteMeals = userData.favoriteMeals.filter(f => f.id !== favId);
  await saveUserData(true);
  if (typeof renderMealFoodPicker === "function") renderMealFoodPicker();
};

window.addFavoriteMealToDiary = async function (favId) {
  ensureFavoritesArray();
  const t = (typeof I18N !== "undefined" && I18N[currentLang]) ? I18N[currentLang] : I18N.nl;
  const fav = userData.favoriteMeals.find(f => f.id === favId);
  if (!fav || !Array.isArray(fav.items) || !fav.items.length) return;

  const slotSelect = document.getElementById("addFoodMealSlotSelect");
  const targetSlotIdx = slotSelect ? Number(slotSelect.value) : Number(activeMealSlotIndex || 0);
  const statusEl = document.getElementById("mealConsumptionStatus");
  const statusVal = statusEl ? statusEl.value : "consumed";

  const day = getDayRecord(selectedDate);
  const slotKey = String(targetSlotIdx);
  if (!Array.isArray(day.meals[slotKey])) day.meals[slotKey] = [];

  fav.items.forEach(srcItem => {
    day.meals[slotKey].push({
      ...srcItem,
      status: statusVal,
      deductedFromStock: false,
      deductedLocation: null
    });
  });

  await saveUserData(true);
  closeModal("addFoodModal");
  if (typeof renderDiaryTab === "function") renderDiaryTab();
  if (typeof renderDashboardTab === "function") renderDashboardTab();
  if (typeof showToast === "function") showToast(t.favoriteAddedToast, "bg-emerald-600");
};

function renderFavoritesPickerList() {
  ensureFavoritesArray();
  const listEl = document.getElementById("mealFoodPickerList");
  if (!listEl) return;
  const t = (typeof I18N !== "undefined" && I18N[currentLang]) ? I18N[currentLang] : I18N.nl;
  const favoriteProductIds = new Set(userData.favoriteProductIds.map(String));
  const favoriteRecipeIds = new Set(userData.favoriteRecipeIds.map(String));
  const favoriteProducts = Array.from(productsMap.values())
    .map(product => normalizeProductRecord(product))
    .filter(product => favoriteProductIds.has(String(product.id)));
  const favoriteRecipes = getRecipesList()
    .filter(recipe => favoriteRecipeIds.has(String(recipe.id)));

  if (!userData.favoriteMeals.length && !favoriteProducts.length && !favoriteRecipes.length) {
    listEl.innerHTML = `<p class="text-xs text-slate-400 italic text-center py-6">${t.emptyFavorites}</p>`;
    return;
  }

  const sectionHeader = (label, count) => `
    <h4 class="px-1 text-[11px] font-extrabold uppercase tracking-wide text-slate-500">${label} (${count})</h4>
  `;

  const mealsHtml = userData.favoriteMeals.length ? `
    <section class="space-y-2">
      ${sectionHeader(currentLang === "en" ? "Meals" : "Maaltijden", userData.favoriteMeals.length)}
      ${userData.favoriteMeals.map(fav => {
    const items = fav.items || [];
    const totKcal = Math.round(items.reduce((s, x) => s + Number(x.kcal || 0), 0));
    const totProt = items.reduce((s, x) => s + Number(x.protein || 0), 0).toFixed(1);
    const detailNames = items.map(i => `${escapeHtml(i.name)} (${i.isMealPrep || i.isRecipe
      ? `${i.portions || 1} ${escapeHtml(t.portionsUnit)}`
      : `${i.grams || 0}g`})`).join(" • ");

    return `
      <div class="rounded-2xl bg-slate-50 border border-slate-200 p-3 flex items-start justify-between gap-2">
        <div class="min-w-0 flex-1">
          <div class="font-extrabold text-xs text-slate-900 truncate">⭐ ${escapeHtml(fav.name)}</div>
          <div class="text-[11px] font-bold text-teal-700 mt-0.5">
            ${t.favoriteItemsSummary.replace("{0}", items.length).replace("{1}", totKcal).replace("{2}", totProt)}
          </div>
          <div class="text-[11px] text-slate-500 mt-1 leading-snug">${detailNames}</div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <button type="button" onclick="addFavoriteMealToDiary('${fav.id}')" class="px-2.5 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-extrabold shadow">
            ${t.addFavoriteNowBtn}
          </button>
          <button type="button" onclick="deleteFavoriteMeal('${fav.id}')" class="p-1.5 rounded-xl text-rose-500 hover:bg-rose-50 text-xs font-bold">✕</button>
        </div>
      </div>
    `;
      }).join("")}
    </section>
  ` : "";

  const productsHtml = favoriteProducts.length ? `
    <section class="space-y-2">
      ${sectionHeader(currentLang === "en" ? "Products" : "Producten", favoriteProducts.length)}
      ${favoriteProducts.map(product => `
        <button type="button" data-favorite-product-select="${escapeHtml(product.id)}"
          class="w-full text-left p-3 rounded-2xl border border-amber-200/80 hover:border-amber-400 bg-amber-50/50 transition flex items-center justify-between gap-2">
          <span class="min-w-0">
            <span class="block font-extrabold text-xs text-slate-900 truncate">⭐ ${escapeHtml(product.name)}</span>
            <span class="block text-[11px] text-slate-600">${escapeHtml(getProductCategoryLabel(product.category))} · ${formatFuelMacrosLine(product.macros, "label")}</span>
          </span>
          <span class="shrink-0 text-xs font-extrabold text-amber-700">+</span>
        </button>
      `).join("")}
    </section>
  ` : "";

  const recipesHtml = favoriteRecipes.length ? `
    <section class="space-y-2">
      ${sectionHeader(currentLang === "en" ? "Recipes" : "Recepten", favoriteRecipes.length)}
      ${favoriteRecipes.map(recipe => {
        const { perServing } = computeRecipeMacros(recipe);
        return `
          <button type="button" data-favorite-recipe-prep="${escapeHtml(recipe.id)}"
            class="w-full text-left p-3 rounded-2xl border border-amber-200/80 hover:border-amber-400 bg-amber-50/50 transition flex items-center justify-between gap-2">
            <span class="min-w-0">
              <span class="block font-extrabold text-xs text-slate-900 truncate">⭐ ${escapeHtml(recipe.title)}</span>
              <span class="block text-[11px] text-slate-600">${recipe.defaultServings} ${recipe.defaultServings === 1 ? (currentLang === "en" ? "serving" : "portie") : (currentLang === "en" ? "servings" : "porties")} · ${formatRecipeIconMacros(perServing)}</span>
            </span>
            <span class="shrink-0 text-[11px] font-extrabold text-amber-700">${currentLang === "en" ? "Prep" : "Mealpreppen"}</span>
          </button>
        `;
      }).join("")}
    </section>
  ` : "";

  listEl.innerHTML = `<div class="space-y-3">${mealsHtml}${productsHtml}${recipesHtml}</div>`;
  listEl.querySelectorAll("[data-favorite-product-select]").forEach(button => {
    button.addEventListener("click", () => window.selectProductForMeal(button.dataset.favoriteProductSelect));
  });
  listEl.querySelectorAll("[data-favorite-recipe-prep]").forEach(button => {
    button.addEventListener("click", () => {
      closeModal("addFoodModal");
      window.openMealPrepBuilderModal(button.dataset.favoriteRecipePrep);
    });
  });
}
let activeChartTab = "weight";
const chartInstances = {
  weight: null,
  cm: null,
  pr: null
};

const cyclePhaseColors = {
  menstrual: "rgba(244, 63, 94, 0.14)",
  follicular: "rgba(14, 165, 233, 0.14)",
  ovulation: "rgba(245, 158, 11, 0.16)",
  luteal: "rgba(99, 102, 241, 0.15)"
};

const cyclePhaseBackgroundPlugin = {
  id: "cyclePhaseBackground",
  beforeDatasetsDraw(chart, args, pluginOptions) {
    const phases = pluginOptions?.phases || [];
    if (!phases.length) return;
    const { ctx, chartArea, scales } = chart;
    if (!chartArea || !scales?.x) return;

    ctx.save();
    const xScale = scales.x;
    const count = phases.length;

    for (let i = 0; i < count; i++) {
      const phase = phases[i];
      if (!phase || !cyclePhaseColors[phase]) continue;

      const centerX = xScale.getPixelForValue(i);
      const prevCenter = i > 0 ? xScale.getPixelForValue(i - 1) : null;
      const nextCenter = i < count - 1 ? xScale.getPixelForValue(i + 1) : null;

      const left = prevCenter !== null ? (prevCenter + centerX) / 2 : chartArea.left;
      const right = nextCenter !== null ? (centerX + nextCenter) / 2 : chartArea.right;

      ctx.fillStyle = cyclePhaseColors[phase];
      ctx.fillRect(left, chartArea.top, Math.max(1, right - left), chartArea.bottom - chartArea.top);
    }
    ctx.restore();
  }
};

function destroyChartInstance(key) {
  if (chartInstances[key]) {
    chartInstances[key].destroy();
    chartInstances[key] = null;
  }
}

window.setActiveChartTab = function (tabKey) {
  activeChartTab = tabKey;

  const activeCls = "px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold bg-white text-teal-700 shadow-2xs";
  const inactiveCls = "px-2.5 py-1.5 rounded-xl text-[11px] font-bold text-slate-600";

  const bW = document.getElementById("btnChartTabWeight");
  const bC = document.getElementById("btnChartTabCm");
  const bP = document.getElementById("btnChartTabPr");
  if (bW) bW.className = tabKey === "weight" ? activeCls : inactiveCls;
  if (bC) bC.className = tabKey === "cm" ? activeCls : inactiveCls;
  if (bP) bP.className = tabKey === "pr" ? activeCls : inactiveCls;

  document.getElementById("chartPanelWeight")?.classList.toggle("hidden", tabKey !== "weight");
  document.getElementById("chartPanelCm")?.classList.toggle("hidden", tabKey !== "cm");
  document.getElementById("chartPanelPr")?.classList.toggle("hidden", tabKey !== "pr");

  renderProgressCharts();
};

function collectPrSeriesByExercise() {
  const byExercise = new Map();

  const addPoint = (exerciseName, dateStr, val) => {
    const cleanName = String(exerciseName || "").trim();
    const num = Number(val);
    if (!cleanName || !Number.isFinite(num) || num <= 0) return;
    if (!byExercise.has(cleanName)) byExercise.set(cleanName, []);
    byExercise.get(cleanName).push({
      date: dateStr || "",
      value: num
    });
  };

  (userData?.workouts || []).forEach(w => {
    if (!w || !w.exercise) return;
    const meta = typeof getExerciseMeta === "function" ? getExerciseMeta(w.exercise) : null;
    if (w.isCardio || meta?.type === "Cardio") return;

    let sessionMaxWeight = 0;
    if (Array.isArray(w.setsDetail) && w.setsDetail.length > 0) {
      sessionMaxWeight = w.setsDetail.reduce(
        (maxKg, s) => Math.max(maxKg, Number(s?.weight || 0)),
        0
      );
    }
    if (!sessionMaxWeight) {
      sessionMaxWeight = Number(w.weight || 0);
    }

    addPoint(w.exercise, w.date || "", sessionMaxWeight);
  });

  const sortedMap = new Map();
  const sortedNames = Array.from(byExercise.keys()).sort((a, b) =>
    a.localeCompare(b, currentLang === "nl" ? "nl" : "en", { sensitivity: "base" })
  );

  for (const name of sortedNames) {
    const pts = byExercise.get(name) || [];
    pts.sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    sortedMap.set(name, pts);
  }

  return sortedMap;
}

// Snelheid: Chart.js wordt pas geladen als het tabblad met de grafieken geopend wordt.
const CHART_JS_URL = "https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js";
let chartJsPromise = null;

function ensureChartJs() {
  if (typeof Chart !== "undefined") return Promise.resolve();
  if (!chartJsPromise) {
    chartJsPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = CHART_JS_URL;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        chartJsPromise = null;
        reject(new Error("Chart.js kon niet geladen worden"));
      };
      document.head.appendChild(s);
    });
  }
  return chartJsPromise;
}

function renderProgressCharts() {
  // Grafieken alleen tekenen als het tabblad zichtbaar is.
  if (activeTab !== "body") return;
  if (typeof Chart === "undefined") {
    ensureChartJs()
      .then(() => { if (activeTab === "body") renderProgressCharts(); })
      .catch((e) => console.warn(e));
    return;
  }
  const t = (typeof I18N !== "undefined" && I18N[currentLang]) ? I18N[currentLang] : I18N.nl;

  // Labels & legend
  const secTitle = document.getElementById("lblChartsSectionTitle");
  if (secTitle) secTitle.textContent = t.chartsSectionTitle;
  const bW = document.getElementById("btnChartTabWeight");
  const bC = document.getElementById("btnChartTabCm");
  const bP = document.getElementById("btnChartTabPr");
  if (bW) bW.textContent = t.chartTabWeight;
  if (bC) bC.textContent = t.chartTabCm;
  if (bP) bP.textContent = t.chartTabPr;

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  setTxt("lblLegendMenstrual", t.cycleLegendMenstrual);
  setTxt("lblLegendFollicular", t.cycleLegendFollicular);
  setTxt("lblLegendOvulation", t.cycleLegendOvulation);
  setTxt("lblLegendLuteal", t.cycleLegendLuteal);
  setTxt("lblSelectCmMetric", t.selectCmMetric);
  setTxt("lblSelectPrExercise", t.selectPrExercise);

  // Dropdown-opties voor omtrekmaten vertalen met behoud van huidige selectie
  const cmSelectEl = document.getElementById("cmMetricSelect");
  let metricKey = "waist";
  if (cmSelectEl) {
    const prevMetric = cmSelectEl.value || "waist";
    const cmOptions = [
      { value: "waist", label: t.cmOptWaist || "Taille (cm)" },
      { value: "hips", label: t.cmOptHips || "Heupen (cm)" },
      { value: "chest", label: t.cmOptChest || "Borst (cm)" },
      { value: "thigh", label: t.cmOptThigh || "Bovenbeen (cm)" },
      { value: "arm", label: t.cmOptArm || "Bovenarm (cm)" },
      { value: "neck", label: t.cmOptNeck || "Nek (cm)" }
    ];
    cmSelectEl.innerHTML = cmOptions
      .map(opt => `<option value="${opt.value}">${opt.label}</option>`)
      .join("");
    const hasPrev = cmOptions.some(opt => opt.value === prevMetric);
    cmSelectEl.value = hasPrev ? prevMetric : "waist";
    metricKey = cmSelectEl.value;
    cmSelectEl.onchange = () => renderProgressCharts();
  }

  const sortedMeas = [...(userData?.bodyMeasurements || [])].sort((a, b) => a.date.localeCompare(b.date));

  // 1. Gewicht + cyclusfase achtergrond
  const wCanvas = document.getElementById("weightCycleChartCanvas");
  const wEmpty = document.getElementById("weightChartEmptyMsg");
  const weightEntries = sortedMeas.filter(m => m.weight != null && m.weight !== "" && Number(m.weight) > 0);
  if (wCanvas && wEmpty) {
    if (weightEntries.length < 2) {
      destroyChartInstance("weight");
      wCanvas.classList.add("hidden");
      wEmpty.textContent = t.noChartData;
      wEmpty.classList.remove("hidden");
    } else {
      wEmpty.classList.add("hidden");
      wCanvas.classList.remove("hidden");
      const labels = weightEntries.map(m => m.date);
      const values = weightEntries.map(m => Number(m.weight));
      const phases = typeof getCyclePhaseKeyForDate === "function"
        ? weightEntries.map(m => getCyclePhaseKeyForDate(m.date))
        : [];

      destroyChartInstance("weight");
      chartInstances.weight = new Chart(wCanvas, {
        type: "line",
        data: {
          labels,
          datasets: [{
            label: "kg",
            data: values,
            borderColor: "#0d9488",
            backgroundColor: "#0d9488",
            borderWidth: 2.5,
            pointRadius: 3.5,
            tension: 0.25
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            cyclePhaseBackground: { phases }
          },
          scales: {
            y: { ticks: { callback: v => `${v} kg` } }
          }
        },
        plugins: [cyclePhaseBackgroundPlugin]
      });
    }
  }

  // 2. Omtrekmaten (cm)
  const cmCanvas = document.getElementById("cmProgressChartCanvas");
  const cmEmpty = document.getElementById("cmChartEmptyMsg");

  const metricAliases = {
    waist: ["waist", "taille"],
    hips: ["hips", "heupen"],
    chest: ["chest", "borst"],
    thigh: ["thigh", "bovenbeen", "leg"],
    arm: ["arm", "bovenarm"],
    neck: ["neck", "nek"]
  };

  const getCmVal = (m, key) => {
    const keys = metricAliases[key] || [key];
    for (const k of keys) {
      const n = Number(m?.[k]);
      if (m?.[k] != null && m?.[k] !== "" && Number.isFinite(n) && n > 0) {
        return n;
      }
    }
    return null;
  };

  const cmEntries = sortedMeas.filter(m => getCmVal(m, metricKey) !== null);
  if (cmCanvas && cmEmpty) {
    if (cmEntries.length < 2) {
      destroyChartInstance("cm");
      cmCanvas.classList.add("hidden");
      cmEmpty.textContent = t.noChartData;
      cmEmpty.classList.remove("hidden");
    } else {
      cmEmpty.classList.add("hidden");
      cmCanvas.classList.remove("hidden");
      destroyChartInstance("cm");
      chartInstances.cm = new Chart(cmCanvas, {
        type: "line",
        data: {
          labels: cmEntries.map(m => m.date),
          datasets: [{
            label: "cm",
            data: cmEntries.map(m => getCmVal(m, metricKey)),
            borderColor: "#0284c7",
            backgroundColor: "#0284c7",
            borderWidth: 2.5,
            pointRadius: 3.5,
            tension: 0.25
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            y: { ticks: { callback: v => `${v} cm` } }
          }
        }
      });
    }
  }

  // 3. PR Progressie
  const prCanvas = document.getElementById("prProgressChartCanvas");
  const prEmpty = document.getElementById("prChartEmptyMsg");
  const prSelect = document.getElementById("prExerciseSelect");
  const prMap = collectPrSeriesByExercise();
  const exerciseNames = Array.from(prMap.keys());

  if (prSelect) {
    const prevVal = prSelect.value;
    prSelect.innerHTML = exerciseNames.length
      ? exerciseNames.map(name => `<option value="${name}">${name}</option>`).join("")
      : `<option value="">-</option>`;
    if (prevVal && exerciseNames.includes(prevVal)) {
      prSelect.value = prevVal;
    }
    prSelect.onchange = () => renderProgressCharts();
  }

  const chosenEx = prSelect?.value || exerciseNames[0] || "";
  const prPts = chosenEx ? (prMap.get(chosenEx) || []) : [];

  if (prCanvas && prEmpty) {
    if (prPts.length < 2) {
      destroyChartInstance("pr");
      prCanvas.classList.add("hidden");
      prEmpty.textContent = t.noChartData;
      prEmpty.classList.remove("hidden");
    } else {
      prEmpty.classList.add("hidden");
      prCanvas.classList.remove("hidden");
      destroyChartInstance("pr");
      chartInstances.pr = new Chart(prCanvas, {
        type: "line",
        data: {
          labels: prPts.map(p => p.date || "#"),
          datasets: [{
            label: chosenEx,
            data: prPts.map(p => p.value),
            borderColor: "#d97706",
            backgroundColor: "#d97706",
            borderWidth: 2.5,
            pointRadius: 4,
            tension: 0.2
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            y: { ticks: { callback: v => `${v} kg` } }
          }
        }
      });
    }
  }
}

window.renderProgressCharts = renderProgressCharts;

window.openEditStockBatchModal = function (batchId) {
  const targetId = String(batchId || "");
  const batches = Array.isArray(window.stockBatches) ? window.stockBatches : [];
  const batch = batches.find((b) => b && String(b.id) === targetId);
  if (!batch) return;

  const modal = document.getElementById("editStockBatchModal");
  if (!modal) return;

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  };
  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setVal("editStockBatchId", batch.id);
  setText("editStockBatchTitle", batch.title || "Voorraadbatch");
  setVal("editStockBatchLocation", batch.location || "fridge");
  setVal("editStockBatchPortions", Number(batch.portions) || 0);
  setVal("editStockBatchProdDate", batch.productionDate || "");
  setVal("editStockBatchExpDate", batch.expiryDate || "");

  modal.classList.remove("hidden");
};

window.closeEditStockBatchModal = function () {
  document.getElementById("editStockBatchModal")?.classList.add("hidden");
};

window.saveEditedStockBatch = async function (event) {
  event?.preventDefault();
  try {
    const id = document.getElementById("editStockBatchId")?.value;
    const batches = Array.isArray(window.stockBatches) ? window.stockBatches : [];
    const idx = batches.findIndex((b) => b && String(b.id) === String(id));
    if (idx < 0) return;

    const batch = batches[idx];
    const newPortions = Math.max(0, Number(document.getElementById("editStockBatchPortions")?.value) || 0);

    batch.location = document.getElementById("editStockBatchLocation")?.value || batch.location;
    batch.portions = newPortions;
    batch.productionDate = document.getElementById("editStockBatchProdDate")?.value || "";
    batch.expiryDate = document.getElementById("editStockBatchExpDate")?.value || "";

    if (newPortions <= 0) {
      batches.splice(idx, 1);
      if (typeof deleteStockBatchFromFirestore === "function") {
        await deleteStockBatchFromFirestore(batch.id);
      }
    } else if (typeof saveStockBatchToFirestore === "function") {
      await saveStockBatchToFirestore(batch);
    }

    const ud = typeof getSafeUserData === "function" ? getSafeUserData() : null;
    if (ud && Array.isArray(ud.stockBatches)) {
      ud.stockBatches = batches.slice();
    }


    window.closeEditStockBatchModal();
    if (typeof renderInventoryTab === "function") renderInventoryTab();
  } catch (err) {
    console.error("saveEditedStockBatch failed:", err);
  }
};
function normalizeServingUnitAndAmount(rawAmount, rawUnit, fallbackGrams) {
  const num = Number(rawAmount);
  let amount = Number.isFinite(num) && num > 0 ? num : (Number(fallbackGrams) || 1);
  const unitClean = String(rawUnit || (fallbackGrams ? "g" : "portie"))
    .trim()
    .toLowerCase();

  if (unitClean === "mg") {
    return { amount: amount / 1000, unit: "g" };
  }
  if (unitClean === "kg") {
    return { amount: amount * 1000, unit: "g" };
  }
  if (unitClean === "gr" || unitClean === "gram" || unitClean === "grams" || unitClean === "g") {
    return { amount, unit: "g" };
  }
  if (unitClean === "l" || unitClean === "liter" || unitClean === "litre") {
    return { amount: amount * 1000, unit: "ml" };
  }
  if (unitClean === "ml") {
    return { amount, unit: "ml" };
  }

  return { amount, unit: rawUnit ? String(rawUnit).trim() : "portie" };
}

window.getCatalogProductsForStock = function () {
  const ud = typeof getSafeUserData === "function" ? getSafeUserData() : null;

  let cachedCustomProducts = [];
  try {
    const uid = window.currentUser?.uid || window.auth?.currentUser?.uid || "";
    const key =
      (uid && localStorage.getItem(`${USER_DATA_CACHE_PREFIX}${uid}`) ? `${USER_DATA_CACHE_PREFIX}${uid}` : null) ||
      Object.keys(localStorage).find((k) => k.startsWith(USER_DATA_CACHE_PREFIX));
    if (key) {
      const parsed = JSON.parse(localStorage.getItem(key) || "{}");
      if (Array.isArray(parsed.customProducts)) {
        cachedCustomProducts = parsed.customProducts;
      } else if (parsed.customProducts && typeof parsed.customProducts === "object") {
        cachedCustomProducts = Object.values(parsed.customProducts);
      }
    }
  } catch (_) {}

  const mapItems = window.productsMap ? Array.from(window.productsMap.values()) : [];

  const personalRaw = [
    ...mapItems.filter((p) => p?.scope === "private" || p?.scope === "personal"),
    ...(Array.isArray(window.personalProducts) ? window.personalProducts : []),
    ...(Array.isArray(ud?.customProducts) ? ud.customProducts : []),
    ...cachedCustomProducts,
  ];

  const globalRaw = [
    ...mapItems.filter((p) => p?.scope !== "private" && p?.scope !== "personal"),
    ...(Array.isArray(window.sharedProducts) ? window.sharedProducts : []),
    ...(Array.isArray(window.globalProducts) ? window.globalProducts : []),
  ];

  const seen = new Set();
  const normalize = (item, scope, idx) => {
    if (!item || typeof item !== "object") return null;
    const name = String(item.name || item.title || item.label || item.productName || "").trim();
    if (!name) return null;

    const rawId = item.id ?? item.productId ?? item.code ?? `${name}_${idx}`;
    const key = `${scope}:${String(rawId)}`;
    if (seen.has(key)) return null;
    seen.add(key);

    const rawAmt =
      item.servingSize ?? item.servingAmount ?? item.portionSize ?? item.servingGrams ?? 1;
    const rawUnit =
      item.servingUnit ?? item.portionUnit ?? item.unit ?? (item.servingGrams ? "g" : "portie");
    const { amount: servingAmount, unit: servingUnit } = normalizeServingUnitAndAmount(
      rawAmt,
      rawUnit,
      item.servingGrams
    );

    const formattedAmt = Number.isInteger(servingAmount)
      ? String(servingAmount)
      : String(Number(servingAmount.toFixed(2)));
    const servingLabel = String(
      item.servingLabel ?? item.portionLabel ?? `${formattedAmt} ${servingUnit}`
    ).trim();

    return {
      key,
      id: item.id ?? rawId,
      scope,
      name,
      kcal: Number(item.kcal ?? item.calories ?? item.servingKcal ?? 0) || 0,
      protein: Number(item.protein ?? item.proteins ?? item.servingProtein ?? 0) || 0,
      carbs: Number(item.carbs ?? item.carbohydrates ?? item.servingCarbs ?? 0) || 0,
      fat: Number(item.fat ?? item.fats ?? item.servingFat ?? 0) || 0,
      fiber: Number(item.fiber ?? item.fibers ?? item.servingFiber ?? 0) || 0,
      servingAmount,
      servingUnit,
      servingLabel,
    };
  };

  const byName = (a, b) => a.name.localeCompare(b.name, "nl");
  const personal = personalRaw.map((p, i) => normalize(p, "personal", i)).filter(Boolean).sort(byName);
  const global = globalRaw.map((p, i) => normalize(p, "global", i)).filter(Boolean).sort(byName);

  return { personal, global, all: [...personal, ...global] };
};

window.getCatalogProductsForStock = function () {
  const ud = typeof getSafeUserData === "function" ? getSafeUserData() : null;

  let cachedCustomProducts = [];
  try {
    const uid = window.currentUser?.uid || window.auth?.currentUser?.uid || "";
    const key =
      (uid && localStorage.getItem(`${USER_DATA_CACHE_PREFIX}${uid}`) ? `${USER_DATA_CACHE_PREFIX}${uid}` : null) ||
      Object.keys(localStorage).find((k) => k.startsWith(USER_DATA_CACHE_PREFIX));
    if (key) {
      const parsed = JSON.parse(localStorage.getItem(key) || "{}");
      if (Array.isArray(parsed.customProducts)) {
        cachedCustomProducts = parsed.customProducts;
      } else if (parsed.customProducts && typeof parsed.customProducts === "object") {
        cachedCustomProducts = Object.values(parsed.customProducts);
      }
    }
  } catch (_) {}

  const mapItems = window.productsMap ? Array.from(window.productsMap.values()) : [];

  const personalRaw = [
    ...mapItems.filter((p) => p?.scope === "private" || p?.scope === "personal"),
    ...(Array.isArray(window.personalProducts) ? window.personalProducts : []),
    ...(Array.isArray(ud?.customProducts) ? ud.customProducts : []),
    ...cachedCustomProducts,
  ];

  const globalRaw = [
    ...mapItems.filter((p) => p?.scope !== "private" && p?.scope !== "personal"),
    ...(Array.isArray(window.sharedProducts) ? window.sharedProducts : []),
    ...(Array.isArray(window.globalProducts) ? window.globalProducts : []),
  ];

  const seen = new Set();
  const normalize = (item, scope, idx) => {
    if (!item || typeof item !== "object") return null;
    const name = String(item.name || item.title || item.label || item.productName || "").trim();
    if (!name) return null;

    const rawId = item.id ?? item.productId ?? item.code ?? `${name}_${idx}`;
    const key = `${scope}:${String(rawId)}`;
    if (seen.has(key)) return null;
    seen.add(key);

    const servingAmount =
      Number(item.servingSize ?? item.servingAmount ?? item.portionSize ?? item.servingGrams ?? 1) || 1;
    const servingUnit = String(
      item.servingUnit ?? item.portionUnit ?? item.unit ?? (item.servingGrams ? "g" : "portie")
    ).trim();
    const servingLabel = String(
      item.servingLabel ?? item.portionLabel ?? `${servingAmount} ${servingUnit}`
    ).trim();

    return {
      key,
      id: item.id ?? rawId,
      scope,
      name,
      kcal: Number(item.kcal ?? item.calories ?? item.servingKcal ?? 0) || 0,
      protein: Number(item.protein ?? item.proteins ?? item.servingProtein ?? 0) || 0,
      carbs: Number(item.carbs ?? item.carbohydrates ?? item.servingCarbs ?? 0) || 0,
      fat: Number(item.fat ?? item.fats ?? item.servingFat ?? 0) || 0,
      fiber: Number(item.fiber ?? item.fibers ?? item.servingFiber ?? 0) || 0,
      servingAmount,
      servingUnit,
      servingLabel,
    };
  };

  const byName = (a, b) => a.name.localeCompare(b.name, "nl");
  const personal = personalRaw.map((p, i) => normalize(p, "personal", i)).filter(Boolean).sort(byName);
  const global = globalRaw.map((p, i) => normalize(p, "global", i)).filter(Boolean).sort(byName);

  return { personal, global, all: [...personal, ...global] };
};

window.populateProductStockDropdown = function () {
  const prodSel = document.getElementById("addStockProductSelect");
  if (!prodSel) return;

  const { personal, global } = window.getCatalogProductsForStock();
  const groups = [];

  if (personal.length) {
    groups.push(
      `<optgroup label="Mijn producten">` +
        personal
          .map(
            (p) =>
              `<option value="${escapeHtml(p.key)}">${escapeHtml(p.name)} (${escapeHtml(p.servingLabel)})</option>`
          )
          .join("") +
        `</optgroup>`
    );
  }
  if (global.length) {
    groups.push(
      `<optgroup label="Globaal / gedeeld">` +
        global
          .map(
            (p) =>
              `<option value="${escapeHtml(p.key)}">${escapeHtml(p.name)} (${escapeHtml(p.servingLabel)})</option>`
          )
          .join("") +
        `</optgroup>`
    );
  }

  prodSel.innerHTML = groups.length
    ? groups.join("")
    : `<option value="">Geen producten beschikbaar</option>`;

  if (typeof window.syncAddStockDefaults === "function") {
    window.syncAddStockDefaults();
  }
};

// Start app
initApp();
