// js/fitness.js
import {
  FITNESS_SPORTS,
  DEFAULT_PINNED_SPORTS,
  getSportByCode,
  getSportLabel
} from "./data/fitnessSports.js";

import {
  FITNESS_EXERCISES,
  MUSCLE_GROUPS,
  getExerciseMeta
} from "./data/fitnessExercises.js";

const STORAGE_KEY_EXERCISES = "emp_fit_exercises_v1";
const STORAGE_KEY_PINNED = "emp_fit_pinned_sports_v1";
const STORAGE_KEY_WORKOUTS = "emp_fit_workouts_v1";
const STORAGE_KEY_TEMPLATES = "emp_fit_templates_v1";
const STORAGE_KEY_PRS = "emp_fit_prs_v1";
const STORAGE_KEY_PR_PREFS = "emp_fit_pr_prefs_v1";
const STORAGE_KEY_SPORT_GOALS = "emp_fit_sport_goals_v1";

const DEFAULT_TEMPLATES = [
  {
    id: "tpl-upper-power",
    title: "Upper Body Power",
    sportType: "weight_training",
    isPinned: true,
    visibility: "private",
    source: "empulse",
    exercises: [
      { id: "ex-bench", name: "Bench Press", supersetGroup: null, sets: [{ weightKg: 42, reps: 5, setType: "working", completed: false }] },
      { id: "ex-row", name: "Barbell Row", supersetGroup: null, sets: [{ weightKg: 40, reps: 8, setType: "working", completed: false }] }
    ]
  },
  {
    id: "tpl-treadmill-27",
    title: "Loopband Interval 27 min",
    sportType: "run",
    isPinned: false,
    visibility: "friends",
    source: "empulse",
    segments: [
      { type: "warmup", durationMin: 5, speedKmh: 5.5, inclinePct: 6 },
      { type: "run", durationMin: 10, speedKmh: 8, inclinePct: 1 },
      { type: "walk", durationMin: 2, speedKmh: 5, inclinePct: 0 },
      { type: "run", durationMin: 10, speedKmh: 8, inclinePct: 1 }
    ]
  }
];

/**
 * Structuur van emp_fit_prs_v1 (array van records, max 1 actief strength-PR per exerciseKey):
 * {
 *   id: "pr-strength-ex-deadlift",
 *   kind: "strength", // "strength" | "goal_pr"
 *   exerciseKey: "ex-deadlift",
 *   exerciseName: "Deadlift",
 *   loadMode: "barbell_total", // per_dumbbell, per_hand, machine, assistance, etc.
 *   bestWeightKg: 100,
 *   bestRepsAtWeight: 3,
 *   bestE1rmKg: 110,
 *   bestDate: "2026-12-20",
 *   source: "workout", // "workout" | "baseline"
 *   previousBest: { weightKg: 95, reps: 3, date: "2026-12-06" } | null
 * }
 *
 * Structuur van emp_fit_sport_goals_v1 (array van doelen voor cardio/wandelen/fietsen/etc.):
 * {
 *   id: "goal-running-5k",
 *   sportId: "running",
 *   label: "5 km onder 28 min",
 *   metric: "distance_km" | "duration_min" | "pace_min_km" | "steps",
 *   targetValue: 5,
 *   direction: "at_least" | "at_most",
 *   bestValue: 5.2,
 *   achievedDate: "2026-12-18",
 *   isAchieved: true
 * }
 */


let fitnessInitialized = false;
let activeSubtab = "log";
let modalState = null;

let templateFilterSport = "all";
let templateSearch = "";
let editingTemplateId = null;

let exerciseSearch = "";
let exerciseMuscleFilter = "all";
let exerciseBaseOnly = false;

let prSearch = "";
let prFilterMode = "all"; // "all" | "auto" | "manual"
let showManualPrBox = false;

let historyState = {
  search: "",
  sportFilter: "all",
  expandedIds: new Set()
};

const STORAGE_KEY_PINNED_EXERCISES = "emp_fit_pinned_exercises_v1";

function getPinnedExercises() {
  const raw = loadJson(STORAGE_KEY_PINNED_EXERCISES, []);
  return Array.isArray(raw) ? raw : [];
}

function togglePinnedExercise(name) {
  const clean = String(name || "").trim();
  if (!clean) return [];
  const current = getPinnedExercises();
  const exists = current.some((x) => x.toLowerCase() === clean.toLowerCase());
  const next = exists
    ? current.filter((x) => x.toLowerCase() !== clean.toLowerCase())
    : [...current, clean];
  saveJson(STORAGE_KEY_PINNED_EXERCISES, next);
  return next;
}
function getWorkoutSportIcon(workout) {
  const rawCode =
    workout?.sportType ||
    workout?.details?.sportType ||
    workout?.details?.sportId ||
    (typeof getWorkoutSportId === "function" ? getWorkoutSportId(workout) : "") ||
    "";
  const code = String(rawCode).toLowerCase();

  if (typeof getSportByCode === "function") {
    const meta = getSportByCode(code);
    if (meta?.icon) return meta.icon;
  }

  const icons = {
    weight_training: "🏋️",
    crossfit_hyrox: "⚡",
    run: "🏃",
    walk: "🚶",
    cycling: "🚴",
    swimming: "🏊",
    padel: "🎾",
    tennis: "🎾",
    football: "⚽",
    yoga: "🧘",
    hiking: "🥾"
  };

  return icons[code] || "🏋️";
}

function saveWorkoutRecord(workoutPayload, editingId = null) {
  const currentList = loadJson(STORAGE_KEY_WORKOUTS, []);
  const list = Array.isArray(currentList) ? [...currentList] : [];
  const targetId = editingId || workoutPayload.editingWorkoutId || workoutPayload.id || null;
  const nowIso = new Date().toISOString();

  const cleanPayload = { ...workoutPayload };
  delete cleanPayload.editingWorkoutId;

  let nextList;
  let savedRecord;

  if (targetId) {
    const idx = list.findIndex((w) => String(w.id) === String(targetId));
    if (idx !== -1) {
      const existing = list[idx];
      savedRecord = {
        ...existing,
        ...cleanPayload,
        id: existing.id,
        createdAt: existing.createdAt || cleanPayload.createdAt || nowIso,
        updatedAt: nowIso
      };
      list[idx] = savedRecord;
      nextList = list;
    }
  }

  if (!savedRecord) {
    savedRecord = {
      ...cleanPayload,
      id: cleanPayload.id || `wo-${Date.now()}`,
      createdAt: cleanPayload.createdAt || nowIso,
      updatedAt: nowIso
    };
    nextList = [savedRecord, ...list];
  }

  saveJson(STORAGE_KEY_WORKOUTS, nextList);
  window.onEmpFitnessWorkoutsChanged?.(nextList);
  window.dispatchEvent(new CustomEvent("empulse:pulse-data-updated"));

  let syncedPrs = [];
  try {
    syncedPrs = syncStrengthPrsFromWorkouts?.(nextList) || [];
    evaluateWorkoutAgainstSportGoals?.(savedRecord);
  } catch (err) {
    console.warn("[fitness] PR/goal sync after save failed:", err);
  }

  const workoutDate = String(savedRecord.date || savedRecord.completedAt || savedRecord.createdAt || "").slice(0, 10);
  const durationMin = Number(savedRecord.durationMin || savedRecord.details?.durationMin) || 0;
  const distanceKm = Number(savedRecord.distanceKm || savedRecord.details?.distanceKm) || 0;
  const exerciseCount = getWorkoutExercises(savedRecord).length;
  const workoutTitle = savedRecord.title || savedRecord.sportName || getSportLabel(savedRecord.sportType, getLang()) || (getLang() === "en" ? "Workout" : "Training");
  window.publishFriendFeed?.({
    sourceId: savedRecord.id,
    type: "workout",
    visibility: savedRecord.visibility,
    title: workoutTitle,
    summary: [durationMin ? `${durationMin} min` : "", distanceKm ? `${distanceKm} km` : "", exerciseCount ? `${exerciseCount} ${getLang() === "en" ? "exercises" : "oefeningen"}` : ""].filter(Boolean).join(" · "),
    date: workoutDate,
    durationMin,
    distanceKm,
    sportType: savedRecord.sportType,
    exerciseCount
  });
  syncedPrs
    .filter((pr) => pr.source === "workout" && String(pr.bestDate || "").slice(0, 10) === workoutDate)
    .forEach((pr) => window.publishFriendFeed?.({
      sourceId: `${savedRecord.id}_${pr.id}`,
      type: "pr",
      visibility: savedRecord.visibility,
      title: `${getLang() === "en" ? "New PR" : "Nieuw PR"} · ${pr.exerciseName}`,
      summary: `${Number(pr.bestWeightKg) || 0} kg × ${Number(pr.bestRepsAtWeight) || 0}`,
      date: workoutDate,
      category: pr.exerciseName
    }));

  return { nextList, savedRecord };
}

function getSelectedFitnessDate() {
  // Gebruik je bestaande datum-state uit de app als die er is, anders vandaag (YYYY-MM-DD)
  if (typeof getActiveDate === "function") return String(getActiveDate()).slice(0, 10);
  if (typeof currentDate === "string" && currentDate) return currentDate.slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

function getWorkoutsForDate(dateStr = getSelectedFitnessDate()) {
  const workouts = loadJson(STORAGE_KEY_WORKOUTS, []);
  if (!Array.isArray(workouts)) return [];
  const target = String(dateStr).slice(0, 10);

  return workouts
    .filter((w) => String(w?.date || w?.completedAt || w?.createdAt || "").slice(0, 10) === target)
    .sort((a, b) => String(b?.createdAt || "").localeCompare(String(a?.createdAt || "")));
}

function getWorkoutExercises(workout) {
  if (!workout || typeof workout !== "object") return [];
  const details = workout.details && typeof workout.details === "object" ? workout.details : {};

  if (Array.isArray(workout.exercises) && workout.exercises.length) return workout.exercises;
  if (Array.isArray(details.exercises) && details.exercises.length) return details.exercises;
  if (Array.isArray(details.blocks) && details.blocks.length) return details.blocks;
  if (Array.isArray(details.items) && details.items.length) return details.items;
  return [];
}

function getWorkoutSportId(workout) {
  return (
    workout?.sportType ||
    workout?.details?.sportType ||
    workout?.details?.sportId ||
    workout?.sportId ||
    ""
  );
}

function getPrRecords() {
  const saved = loadJson(STORAGE_KEY_PRS, []);
  return Array.isArray(saved) ? saved : [];
}

function savePrRecords(records) {
  saveJson(STORAGE_KEY_PRS, records);
  window.onEmpFitnessPrsChanged?.(records);
}

function getSportGoals() {
  const saved = loadJson(STORAGE_KEY_SPORT_GOALS, []);
  return Array.isArray(saved) ? saved : [];
}

function saveSportGoals(goals) {
  saveJson(STORAGE_KEY_SPORT_GOALS, goals);
  window.onEmpFitnessSportGoalsChanged?.(goals);
}

function isBetterStrengthSet(candidate, current) {
  if (!current) return true;
  const cw = Number(candidate.weightKg) || 0;
  const cr = Number(candidate.reps) || 0;
  const bw = Number(current.bestWeightKg) || 0;
  const br = Number(current.bestRepsAtWeight) || 0;

  if (cw > bw) return true;
  if (cw === bw && cr > br) return true;
  return false;
}

/**
 * Herberekent maximaal 1 actief PR per krachtoefening uit alle workouts,
 * met behoud van eventuele handmatige baseline-records waarvoor nog geen workout bestaat.
 */
function syncStrengthPrsFromWorkouts(workouts = loadJson(STORAGE_KEY_WORKOUTS, [])) {
  const existing = getPrRecords();
  const baselinesByKey = new Map(
    existing
      .filter((r) => r.kind === "strength" && r.source === "baseline")
      .map((r) => [r.exerciseKey, r])
  );
  const goalPrs = existing.filter((r) => r.kind === "goal_pr");

  const bestByKey = new Map();

  for (const w of Array.isArray(workouts) ? workouts : []) {
    const date = String(w?.date || w?.completedAt || w?.createdAt || "").slice(0, 10);
    const exercises = getWorkoutExercises(w);

    for (const ex of exercises) {
      const name = String(ex?.name || ex?.exerciseName || ex?.title || "").trim();
      if (!name) continue;

      const meta = typeof getExerciseMeta === "function" ? getExerciseMeta(name) : null;
      const method = meta?.registrationMethod || ex?.registrationMethod || "strength_sets";
      const loadMode = meta?.loadMode || ex?.loadMode || "machine";
      if (method !== "strength_sets" || loadMode === "assistance") continue;

      const key = normalizePrKey(name);
      const sets = Array.isArray(ex?.sets)
        ? ex.sets
        : Array.isArray(w?.details?.sets)
          ? w.details.sets
          : [];

      for (const s of sets) {
        if (s?.completed === false) continue;
        const reps = Number(s?.reps ?? s?.actualReps ?? s?.targetReps) || 0;
        const weightKg = Number(s?.weightKg ?? s?.weight ?? s?.loadKg ?? ex?.weightKg) || 0;
        if (weightKg <= 0 || reps <= 0) continue;

        const current = bestByKey.get(key);
        if (isBetterStrengthSet({ weightKg, reps }, current)) {
          const e1rm = reps === 1 ? weightKg : weightKg * (1 + reps / 30);
          bestByKey.set(key, {
            id: `pr-strength-${key}`,
            kind: "strength",
            exerciseKey: key,
            exerciseName: meta?.name || name,
            loadMode,
            bestWeightKg: weightKg,
            bestRepsAtWeight: reps,
            bestE1rmKg: Number(e1rm.toFixed(1)),
            bestDate: date,
            source: "workout",
            previousBest: current
              ? {
                  weightKg: current.bestWeightKg,
                  reps: current.bestRepsAtWeight,
                  date: current.bestDate
                }
              : null
          });
        }
      }
    }
  }

  // Baseline alleen behouden als er nog geen workout-PR voor die oefening is
  for (const [key, base] of baselinesByKey.entries()) {
    if (!bestByKey.has(key)) {
      bestByKey.set(key, base);
    }
  }

  const next = [...goalPrs, ...bestByKey.values()];
  savePrRecords(next);
  return [...bestByKey.values()];
}

/**
 * Toetst een afgeronde workout aan actieve sportdoelen (cardio, wandelen, fietsen, etc.).
 * Geeft de nieuw behaalde/verbeterde doelen terug voor een melding na afronden.
 */
function evaluateWorkoutAgainstSportGoals(workout) {
  const goals = getSportGoals();
  if (!goals.length || !workout) return [];

  const sportId = getWorkoutSportId(workout);
  const details = workout.details && typeof workout.details === "object" ? workout.details : {};
  const date = String(workout.date || workout.completedAt || new Date().toISOString()).slice(0, 10);
  const newlyAchieved = [];

  const nextGoals = goals.map((goal) => {
    if (String(goal.sportId || "").toLowerCase() !== sportId) return goal;

    let observed = null;
    if (goal.metric === "distance_km") {
      observed = Number(workout.distanceKm ?? details.distanceKm) || 0;
    }
    if (goal.metric === "duration_min") {
      observed = Number(workout.durationMin ?? details.durationMin) || 0;
    }
    if (goal.metric === "steps") {
      observed = Number(workout.steps ?? details.steps) || 0;
    }
    if (goal.metric === "pace_min_km") {
      const dist = Number(workout.distanceKm ?? details.distanceKm) || 0;
      const dur = Number(workout.durationMin ?? details.durationMin) || 0;
      observed = dist > 0 && dur > 0 ? dur / dist : null;
    }

    if (observed == null || observed <= 0) return goal;

    const lowerIsBetter = goal.direction === "at_most";
    const meetsTarget = lowerIsBetter
      ? observed <= Number(goal.targetValue)
      : observed >= Number(goal.targetValue);

    const prevBest = goal.bestValue == null ? null : Number(goal.bestValue);
    const isNewBest =
      prevBest == null
        ? meetsTarget
        : lowerIsBetter
          ? observed < prevBest
          : observed > prevBest;

    if (meetsTarget && isNewBest) {
      const updated = {
        ...goal,
        bestValue: Number(observed.toFixed(2)),
        achievedDate: date,
        isAchieved: true
      };
      newlyAchieved.push(updated);
      return updated;
    }

    return goal;
  });

  if (newlyAchieved.length) {
    saveSportGoals(nextGoals);
  }
  return newlyAchieved;
}

function normalizePrKey(name) {
  const meta = typeof getExerciseMeta === "function" ? getExerciseMeta(name) : null;
  if (meta?.id) return String(meta.id).toLowerCase();
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function getSavedPrs() {
  const saved = loadJson(STORAGE_KEY_PRS, []);
  return Array.isArray(saved) ? saved : [];
}

function savePrs(list) {
  saveJson(STORAGE_KEY_PRS, list);
  window.onEmpFitnessPrsChanged?.(list);
}

function getPrPrefs() {
  const saved = loadJson(STORAGE_KEY_PR_PREFS, {});
  return saved && typeof saved === "object" ? saved : {};
}

function savePrPrefs(prefs) {
  saveJson(STORAGE_KEY_PR_PREFS, prefs);
}

function formatLoadUnit(loadMode, lang) {
  if (loadMode === "per_dumbbell") return lang === "en" ? "kg / db" : "kg / dumbbell";
  if (loadMode === "per_hand") return lang === "en" ? "kg / hand" : "kg / hand";
  if (loadMode === "assistance") return lang === "en" ? "kg assist" : "kg hulp";
  return "kg";
}

function computePrCandidatesFromWorkouts(lang = "nl") {
  const workouts = loadJson(STORAGE_KEY_WORKOUTS, []);
  if (!Array.isArray(workouts)) return [];

  const map = new Map();

  for (const w of workouts) {
    const date = String(w?.date || w?.completedAt || w?.createdAt || "").slice(0, 10);
    const exercises = Array.isArray(w?.exercises) ? w.exercises : [];

    for (const ex of exercises) {
      const rawName = String(ex?.name || "").trim();
      if (!rawName) continue;

      const meta = typeof getExerciseMeta === "function" ? getExerciseMeta(rawName) : null;
      const key = normalizePrKey(rawName);
      const method = meta?.registrationMethod || "strength_sets";
      const loadMode = meta?.loadMode || "machine";
      const isAssistance = loadMode === "assistance";
      const suggested = Array.isArray(meta?.suggestedPrMetrics) ? meta.suggestedPrMetrics : [];

      let entry = map.get(key);
      if (!entry) {
        entry = {
          key,
          name: meta?.name || rawName,
          method,
          loadMode,
          isAssistance,
          suggestedMetrics: suggested,
          maxWeight: 0,
          maxWeightReps: 0,
          maxWeightDate: "",
          bestE1rm: 0,
          maxReps: 0,
          maxDurationSec: 0,
          maxDistanceM: 0,
          maxDurationMin: 0,
          sidesSeen: new Set()
        };
        map.set(key, entry);
      }

      const sets = Array.isArray(ex?.sets) ? ex.sets : [];
      for (const s of sets) {
        if (s?.completed === false) continue;
        if (s?.side) entry.sidesSeen.add(String(s.side));

        const reps = Number(s?.reps) || 0;
        const weight = Number(s?.weightKg ?? s?.weight ?? s?.assistanceKg) || 0;
        const durSec = Number(s?.durationSec) || 0;
        const distM = Number(s?.distanceM) || (Number(s?.distanceKm) ? Number(s.distanceKm) * 1000 : 0);

        if (!isAssistance && weight > entry.maxWeight) {
          entry.maxWeight = weight;
          entry.maxWeightReps = reps;
          entry.maxWeightDate = date;
        }

        if (!isAssistance && weight > 0 && reps > 0) {
          const e1rm = reps === 1 ? weight : weight * (1 + reps / 30);
          if (e1rm > entry.bestE1rm) entry.bestE1rm = e1rm;
        }

        if (reps > entry.maxReps) entry.maxReps = reps;
        if (durSec > entry.maxDurationSec) entry.maxDurationSec = durSec;
        if (distM > entry.maxDistanceM) entry.maxDistanceM = distM;
      }

      const durMin = Number(ex?.durationMin ?? w?.durationMin) || 0;
      if (method === "cardio" || method === "dance") {
        if (durMin > entry.maxDurationMin) entry.maxDurationMin = durMin;
        const distKm = Number(ex?.distanceKm ?? w?.distanceKm) || 0;
        if (distKm * 1000 > entry.maxDistanceM) entry.maxDistanceM = distKm * 1000;
      }
    }
  }

  return [...map.values()].map((e) => ({
    ...e,
    sides: [...e.sidesSeen],
    unitLabel: formatLoadUnit(e.loadMode, lang)
  }));
}

function computeAutoPrsFromWorkouts() {
  const workouts = loadJson(STORAGE_KEY_WORKOUTS, []);
  if (!Array.isArray(workouts)) return [];

  const map = new Map();

  for (const w of workouts) {
    const workoutDate = w?.date || w?.completedAt || w?.createdAt || "";
    const exercises = Array.isArray(w?.exercises) ? w.exercises : [];

    for (const ex of exercises) {
      const name = String(ex?.name || "").trim();
      if (!name) continue;
      const key = normalizePrKey(name);
      const sets = Array.isArray(ex?.sets) ? ex.sets : [];

      let entry = map.get(key);
      if (!entry) {
        const meta = typeof getExerciseMeta === "function" ? getExerciseMeta(name) : null;
        entry = {
          key,
          exerciseId: meta?.id || key,
          name: meta?.name || name,
          musclePrimary: meta?.muscleGroups?.primary || "",
          maxWeightKg: 0,
          maxWeightReps: 0,
          maxWeightDate: "",
          bestE1rmKg: 0,
          bestE1rmDate: "",
          maxReps: 0,
          maxRepsWeightKg: 0,
          maxVolumeKg: 0,
          sessionsCount: 0
        };
        map.set(key, entry);
      }

      let sessionVolume = 0;
      let hadCompletedSet = false;

      for (const s of sets) {
        if (s?.completed === false) continue;
        const reps = Number(s?.reps) || 0;
        const weight = Number(s?.weightKg ?? s?.weight) || 0;
        if (reps <= 0 && weight <= 0) continue;

        hadCompletedSet = true;
        sessionVolume += reps * weight;

        if (weight > entry.maxWeightKg || (weight === entry.maxWeightKg && reps > entry.maxWeightReps)) {
          entry.maxWeightKg = weight;
          entry.maxWeightReps = reps;
          entry.maxWeightDate = workoutDate;
        }

        if (reps > entry.maxReps) {
          entry.maxReps = reps;
          entry.maxRepsWeightKg = weight;
        }

        if (weight > 0 && reps > 0) {
          const e1rm = reps === 1 ? weight : weight * (1 + reps / 30);
          if (e1rm > entry.bestE1rmKg) {
            entry.bestE1rmKg = e1rm;
            entry.bestE1rmDate = workoutDate;
          }
        }
      }

      if (hadCompletedSet) {
        entry.sessionsCount += 1;
        if (sessionVolume > entry.maxVolumeKg) {
          entry.maxVolumeKg = sessionVolume;
        }
      }
    }
  }

  return [...map.values()].sort((a, b) => b.maxWeightKg - a.maxWeightKg || a.name.localeCompare(b.name));
}

function isFitnessAdmin() {
  return Boolean(window.empIsFitnessAdmin || window.empCurrentUserRole === "admin");
}

function getExerciseCatalog() {
  const saved = loadJson(STORAGE_KEY_EXERCISES, null);
  if (!Array.isArray(saved) || saved.length === 0) {
    saveJson(STORAGE_KEY_EXERCISES, FITNESS_EXERCISES);
    return [...FITNESS_EXERCISES];
  }

  const catalog = new Map(FITNESS_EXERCISES.map((exercise) => [String(exercise.id), exercise]));
  saved.forEach((exercise) => {
    if (!exercise || !exercise.name) return;
    const id = String(exercise.id || exercise.name);
    catalog.set(id, { ...catalog.get(id), ...exercise });
  });
  return [...catalog.values()];
}

function saveExerciseCatalog(list) {
  saveJson(STORAGE_KEY_EXERCISES, list);
  window.onEmpFitnessExercisesChanged?.(list);
}

function getMuscleLabel(code, lang) {
  const found = MUSCLE_GROUPS.find((m) => m.code === code);
  if (!found) return code || "";
  return lang === "en" ? found.en : found.nl;
}

function renderSharedListIconSvg() {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M20 8v6M23 11h-6"/></svg>';
}

function renderExercisesPanel() {
  const panel = document.getElementById("empFitPanelExercises");
  if (!panel) return;

  try {
    const lang = getLang();
    const isAdmin = isFitnessAdmin();
    const catalog = getExerciseCatalog();
    const q = exerciseSearch.trim().toLowerCase();

    const filtered = catalog
      .filter((ex) => {
        const mg = ex.muscleGroups || {};
        const matchesMuscle =
          exerciseMuscleFilter === "all" ||
          mg.primary === exerciseMuscleFilter ||
          (Array.isArray(mg.secondary) && mg.secondary.includes(exerciseMuscleFilter));

        const matchesBase = !exerciseBaseOnly || Boolean(ex.isBase);

        const hay = [
          ex.name,
          ex.nameNl,
          ex.nameEn,
          ex.equipment,
          ex.category,
          mg.primary,
          ...(mg.secondary || [])
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();

        const matchesQuery = !q || hay.includes(q);
        return matchesMuscle && matchesBase && matchesQuery;
      })
      .sort(
        (a, b) =>
          Number(Boolean(b.isBase)) - Number(Boolean(a.isBase)) ||
          String(a.name || "").localeCompare(String(b.name || ""), lang, { sensitivity: "base" })
      );

    panel.innerHTML = `
      <div class="emp-fit-panel-sticky">
      <div class="emp-fit-row-head">
        <h2 class="emp-fit-section-title">${lang === "en" ? "Exercises" : "Oefeningen"}</h2>
        <div class="emp-fit-actions-inline emp-fit-history-actions">
          <span class="emp-fit-tpl-meta">
            ${isAdmin ? "🛡️ Admin" : "👤"} · ${filtered.length} ${lang === "en" ? "exercises" : "oefeningen"}
          </span>
          <button type="button" class="emp-fit-icon-button emp-fit-btn--primary" data-ex-open-add="1"
            title="${lang === "en" ? "Add exercise" : "Oefening toevoegen"}"
            aria-label="${lang === "en" ? "Add exercise" : "Oefening toevoegen"}">+</button>
        </div>
      </div>

      <div class="emp-fit-card" style="margin-bottom:12px;">
        <div class="emp-fit-exercise-filter-grid">
          <input type="search" class="emp-fit-input" id="empFitExSearch"
            placeholder="${lang === "en" ? "Search exercise, muscle, equipment..." : "Zoek oefening, spiergroep, materiaal..."}"
            value="${escapeAttr(exerciseSearch)}" />
          <select class="emp-fit-input" id="empFitExMuscle">
            <option value="all">${lang === "en" ? "All muscle groups" : "Alle spiergroepen"}</option>
            ${MUSCLE_GROUPS.map(
              (m) => `
                <option value="${m.code}" ${exerciseMuscleFilter === m.code ? "selected" : ""}>
                  ${escapeHtml(lang === "en" ? m.en : m.nl)}
                </option>
              `
            ).join("")}
          </select>
          <button type="button" class="emp-fit-icon-button ${exerciseBaseOnly ? "is-active" : ""}" data-ex-toggle-base-filter="1"
            title="Shared list" aria-label="Shared list" aria-pressed="${exerciseBaseOnly}">
            ${renderSharedListIconSvg()}
          </button>
        </div>
      </div>

      </div>

      <div class="emp-fit-tpl-grid">
        ${
          filtered.length
            ? filtered
                .map((ex) => {
                  const mg = ex.muscleGroups || {};
                  const primaryLabel = mg.primary ? getMuscleLabel(mg.primary, lang) : "";
                  const secondaryLabels = Array.isArray(mg.secondary)
                    ? mg.secondary.map((s) => getMuscleLabel(s, lang)).filter(Boolean)
                    : [];

                  return `
                    <div class="emp-fit-tpl-card">
                      <div class="emp-fit-tpl-top">
                        <div>
                          <strong>${escapeHtml(ex.name)}</strong>
                          <div class="emp-fit-tpl-meta">
                            ${primaryLabel ? `${lang === "en" ? "Primary" : "Primair"}: ${escapeHtml(primaryLabel)}` : ""}
                            ${secondaryLabels.length ? ` · ${lang === "en" ? "Secondary" : "Secundair"}: ${escapeHtml(secondaryLabels.join(", "))}` : ""}
                            ${ex.equipment ? ` · ${escapeHtml(ex.equipment)}` : ""}
                          </div>
                        </div>
                        <div class="emp-fit-actions-inline">
                          ${
                            isAdmin
                              ? `<button type="button" class="emp-fit-icon-button ${ex.isBase ? "is-shared" : "is-unshared"}" data-ex-toggle-base="${escapeAttr(ex.id)}"
                                  title="${ex.isBase ? (lang === "en" ? "Remove from shared list" : "Verwijderen uit gedeelde lijst") : (lang === "en" ? "Add to shared list" : "Toevoegen aan gedeelde lijst")}"
                                  aria-label="${ex.isBase ? (lang === "en" ? "Remove from shared list" : "Verwijderen uit gedeelde lijst") : (lang === "en" ? "Add to shared list" : "Toevoegen aan gedeelde lijst")}"
                                  aria-pressed="${Boolean(ex.isBase)}">
                                  ${renderSharedListIconSvg()}
                                </button>`
                              : ex.isBase
                                ? `<span class="emp-fit-shared-list-badge" title="Shared list" aria-label="Shared list">${renderSharedListIconSvg()}</span>`
                                : ""
                          }
                          ${
                            ex.isCustom
                              ? `<button type="button" class="emp-fit-icon-danger" data-ex-delete="${escapeAttr(ex.id)}" title="${lang === "en" ? "Delete" : "Verwijderen"}">✕</button>`
                              : ""
                          }
                        </div>
                      </div>
                    </div>
                  `;
                })
                .join("")
            : `<div class="emp-fit-card emp-fit-tpl-meta">
                ${lang === "en" ? "No exercises match your filter." : "Geen oefeningen gevonden voor dit filter."}
              </div>`
        }
      </div>
      ${renderExerciseCatalogModal(lang)}
    `;

    bindExerciseCatalogEvents(panel);
  } catch (err) {
    console.error("[fitness] renderExercisesPanel failed:", err);
    panel.innerHTML = `<div class="emp-fit-card" style="color:#dc2626;font-size:13px;">Kon oefeningen niet laden: ${escapeHtml(err?.message || String(err))}</div>`;
  }
}

function renderExerciseCatalogModal(lang) {
  if (!modalState || modalState.type !== "exercise-catalog-editor") return "";
  return `
    <div class="emp-fit-modal-backdrop" data-close-exercise-editor="1">
      <div class="emp-fit-modal">
        <div class="emp-fit-row-head">
          <strong>${lang === "en" ? "Add exercise" : "Oefening toevoegen"}</strong>
          <button type="button" class="emp-fit-btn" data-close-exercise-editor="1"
            aria-label="${lang === "en" ? "Close" : "Sluiten"}">✕</button>
        </div>
        <label class="emp-fit-modal-field">
          ${lang === "en" ? "Name" : "Naam"}
          <input type="text" class="emp-fit-input" id="empFitNewExName"
            placeholder="${lang === "en" ? "Exercise name" : "Naam van de oefening"}" />
        </label>
        <label class="emp-fit-modal-field">
          ${lang === "en" ? "Muscle group" : "Spiergroep"}
          <select class="emp-fit-input" id="empFitNewExMuscle">
            ${MUSCLE_GROUPS.map(
              (m) => `<option value="${m.code}">${escapeHtml(lang === "en" ? m.en : m.nl)}</option>`
            ).join("")}
          </select>
        </label>
        <label class="emp-fit-modal-field">
          ${lang === "en" ? "Equipment" : "Materiaal"}
          <input type="text" class="emp-fit-input" id="empFitNewExEquip"
            placeholder="${lang === "en" ? "Barbell / cable" : "Halter / kabel"}" />
        </label>
        <div class="emp-fit-tpl-actions">
          <button type="button" class="emp-fit-btn" data-close-exercise-editor="1">
            ${lang === "en" ? "Cancel" : "Annuleren"}
          </button>
          <button type="button" class="emp-fit-btn emp-fit-btn--primary" data-ex-add="1">
            ${lang === "en" ? "Add" : "Toevoegen"}
          </button>
        </div>
      </div>
    </div>
  `;
}

function bindExerciseCatalogEvents(panel) {
  panel.querySelector("#empFitExSearch")?.addEventListener("input", (e) => {
    exerciseSearch = e.target.value;
  });
  panel.querySelector("#empFitExSearch")?.addEventListener("change", () => {
    renderExercisesPanel();
  });

  panel.querySelector("#empFitExMuscle")?.addEventListener("change", (e) => {
    exerciseMuscleFilter = e.target.value;
    renderExercisesPanel();
  });

  panel.querySelector("[data-ex-toggle-base-filter]")?.addEventListener("click", () => {
    exerciseBaseOnly = !exerciseBaseOnly;
    renderExercisesPanel();
  });

  panel.querySelector("[data-ex-open-add]")?.addEventListener("click", () => {
    modalState = { type: "exercise-catalog-editor" };
    renderExercisesPanel();
    panel.querySelector("#empFitNewExName")?.focus();
  });

  panel.querySelector("[data-ex-add]")?.addEventListener("click", () => {
    const nameInput = panel.querySelector("#empFitNewExName");
    const name = nameInput?.value.trim();
    if (!name) {
      nameInput?.focus();
      return;
    }

    const primary = panel.querySelector("#empFitNewExMuscle")?.value || "core";
    const equipment = panel.querySelector("#empFitNewExEquip")?.value.trim() || "custom";
    const catalog = getExerciseCatalog();

    const newExercise = {
      id: `ex-custom-${Date.now()}`,
      name,
      nameNl: name,
      nameEn: name,
      category: "Core / Functional",
      type: "Compound",
      equipment,
      muscleGroups: { primary, secondary: [] },
      isBase: isFitnessAdmin(),
      isCustom: true
    };

    saveExerciseCatalog([newExercise, ...catalog]);
    modalState = null;
    renderExercisesPanel();
  });

  panel.querySelectorAll("[data-close-exercise-editor]").forEach((button) => {
    button.addEventListener("click", (event) => {
      if (event.target !== button || button.dataset.closeExerciseEditor !== "1") return;
      if (button.classList.contains("emp-fit-modal-backdrop") && event.target !== button) return;
      modalState = null;
      renderExercisesPanel();
    });
  });

  panel.querySelectorAll("[data-ex-toggle-base]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!isFitnessAdmin()) return;
      const targetId = btn.dataset.exToggleBase;
      const next = getExerciseCatalog().map((ex) =>
        ex.id === targetId ? { ...ex, isBase: !ex.isBase } : ex
      );
      saveExerciseCatalog(next);
      renderExercisesPanel();
    });
  });

  panel.querySelectorAll("[data-ex-delete]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.dataset.exDelete;
      const next = getExerciseCatalog().filter((ex) => ex.id !== targetId || !ex.isCustom);
      saveExerciseCatalog(next);
      renderExercisesPanel();
    });
  });
}

function getTemplates() {
  const saved = loadJson(STORAGE_KEY_TEMPLATES, null);
  if (Array.isArray(saved) && saved.length > 0) return saved;
  saveJson(STORAGE_KEY_TEMPLATES, DEFAULT_TEMPLATES);
  return [...DEFAULT_TEMPLATES];
}

function saveTemplates(list) {
  saveJson(STORAGE_KEY_TEMPLATES, list);
  window.onEmpFitnessTemplatesChanged?.(list);
}

function publishRoutine(template) {
  if (!template?.id) return;
  window.publishFriendFeed?.({
    sourceId: template.id,
    type: "routine",
    visibility: template.visibility,
    title: template.title,
    summary: getSportLabel(template.sportType, getLang()) || template.sportType || "",
    sportType: template.sportType,
    routineData: {
      title: template.title,
      sportType: template.sportType,
      exercises: Array.isArray(template.exercises) ? template.exercises : [],
      segments: Array.isArray(template.segments) ? template.segments : []
    }
  });
}

window.getFitnessPulseSummary = (date = getSelectedFitnessDate()) => {
  const workouts = loadJson(STORAGE_KEY_WORKOUTS, []);
  const allWorkouts = Array.isArray(workouts) ? workouts : [];
  const workoutDate = (workout) => String(workout?.date || workout?.completedAt || workout?.createdAt || "").slice(0, 10);
  const workout = [...allWorkouts].sort((a, b) => {
    const dateOrder = workoutDate(b).localeCompare(workoutDate(a));
    return dateOrder || String(b?.createdAt || "").localeCompare(String(a?.createdAt || ""));
  })[0];
  const dayWorkouts = getWorkoutsForDate(date);
  if (!workout) {
    return {
      value: "–",
      detail: getLang() === "en" ? "No workout yet · Tap to log" : "Nog geen workout · Tik om te loggen",
      icon: "🏋️",
      workoutCount: dayWorkouts.length
    };
  }
  const durationMin = Number(workout.durationMin || workout.details?.durationMin) || 0;
  const title = workout.title || workout.sportName || getSportLabel(workout.sportType, getLang()) || (getLang() === "en" ? "Workout" : "Training");
  return {
    value: durationMin ? `${durationMin} min` : title,
    detail: getLang() === "en" ? "Latest workout" : "Laatste workout",
    icon: getWorkoutSportIcon(workout),
    workoutCount: dayWorkouts.length,
    title
  };
};

window.duplicateSharedFitnessRoutine = async (routine) => {
  const title = String(routine?.title || "").trim();
  if (!title) throw new Error(getLang() === "en" ? "Routine has no name." : "Schema heeft geen naam.");
  const duplicate = {
    ...routine,
    id: `tpl-shared-${globalThis.crypto?.randomUUID?.() || Date.now()}`,
    title,
    isPinned: false,
    visibility: "private",
    source: "friend"
  };
  saveTemplates([duplicate, ...getTemplates()]);
  if (fitnessInitialized && activeSubtab === "templates") renderTemplatesPanel();
};

function getLang() {
  return (document.documentElement.lang || "nl").toLowerCase().startsWith("en") ? "en" : "nl";
}

function getSelectedDate() {
  const label = document.getElementById("empDatePicker")?.value;
  if (label) return label;
  return new Date().toISOString().slice(0, 10);
}

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

function getPinnedSports() {
  const saved = loadJson(STORAGE_KEY_PINNED, null);
  if (Array.isArray(saved) && saved.length >= 3 && saved.length <= 5) return saved;
  return [...DEFAULT_PINNED_SPORTS];
}

function createEmptyWorkout(sportType = "weight_training", template = null) {
  const lang = getLang();
  const now = new Date();
  const startTime = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

  if (template) {
    return {
      templateId: template.id,
      title: template.title,
      sportType: template.sportType,
      date: getSelectedDate(),
      startTime,
      startedAt: now.getTime(),
      visibility: template.visibility || window.getDefaultVisibility?.() || "private",
      notes: "",
      rpe: 3,
      exercises: Array.isArray(template.exercises)
        ? structuredClone(template.exercises)
        : [],
      segments: Array.isArray(template.segments)
        ? structuredClone(template.segments)
        : [],
      details: {
        poolLengthM: 25,
        laps: 40,
        padelResult: "",
        distanceKm: 0,
        elevationGainM: 0
      }
    };
  }

  const pinnedExercises =
    sportType === "weight_training" || sportType === "crossfit_hyrox"
      ? (typeof getPinnedExercises === "function" ? getPinnedExercises() : []).map((name, idx) => ({
          id: `ex-${Date.now()}-${idx}`,
          name,
          supersetGroup: null,
          sets: [{ weightKg: "", reps: "", setType: "working", completed: false }]
        }))
      : [];

  return {
    templateId: null,
    title: getSportLabel(sportType, lang),
    sportType,
    date: getSelectedDate(),
    startTime,
    startedAt: now.getTime(),
    visibility: window.getDefaultVisibility?.() || "private",
    notes: "",
    rpe: 3,
    exercises: pinnedExercises,
    segments:
      sportType === "run"
        ? [
            { type: "warmup", durationMin: 5, speedKmh: 5.5, inclinePct: 6 },
            { type: "run", durationMin: 10, speedKmh: 8, inclinePct: 1 }
          ]
        : [],
    details: {
      poolLengthM: 25,
      laps: 40,
      padelResult: "",
      distanceKm: 0,
      elevationGainM: 0
    }
  };
}

let activeWorkout = createEmptyWorkout("weight_training");

function getWorkoutSegments(workout) {
  if (!workout || typeof workout !== "object") return [];
  const details = workout.details && typeof workout.details === "object" ? workout.details : {};
  if (Array.isArray(workout.segments) && workout.segments.length) return workout.segments;
  if (Array.isArray(details.segments) && details.segments.length) return details.segments;
  return [];
}

function renderWorkoutDetailBodyHtml(w, lang) {
  const details = w.details && typeof w.details === "object" ? w.details : {};
  const exercises = getWorkoutExercises(w);
  const segments = getWorkoutSegments(w);
  const parts = [];

  if (exercises.length) {
    const exHtml = exercises
      .map((ex) => {
        const name = escapeHtml(ex?.name || ex?.exerciseName || ex?.title || "Oefening");
        const sets = Array.isArray(ex?.sets) ? ex.sets : [];
        const setsText = sets
          .filter((s) => Number(s?.reps) > 0 || Number(s?.weightKg ?? s?.weight) > 0)
          .map((s) => {
            const wt = Number(s?.weightKg ?? s?.weight) || 0;
            const rp = Number(s?.reps) || 0;
            return wt > 0 ? `${wt} kg × ${rp}` : `${rp} reps`;
          })
          .join(" · ");

        return `
          <div style="padding:6px 0;border-bottom:1px solid #f1f5f9;">
            <strong style="font-size:13px;">${name}</strong>
            <div class="emp-fit-tpl-meta">${setsText || (lang === "en" ? "No sets logged" : "Geen sets ingevuld")}</div>
          </div>
        `;
      })
      .join("");
    parts.push(`<div style="margin-top:8px;">${exHtml}</div>`);
  }

  if (segments.length) {
    const segHtml = segments
      .map((seg) => {
        const type = escapeHtml(seg?.type || "run");
        const dur = Number(seg?.durationMin) || 0;
        const spd = Number(seg?.speedKmh) || 0;
        const inc = Number(seg?.inclinePct) || 0;
        return `<div class="emp-fit-tpl-meta" style="padding:3px 0;">• ${type}: ${dur} min · ${spd} km/u · ${inc}%</div>`;
      })
      .join("");
    parts.push(`<div style="margin-top:8px;">${segHtml}</div>`);
  }

  const extraMeta = [];
  if (details.totalVolumeKg) extraMeta.push(`${lang === "en" ? "Volume" : "Volume"}: ${Math.round(details.totalVolumeKg)} kg`);
  if (details.distanceKm) extraMeta.push(`${lang === "en" ? "Distance" : "Afstand"}: ${Number(details.distanceKm).toFixed(2)} km`);
  if (details.laps) extraMeta.push(`${lang === "en" ? "Laps" : "Baantjes"}: ${details.laps}`);
  if (details.padelResult) extraMeta.push(`${lang === "en" ? "Score" : "Uitslag"}: ${escapeHtml(details.padelResult)}`);

  if (extraMeta.length) {
    parts.push(`<div class="emp-fit-tpl-meta" style="margin-top:8px;">${extraMeta.join(" · ")}</div>`);
  }

  if (w.notes) {
    parts.push(
      `<div style="margin-top:8px;font-size:12.5px;color:#475569;font-style:italic;">“${escapeHtml(w.notes)}”</div>`
    );
  }

  return parts.join("") || `<div class="emp-fit-tpl-meta" style="margin-top:8px;">${lang === "en" ? "No extra details." : "Geen extra details."}</div>`;
}

function renderHistoryPanel() {
  const panel = document.getElementById("empFitPanelHistory");
  if (!panel) return;

  const lang = getLang();
  const raw = loadJson(STORAGE_KEY_WORKOUTS, []);
  const allWorkouts = (Array.isArray(raw) ? raw : []).sort((a, b) => {
    const dCmp = String(b?.date || "").localeCompare(String(a?.date || ""));
    if (dCmp !== 0) return dCmp;
    return String(b?.createdAt || "").localeCompare(String(a?.createdAt || ""));
  });

  // Unieke sporten voor filterdropdown
  const sportCodes = [...new Set(allWorkouts.map((w) => getWorkoutSportId(w)).filter(Boolean))];

  const q = historyState.search.trim().toLowerCase();
  const filtered = allWorkouts.filter((w) => {
    if (historyState.sportFilter !== "all" && getWorkoutSportId(w) !== historyState.sportFilter) {
      return false;
    }
    if (!q) return true;
    const inTitle = String(w?.title || "").toLowerCase().includes(q);
    const inNotes = String(w?.notes || "").toLowerCase().includes(q);
    const inEx = getWorkoutExercises(w).some((ex) =>
      String(ex?.name || ex?.exerciseName || "").toLowerCase().includes(q)
    );
    return inTitle || inNotes || inEx;
  });

  // Groeperen per datum (YYYY-MM-DD)
  const grouped = new Map();
  for (const w of filtered) {
    const d = String(w?.date || w?.completedAt || w?.createdAt || "").slice(0, 10) || "Onbekend";
    if (!grouped.has(d)) grouped.set(d, []);
    grouped.get(d).push(w);
  }

  const totalMin = filtered.reduce((s, w) => s + (Number(w?.durationMin) || 0), 0);
  const totalKcal = filtered.reduce((s, w) => s + (Number(w?.caloriesBurned) || 0), 0);

  panel.innerHTML = `
    <div class="emp-fit-panel-sticky">
    <div class="emp-fit-row-head">
      <h2 class="emp-fit-section-title">${lang === "en" ? "History" : "Historiek"}</h2>
      <span class="emp-fit-tpl-meta">
        ${filtered.length} ${lang === "en" ? "workouts" : "trainingen"} · ${totalMin} min · ${totalKcal} kcal
      </span>
    </div>

    <div class="emp-fit-card" style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
      <input
        type="search"
        id="empFitHistorySearch"
        class="emp-fit-input"
        style="flex:1;min-width:160px;"
        placeholder="${lang === "en" ? "Search title or exercise..." : "Zoek op titel of oefening..."}"
        value="${escapeAttr(historyState.search)}"
      />
      <select id="empFitHistorySport" class="emp-fit-input" style="width:auto;min-width:140px;">
        <option value="all" ${historyState.sportFilter === "all" ? "selected" : ""}>
          ${lang === "en" ? "All sports" : "Alle sporten"}
        </option>
        ${sportCodes
          .map((code) => {
            const label =
              typeof getSportLabel === "function" ? getSportLabel(code, lang) : code;
            return `<option value="${escapeAttr(code)}" ${historyState.sportFilter === code ? "selected" : ""}>${escapeHtml(label)}</option>`;
          })
          .join("")}
      </select>
    </div>
    </div>

    ${
      !filtered.length
        ? `<div class="emp-fit-card emp-fit-tpl-meta">
            ${lang === "en" ? "No workouts found." : "Geen trainingen gevonden."}
          </div>`
        : [...grouped.entries()]
            .map(([dateStr, items]) => `
              <div style="margin-bottom:14px;">
                <div class="emp-fit-row-head" style="margin-bottom:6px;">
                  <strong style="font-size:13px;color:#334155;">${escapeHtml(dateStr)}</strong>
                  <span class="emp-fit-tpl-meta">${items.length}</span>
                </div>
                <div class="emp-fit-tpl-grid">
                  ${items
                    .map((w) => {
                      const isExpanded = historyState.expandedIds.has(w.id);
                      const sportCode = getWorkoutSportId(w);
                      const sportIcon =
                        typeof getWorkoutSportIcon === "function"
                          ? getWorkoutSportIcon(w)
                          : (typeof getSportByCode === "function" ? (getSportByCode(sportCode)?.icon || "🏋️") : "🏋️");
                      const exCount = getWorkoutExercises(w).length;
                      const meta = [
                        w.startTime ? escapeHtml(w.startTime) : "",
                        w.durationMin ? `${Number(w.durationMin)} min` : "",
                        w.caloriesBurned ? `${Number(w.caloriesBurned)} kcal` : "",
                        exCount ? `${exCount} ${lang === "en" ? "ex." : "oef."}` : "",
                        w.rpe ? `RPE ${w.rpe}` : ""
                      ].filter(Boolean);

                      return `
                        <div class="emp-fit-tpl-card">
                          <div class="emp-fit-tpl-top">
                            <button type="button"
                              data-hist-toggle="${escapeAttr(w.id)}"
                              style="all:unset;cursor:pointer;flex:1;min-width:0;">
                              <div style="display:flex;align-items:center;gap:8px;">
                                <span class="emp-fit-sport-icon" aria-hidden="true">${sportIcon}</span>
                                <strong>${escapeHtml(w.title || sportCode || "Workout")}</strong>
                                ${w.hasPr ? `<span class="emp-fit-pr-badge">🏆 PR</span>` : ""}
                              </div>
                              <div class="emp-fit-tpl-meta">${meta.join(" · ")}</div>
                            </button>
                            <div class="emp-fit-actions-inline">
                              <button type="button"
                                class="emp-fit-btn"
                                data-hist-toggle="${escapeAttr(w.id)}"
                                title="${lang === "en" ? "Details" : "Details"}">
                                ${isExpanded ? "▾" : "▸"}
                              </button>
                              <button type="button"
                                class="emp-fit-btn"
                                data-hist-edit="${escapeAttr(w.id)}"
                                title="${lang === "en" ? "Edit workout" : "Training bewerken"}"
                                aria-label="${lang === "en" ? "Edit workout" : "Training bewerken"}">
                                ✎
                              </button>
                              <button type="button"
                                class="emp-fit-icon-danger"
                                data-hist-delete="${escapeAttr(w.id)}"
                                title="${lang === "en" ? "Delete" : "Verwijderen"}"
                                aria-label="${lang === "en" ? "Delete" : "Verwijderen"}">
                                ✕
                              </button>
                            </div>
                          </div>
                          ${isExpanded ? renderWorkoutDetailBodyHtml(w, lang) : ""}
                        </div>
                      `;
                    })
                    .join("")}
                </div>
              </div>
            `)
            .join("")
    }
  `;

  bindHistoryEvents(panel);
}
window.renderHistoryPanel = renderHistoryPanel;

function bindHistoryEvents(panel) {
  panel.querySelector("#empFitHistorySearch")?.addEventListener("input", (e) => {
    historyState.search = e.target.value;
  });
  panel.querySelector("#empFitHistorySearch")?.addEventListener("change", () => {
    renderHistoryPanel();
  });

  panel.querySelector("#empFitHistorySport")?.addEventListener("change", (e) => {
    historyState.sportFilter = e.target.value;
    renderHistoryPanel();
  });

  panel.querySelectorAll("[data-hist-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.histToggle;
      if (historyState.expandedIds.has(id)) {
        historyState.expandedIds.delete(id);
      } else {
        historyState.expandedIds.add(id);
      }
      renderHistoryPanel();
    });
  });

  panel.querySelectorAll("[data-hist-edit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.histEdit;
      startEditingWorkout(id);
      switchFitnessSubtab("log");
    });
  });

  panel.querySelectorAll("[data-hist-delete]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.histDelete;
      deleteLoggedWorkout(id);
      renderHistoryPanel();
    });
  });
}

function normalizeExerciseKey(name = "") {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_");
}

function getPrMap() {
  return loadJson(STORAGE_KEY_PRS, {});
}

function computeStrengthTotals(workout) {
  let totalVolumeKg = 0;
  let completedSets = 0;
  const prMap = getPrMap();
  const prSetKeys = new Set();

  (workout.exercises || []).forEach((ex) => {
    const key = normalizeExerciseKey(ex.name);
    const currentBest = prMap[key]?.weightKg || 0;
    (ex.sets || []).forEach((s) => {
      const w = Number(s.weightKg) || 0;
      const r = Number(s.reps) || 0;
      const isWarmup = s.setType === "warmup";
      if (s.completed && !isWarmup && w > 0 && r > 0) {
        totalVolumeKg += w * r;
        completedSets += 1;
      }
      if (w > 0 && r >= 1 && !isWarmup && w > currentBest) {
        prSetKeys.add(`${ex.id}:${s._idx ?? ""}`);
      }
    });
  });

  return { totalVolumeKg, completedSets, prMap };
}

function computeRunTotals(segments = []) {
  let durationMin = 0;
  let distanceKm = 0;
  segments.forEach((seg) => {
    const d = Number(seg.durationMin) || 0;
    const v = Number(seg.speedKmh) || 0;
    durationMin += d;
    distanceKm += (d / 60) * v;
  });
  const avgPaceMinPerKm = distanceKm > 0 ? durationMin / distanceKm : 0;
  return {
    durationMin: Number(durationMin.toFixed(1)),
    distanceKm: Number(distanceKm.toFixed(2)),
    avgPaceMinPerKm: Number(avgPaceMinPerKm.toFixed(2))
  };
}

function estimateCalories(workout) {
  if (workout.sportType === "run") {
    const { durationMin, distanceKm } = computeRunTotals(workout.segments);
    return Math.round(durationMin * 8 + distanceKm * 35);
  }
  const { completedSets } = computeStrengthTotals(workout);
  const baseMin = workout.details?.durationMin || Math.max(20, completedSets * 4 + 15);
  return Math.round(baseMin * 6.5);
}

function renderLogPanel() {
  const panel = document.getElementById("empFitPanelLog");
  if (!panel) return;

  const lang = getLang();
  const pinnedCodes = getPinnedSports();
  const pinnedSports = pinnedCodes.map(getSportByCode);
  const sportMeta = getSportByCode(activeWorkout.sportType);
  const prMap = getPrMap();
  const runStats = computeRunTotals(activeWorkout.segments);
  const strengthStats = computeStrengthTotals(activeWorkout);
  const estDuration =
    activeWorkout.sportType === "run"
      ? Math.max(1, Math.round(runStats.durationMin))
      : Number(activeWorkout.details?.durationMin) || 60;

  const isStrength =
    activeWorkout.sportType === "weight_training" || activeWorkout.sportType === "crossfit_hyrox";
  const isRun = activeWorkout.sportType === "run";
  const isEditingWorkout = Boolean(
    activeWorkout.editingWorkoutId || activeWorkout.details?.editingWorkoutId
  );

  const targetDate = String(activeWorkout.date || getSelectedFitnessDate()).slice(0, 10);
  const dayWorkouts = getWorkoutsForDate(targetDate);

  panel.innerHTML = `
    <div class="emp-fit-panel-sticky">
    <div class="emp-fit-row-head">
      <h2 class="emp-fit-section-title">
        ${
          isEditingWorkout
            ? (lang === "en" ? "Edit workout" : "Training bewerken")
            : (lang === "en" ? "New workout" : "Nieuwe workout")
        }
      </h2>
      <div class="emp-fit-actions-inline">
        <button type="button" class="emp-fit-icon-button emp-fit-btn--primary" data-fit-action="new-workout"
          title="${lang === "en" ? "New workout" : "Nieuwe training"}"
          aria-label="${lang === "en" ? "New workout" : "Nieuwe training"}">
          +
        </button>
        <button type="button" class="emp-fit-icon-button" data-fit-action="open-templates"
          title="${lang === "en" ? "Choose a template" : "Kies uit schema"}"
          aria-label="${lang === "en" ? "Choose a template" : "Kies uit schema"}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>
        </button>
      </div>
    </div>

    <div class="emp-fit-sports-label">${lang === "en" ? "Choose sport" : "Sport kiezen"}</div>
    <div class="emp-fit-sports-strip" role="list">
      ${pinnedSports
        .map((sp) => {
          const isActive = sp.code === activeWorkout.sportType;
          return `
            <button type="button"
              class="emp-fit-sport-pill ${isActive ? "is-active" : ""}"
              data-fit-sport="${sp.code}"
              title="${getSportLabel(sp.code, lang)}"
              aria-label="${getSportLabel(sp.code, lang)}">
              ${sp.icon}
            </button>
          `;
        })
        .join("")}
      <button type="button" class="emp-fit-sport-pill" data-fit-action="open-all-sports" title="${lang === "en" ? "All 15 sports" : "Alle 15 sporten"}">
        + ›
      </button>
    </div>
    </div>

    <div class="emp-fit-card">
      <input type="text" class="emp-fit-title-input" id="empFitWorkoutTitle"
        value="${escapeAttr(activeWorkout.title)}"
        aria-label="${lang === "en" ? "Workout title" : "Workout naam"}" />

      <div class="emp-fit-meta-row">
        <span>${activeWorkout.date} · ${activeWorkout.startTime}</span>
        <button type="button" class="emp-fit-icon-button" data-fit-action="toggle-visibility"
          title="${activeWorkout.visibility === "friends" ? (lang === "en" ? "Visibility: friends" : "Zichtbaarheid: vrienden") : (lang === "en" ? "Visibility: private" : "Zichtbaarheid: privé")}"
          aria-label="${activeWorkout.visibility === "friends" ? (lang === "en" ? "Visibility: friends" : "Zichtbaarheid: vrienden") : (lang === "en" ? "Visibility: private" : "Zichtbaarheid: privé")}"
          aria-pressed="${activeWorkout.visibility === "friends"}">
          ${activeWorkout.visibility === "friends" ? "👥" : "🔒"}
        </button>
      </div>

      ${isStrength ? renderStrengthEditor(prMap, strengthStats.totalVolumeKg, lang) : ""}
      ${isRun ? renderRunEditor(runStats, lang) : ""}
      ${!isStrength && !isRun ? renderGenericSportEditor(sportMeta, lang) : ""}
    </div>

    <div class="emp-fit-actions-inline" style="width:100%;">
      <button type="button" class="emp-fit-btn emp-fit-btn--primary emp-fit-btn--full" data-fit-action="finish-workout">
        ${
          isEditingWorkout
            ? (lang === "en" ? "Save changes" : "Wijzigingen opslaan")
            : (lang === "en" ? "Finish workout" : "Training afronden")
        } (${estDuration} min)
      </button>
      ${
        isEditingWorkout
          ? `<button type="button" class="emp-fit-btn" data-fit-action="cancel-edit">
              ${lang === "en" ? "Cancel" : "Annuleren"}
            </button>`
          : ""
      }
    </div>

    ${renderLoggedWorkoutsForDayHtml(lang, targetDate, dayWorkouts)}

    ${renderModal(lang)}
  `;

  bindLogEvents(panel);
  bindDayWorkoutsEvents(panel);
}

function renderLoggedWorkoutsForDayHtml(
  lang = getLang(),
  selectedDate = getSelectedFitnessDate(),
  dayWorkouts = getWorkoutsForDate(selectedDate)
) {
  if (!dayWorkouts.length) {
    return `
      <div class="emp-fit-card emp-fit-tpl-meta" style="margin-top:16px;">
        ${lang === "en" ? "No workouts logged for this day yet." : "Nog geen trainingen gelogd op deze dag."}
      </div>
    `;
  }

  return `
    <div style="margin-top:16px;">
      <div class="emp-fit-row-head">
        <h3 class="emp-fit-section-title">
          ${lang === "en" ? "Logged on" : "Gelogd op"} ${escapeHtml(selectedDate)}
        </h3>
        <span class="emp-fit-tpl-meta">${dayWorkouts.length}</span>
      </div>
      <div class="emp-fit-tpl-grid">
        ${dayWorkouts
          .map((w) => {
            const sportCode = getWorkoutSportId(w);
            const sportIcon = getWorkoutSportIcon(w);
            const exCount = getWorkoutExercises(w).length;
            const meta = [
              w.startTime ? escapeHtml(w.startTime) : "",
              w.durationMin ? `${Number(w.durationMin)} min` : "",
              w.caloriesBurned ? `${Number(w.caloriesBurned)} kcal` : "",
              exCount ? `${exCount} ${lang === "en" ? "exercises" : "oef."}` : "",
              w.rpe ? `RPE ${w.rpe}` : ""
            ].filter(Boolean);

            return `
              <div class="emp-fit-tpl-card">
  <div class="emp-fit-tpl-top">
    <div style="min-width:0;">
      <div style="display:flex;align-items:center;gap:8px;">
        <span class="emp-fit-sport-icon" aria-hidden="true">${sportIcon}</span>
        <strong>${escapeHtml(w.title || sportCode || "Workout")}</strong>
        ${w.hasPr ? `<span class="emp-fit-pr-badge">🏆 PR</span>` : ""}
      </div>
      <div class="emp-fit-tpl-meta">${meta.join(" · ")}</div>
    </div>
    <div class="emp-fit-actions-inline">
      <button type="button" class="emp-fit-btn" data-log-wo-edit="${escapeAttr(w.id)}" title="${lang === "en" ? "Edit workout" : "Training bewerken"}" aria-label="${lang === "en" ? "Edit workout" : "Training bewerken"}">✎</button>
      <button type="button" class="emp-fit-icon-danger" data-log-wo-delete="${escapeAttr(w.id)}" title="${lang === "en" ? "Delete" : "Verwijderen"}">✕</button>
    </div>
  </div>
</div>
            `;
          })
          .join("")}
      </div>
    </div>
  `;
}
function startEditingWorkout(workoutId) {
  const workouts = loadJson(STORAGE_KEY_WORKOUTS, []);
  const target = (Array.isArray(workouts) ? workouts : []).find((w) => String(w.id) === String(workoutId));
  if (!target) return;

  const cloned = structuredClone ? structuredClone(target) : JSON.parse(JSON.stringify(target));
  const details = cloned.details && typeof cloned.details === "object" ? { ...cloned.details } : {};

  activeWorkout = {
    ...activeWorkout,
    ...cloned,
    details,
    exercises: Array.isArray(cloned.exercises)
      ? cloned.exercises
      : Array.isArray(details.exercises)
        ? details.exercises
        : [],
    segments: Array.isArray(cloned.segments)
      ? cloned.segments
      : Array.isArray(details.segments)
        ? details.segments
        : [],
    editingWorkoutId: target.id
  };

  renderLogPanel();
  document.getElementById("empFitWorkoutTitle")?.scrollIntoView({ behavior: "smooth", block: "center" });
}

function deleteLoggedWorkout(workoutId) {
  const workouts = loadJson(STORAGE_KEY_WORKOUTS, []);
  const list = Array.isArray(workouts) ? workouts : [];
  const next = list.filter((w) => String(w.id) !== String(workoutId));
  if (next.length === list.length) return;

  saveJson(STORAGE_KEY_WORKOUTS, next);
  window.onEmpFitnessWorkoutsChanged?.(next);
  window.dispatchEvent(new CustomEvent("empulse:pulse-data-updated"));

  if (activeWorkout?.editingWorkoutId === workoutId) {
    delete activeWorkout.editingWorkoutId;
  }

  try {
    syncStrengthPrsFromWorkouts?.(next);
  } catch (err) {
    console.warn("[fitness] PR sync after delete failed:", err);
  }

  renderLogPanel();
  if (activeSubtab === "prs") renderPrsPanel();
  if (activeSubtab === "history") window.renderHistoryPanel?.();
}

function bindDayWorkoutsEvents(panel) {
  if (!panel || panel.dataset.dayWorkoutsBound === "1") return;
  panel.dataset.dayWorkoutsBound = "1";

  panel.addEventListener("click", (e) => {
    const editBtn = e.target.closest("[data-log-wo-edit]");
    if (editBtn) {
      e.preventDefault();
      e.stopPropagation();
      startEditingWorkout(editBtn.dataset.logWoEdit);
      return;
    }

    const delBtn = e.target.closest("[data-log-wo-delete]");
    if (delBtn) {
      e.preventDefault();
      e.stopPropagation();
      deleteLoggedWorkout(delBtn.dataset.logWoDelete);
    }
  });
}

function renderStrengthEditor(prMap, totalVolumeKg, lang) {
  return `
    ${(activeWorkout.exercises || [])
      .map((ex, exIdx) => {
        const key = normalizeExerciseKey(ex.name);
        const bestWeight = prMap[key]?.weightKg || 0;
        const sets = ex.sets || [];
        const pinnedList = typeof getPinnedExercises === "function" ? getPinnedExercises() : [];
        const isPinned = pinnedList.some(
          (name) => String(name).toLowerCase() === String(ex.name || "").toLowerCase()
        );
        return `
          <div class="emp-fit-exercise">
            <div class="emp-fit-exercise-head">
              <strong>${escapeHtml(ex.name || (lang === "en" ? "Exercise" : "Oefening"))}</strong>
              <div class="emp-fit-actions-inline">
<button
  type="button"
  class="emp-fit-btn ${isPinned ? "is-active" : ""}"
  data-pin-exercise="${escapeAttr(ex.name || ex.exerciseName || "")}"
  style="${isPinned ? "opacity:1;" : "opacity:0.45;"}"
  title="${lang === "en" ? "Pin / unpin exercise" : "Oefening vastzetten / losmaken"}"
  aria-label="${lang === "en" ? "Pin / unpin exercise" : "Oefening vastzetten / losmaken"}"
  aria-pressed="${isPinned}">
  📌
</button>
                <button
                  type="button"
                  class="emp-fit-icon-danger"
                  data-remove-exercise="${exIdx}"
                  title="${lang === "en" ? "Remove exercise" : "Oefening verwijderen"}"
                  aria-label="${lang === "en" ? "Remove exercise" : "Oefening verwijderen"}">
                  ✕
                </button>
              </div>
            </div>
            <div class="emp-fit-col-head" style="grid-template-columns:62px 1fr 16px 1fr auto auto auto;">
              <span>${lang === "en" ? "Set" : "Set"}</span>
              <span>${lang === "en" ? "Reps" : "Reps"}</span>
              <span></span>
              <span>${lang === "en" ? "Weight (kg)" : "Gewicht (kg)"}</span>
              <span class="emp-fit-col-head--center">${lang === "en" ? "Done" : "Klaar"}</span>
              <span></span>
              <span></span>
            </div>
            ${sets
              .map((s, sIdx) => {
                const w = Number(s.weightKg) || 0;
                const r = Number(s.reps) || 0;
                const isNewPr = s.setType !== "warmup" && w > 0 && r >= 1 && w > bestWeight;
                return `
                  <div class="emp-fit-set-row" style="grid-template-columns:62px 1fr auto 1fr auto auto auto;">
                    <span>Set ${sIdx + 1}:</span>
                    <input type="number" step="1" class="emp-fit-input" placeholder="reps"
                      value="${escapeAttr(s.reps)}" data-set-field="reps" data-ex="${exIdx}" data-set="${sIdx}" />
                    <span>×</span>
                    <input type="number" step="0.5" class="emp-fit-input" placeholder="kg"
                      value="${escapeAttr(s.weightKg)}" data-set-field="weightKg" data-ex="${exIdx}" data-set="${sIdx}" />
                    <button type="button" class="emp-fit-btn" data-toggle-set="${exIdx}:${sIdx}" title="Voltooid">
                      ${s.completed ? "✓" : "○"}
                    </button>
                    ${isNewPr ? `<span class="emp-fit-pr-badge">🏆 PR</span>` : `<span></span>`}
                    ${
                      sets.length > 1
                        ? `<button type="button" class="emp-fit-btn" data-remove-set="${exIdx}:${sIdx}" title="${lang === "en" ? "Remove set" : "Verwijder set"}">−</button>`
                        : `<span></span>`
                    }
                  </div>
                `;
              })
              .join("")}
            <div class="emp-fit-actions-inline" style="margin-top:4px;">
              <button type="button" class="emp-fit-btn" data-add-set="${exIdx}">+ Set toevoegen</button>
            </div>
          </div>
        `;
      })
      .join("")}

    <div class="emp-fit-actions-inline" style="margin-top:12px;">
      <button type="button" class="emp-fit-btn" data-fit-action="open-exercise-picker">+ Oefening toevoegen</button>
      <span style="margin-left:auto;font-size:12px;color:#475569;">Volume: <strong>${totalVolumeKg} kg</strong></span>
    </div>
  `;
}

function renderRunEditor(runStats, lang) {
  return `
    <div style="font-size:12.5px;color:#475569;margin-bottom:8px;">
      Totaal: <strong>${runStats.distanceKm} km</strong> · <strong>${runStats.durationMin} min</strong>
      ${runStats.avgPaceMinPerKm ? `· ${runStats.avgPaceMinPerKm} min/km` : ""}
    </div>
    <div class="emp-fit-col-head" style="grid-template-columns:92px 1fr 1fr 1fr;">
      <span>${lang === "en" ? "Phase" : "Fase"}</span>
      <span>${lang === "en" ? "Duration (min)" : "Duur (min)"}</span>
      <span>${lang === "en" ? "Speed (km/u)" : "Snelheid (km/u)"}</span>
      <span>${lang === "en" ? "Incline (%)" : "Helling (%)"}</span>
    </div>
    ${(activeWorkout.segments || [])
      .map((seg, idx) => `
        <div class="emp-fit-set-row" style="grid-template-columns:92px 1fr 1fr 1fr;">
          <select class="emp-fit-input" data-seg-field="type" data-seg="${idx}">
            <option value="warmup" ${seg.type === "warmup" ? "selected" : ""}>Warmup</option>
            <option value="run" ${seg.type === "run" ? "selected" : ""}>Run</option>
            <option value="walk" ${seg.type === "walk" ? "selected" : ""}>Walk</option>
            <option value="cooldown" ${seg.type === "cooldown" ? "selected" : ""}>Cooldown</option>
          </select>
          <input type="number" class="emp-fit-input" placeholder="min" value="${escapeAttr(seg.durationMin)}" data-seg-field="durationMin" data-seg="${idx}" />
          <input type="number" step="0.1" class="emp-fit-input" placeholder="km/u" value="${escapeAttr(seg.speedKmh)}" data-seg-field="speedKmh" data-seg="${idx}" />
          <input type="number" step="0.5" class="emp-fit-input" placeholder="%" value="${escapeAttr(seg.inclinePct)}" data-seg-field="inclinePct" data-seg="${idx}" />
        </div>
      `)
      .join("")}
    <button type="button" class="emp-fit-btn" data-fit-action="add-segment">+ Segment</button>
  `;
}

function renderGenericSportEditor(sportMeta, lang) {
  const d = activeWorkout.details || {};
  return `
    <div class="emp-fit-col-head" style="grid-template-columns:1fr 1fr;border-bottom:0;margin-bottom:2px;">
      <span>${lang === "en" ? "Session metrics" : "Sessiegegevens"}</span>
      <span>${sportMeta.code === "swim" ? (lang === "en" ? "Pool" : "Zwembad") : ""}</span>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
      <label style="font-size:12px;">
        ${lang === "en" ? "Duration (min)" : "Duur (min)"}
        <input type="number" class="emp-fit-input" id="empFitGenericDuration" value="${escapeAttr(d.durationMin || 45)}" />
      </label>
      <label style="font-size:12px;">
        ${lang === "en" ? "Distance (km)" : "Afstand (km)"}
        <input type="number" step="0.1" class="emp-fit-input" id="empFitGenericDistance" value="${escapeAttr(d.distanceKm || 0)}" />
      </label>
      ${
        sportMeta.code === "swim"
          ? `<label style="font-size:12px;">
              ${lang === "en" ? "Laps" : "Baantjes"}
              <input type="number" class="emp-fit-input" id="empFitSwimLaps" value="${escapeAttr(d.laps || 40)}" />
            </label>`
          : ""
      }
      ${
        sportMeta.code === "padel" || sportMeta.code === "tennis"
          ? `<label style="font-size:12px;grid-column:1/-1;">
              ${lang === "en" ? "Score" : "Uitslag / setscore"}
              <input type="text" class="emp-fit-input" id="empFitMatchScore" value="${escapeAttr(d.padelResult || "")}" placeholder="6-4, 4-6, 7-5" />
            </label>`
          : ""
      }
    </div>
  `;
}

function renderModal(lang) {
  if (!modalState) return "";

  if (modalState.type === "sports") {
    return `
      <div class="emp-fit-modal-backdrop" data-close-modal="1">
        <div class="emp-fit-modal">
          <div class="emp-fit-row-head">
            <strong>${lang === "en" ? "All 15 sports" : "Alle 15 sporten"}</strong>
            <button type="button" class="emp-fit-btn" data-close-modal="1">✕</button>
          </div>
          ${FITNESS_SPORTS.map(
            (sp) => `
              <button type="button" class="emp-fit-picker-item" data-pick-sport="${sp.code}">
                <span style="display:flex;align-items:center;gap:10px;">
                  <span style="width:20px;height:20px;display:inline-flex;">${sp.icon}</span>
                  ${getSportLabel(sp.code, lang)}
                </span>
                <span style="font-size:11px;color:#64748b;">${sp.category}</span>
              </button>
            `
          ).join("")}
        </div>
      </div>
    `;
  }

  if (modalState.type === "templates") {
    const templates = loadJson(STORAGE_KEY_TEMPLATES, DEFAULT_TEMPLATES);
    return `
      <div class="emp-fit-modal-backdrop" data-close-modal="1">
        <div class="emp-fit-modal">
          <div class="emp-fit-row-head">
            <strong>${lang === "en" ? "Choose template" : "Kies uit schema"}</strong>
            <button type="button" class="emp-fit-btn" data-close-modal="1">✕</button>
          </div>
          ${templates
            .map(
              (t) => `
                <button type="button" class="emp-fit-picker-item" data-pick-template="${t.id}">
                  <div>
                    <div><strong>${escapeHtml(t.title)}</strong></div>
                    <div style="font-size:12px;color:#64748b;">${getSportLabel(t.sportType, lang)}</div>
                  </div>
                  <span>▶</span>
                </button>
              `
            )
            .join("")}
        </div>
      </div>
    `;
  }

  if (modalState.type === "exercise") {
    const selectedIds = Array.isArray(modalState.selectedIds) ? modalState.selectedIds : [];
    const existingNames = new Set(
      (activeWorkout.exercises || [])
        .map((exercise) => String(exercise.name || "").trim().toLowerCase())
        .filter(Boolean)
    );
    const catalog = getExerciseCatalog()
      .filter((exercise) => exercise && exercise.name)
      .map((exercise) => ({
        ...exercise,
        pickerId: String(exercise.id || exercise.name),
        displayName: lang === "en"
          ? exercise.nameEn || exercise.name
          : exercise.nameNl || exercise.name
      }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName, lang));

    return `
      <div class="emp-fit-modal-backdrop" data-close-modal="1">
        <div class="emp-fit-modal emp-fit-exercise-modal" role="dialog" aria-modal="true" aria-labelledby="empFitExerciseTitle">
          <div class="emp-fit-row-head">
            <strong id="empFitExerciseTitle">${lang === "en" ? "Add exercises" : "Oefeningen toevoegen"}</strong>
            <button type="button" class="emp-fit-btn" data-close-modal="1">✕</button>
          </div>
          <div class="emp-fit-exercise-filters">
            <input type="search" class="emp-fit-input" data-exercise-search
              placeholder="${lang === "en" ? "Search exercises..." : "Zoek oefeningen..."}"
              value="${escapeAttr(modalState.search || "")}" aria-label="${lang === "en" ? "Search exercises" : "Zoek oefeningen"}" />
            <select class="emp-fit-input" data-exercise-muscle-filter aria-label="${lang === "en" ? "Filter by muscle group" : "Filter op spiergroep"}">
              <option value="all">${lang === "en" ? "All muscle groups" : "Alle spiergroepen"}</option>
              ${MUSCLE_GROUPS.map((muscle) => `<option value="${escapeAttr(muscle.code)}" ${modalState.muscleFilter === muscle.code ? "selected" : ""}>${escapeHtml(lang === "en" ? muscle.en : muscle.nl)}</option>`).join("")}
            </select>
          </div>
          <div class="emp-fit-exercise-list" data-exercise-list>
            ${catalog.map((exercise) => {
              const muscleCodes = [
                exercise.muscleGroups?.primary,
                ...(Array.isArray(exercise.muscleGroups?.secondary) ? exercise.muscleGroups.secondary : [])
              ].filter(Boolean);
              const muscleLabels = muscleCodes.map((code) => getMuscleLabel(code, lang));
              const searchText = [
                exercise.name,
                exercise.nameNl,
                exercise.nameEn,
                exercise.category,
                exercise.equipment,
                ...muscleLabels
              ].filter(Boolean).join(" ").toLowerCase();
              const isSelected = selectedIds.includes(exercise.pickerId);
              const isAdded = existingNames.has(String(exercise.name).trim().toLowerCase());
              return `
                <button type="button" class="emp-fit-picker-item emp-fit-exercise-choice ${isSelected ? "is-selected" : ""}"
                  data-pick-exercise="${escapeAttr(exercise.pickerId)}"
                  data-exercise-option="1"
                  data-exercise-search="${escapeAttr(searchText)}"
                  data-exercise-muscles="${escapeAttr(muscleCodes.join(","))}"
                  aria-pressed="${isSelected}" ${isAdded ? "disabled" : ""}>
                  <span class="emp-fit-exercise-choice-copy">
                    <span>${escapeHtml(exercise.displayName)}</span>
                    ${muscleLabels.length ? `<small>${escapeHtml(muscleLabels.join(" · "))}</small>` : ""}
                  </span>
                  <span class="emp-fit-exercise-choice-mark" aria-hidden="true">${isAdded ? "✓" : isSelected ? "✓" : "+"}</span>
                </button>
              `;
            }).join("")}
            <p class="emp-fit-exercise-empty hidden" data-exercise-empty>${lang === "en" ? "No exercises found." : "Geen oefeningen gevonden."}</p>
          </div>
          <div class="emp-fit-exercise-footer">
            <span data-exercise-selection-count>${lang === "en" ? `${selectedIds.length} selected` : `${selectedIds.length} geselecteerd`}</span>
            <button type="button" class="emp-fit-btn" data-close-modal="1">${lang === "en" ? "Cancel" : "Annuleren"}</button>
            <button type="button" class="emp-fit-btn emp-fit-btn--primary" data-confirm-exercise-picks ${selectedIds.length ? "" : "disabled"}>
              ${lang === "en" ? "Add selected" : "Selectie toevoegen"}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  if (modalState.type === "finish") {
    const kcal = estimateCalories(activeWorkout);
    const currentRpe = Number(activeWorkout.rpe) || 3;
    return `
      <div class="emp-fit-modal-backdrop" data-close-modal="1">
        <div class="emp-fit-modal">
          <div class="emp-fit-row-head">
            <strong>${lang === "en" ? "Workout summary" : "Samenvatting & afronden"}</strong>
            <button type="button" class="emp-fit-btn" data-close-modal="1">✕</button>
          </div>
          <p style="font-size:13px;color:#475569;margin:0 0 10px;">
            ${escapeHtml(activeWorkout.title)} · ~${kcal} kcal
          </p>
          <div style="font-size:12.5px;margin-bottom:10px;">
            RPE (1–5)
            <div class="emp-fit-rpe-flames" role="group" aria-label="RPE 1 tot 5">
              ${[1, 2, 3, 4, 5]
                .map((n) => {
                  const active = currentRpe >= n;
                  return `
                    <button
                      type="button"
                      class="emp-fit-flame-btn ${active ? "is-active" : ""}"
                      data-set-rpe="${n}"
                      aria-pressed="${currentRpe === n}">
                      🔥<span>${n}</span>
                    </button>
                  `;
                })
                .join("")}
            </div>
          </div>
          <label style="display:block;font-size:12.5px;margin-bottom:12px;">
            ${lang === "en" ? "Notes" : "Notitie"}
            <textarea id="empFitFinishNotes" class="emp-fit-input" rows="2">${escapeHtml(activeWorkout.notes || "")}</textarea>
          </label>
          <button type="button" class="emp-fit-btn emp-fit-btn--primary emp-fit-btn--full" data-confirm-finish="1">
            ${lang === "en" ? "Save workout" : "Workout opslaan"}
          </button>
        </div>
      </div>
    `;
  }

  return "";
}

function filterExerciseChoices(panel, searchValue = "", muscleFilter = "all") {
  const query = String(searchValue).trim().toLowerCase();
  let visibleCount = 0;

  panel.querySelectorAll("[data-exercise-option]").forEach((button) => {
    const matchesSearch = !query || button.dataset.exerciseSearch.includes(query);
    const muscles = button.dataset.exerciseMuscles.split(",");
    const matchesMuscle = muscleFilter === "all" || muscles.includes(muscleFilter);
    const visible = matchesSearch && matchesMuscle;
    button.classList.toggle("hidden", !visible);
    if (visible) visibleCount += 1;
  });

  panel.querySelector("[data-exercise-empty]")?.classList.toggle("hidden", visibleCount > 0);
}

function bindLogEvents(panel) {
  panel.querySelector("#empFitWorkoutTitle")?.addEventListener("input", (e) => {
    activeWorkout.title = e.target.value;
  });

  panel.querySelector("#empFitGenericDuration")?.addEventListener("input", (e) => {
    activeWorkout.details.durationMin = Number(e.target.value) || 0;
  });
  panel.querySelector("#empFitGenericDistance")?.addEventListener("input", (e) => {
    activeWorkout.details.distanceKm = Number(e.target.value) || 0;
  });
  panel.querySelector("#empFitSwimLaps")?.addEventListener("input", (e) => {
    activeWorkout.details.laps = Number(e.target.value) || 0;
  });
  panel.querySelector("#empFitMatchScore")?.addEventListener("input", (e) => {
    activeWorkout.details.padelResult = e.target.value;
  });

  panel.querySelectorAll("[data-remove-exercise]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const exIdx = Number(btn.dataset.removeExercise);
      activeWorkout.exercises.splice(exIdx, 1);
      renderLogPanel();
    });
  });
  panel.querySelectorAll("[data-pin-exercise]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const exName = btn.dataset.pinExercise;
      togglePinnedExercise(exName);
      renderLogPanel();
    });
  });

  panel.querySelectorAll("[data-remove-set]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [exIdx, sIdx] = btn.dataset.removeSet.split(":").map(Number);
      const ex = activeWorkout.exercises?.[exIdx];
      if (!ex || ex.sets.length <= 1) return;
      ex.sets.splice(sIdx, 1);
      renderLogPanel();
    });
  });

  panel.querySelectorAll("[data-set-field]").forEach((inp) => {
    inp.addEventListener("input", (e) => {
      const ex = activeWorkout.exercises[Number(inp.dataset.ex)];
      const set = ex?.sets?.[Number(inp.dataset.set)];
      if (!set) return;
      set[inp.dataset.setField] = e.target.value;
    });
  });

  panel.querySelectorAll("[data-seg-field]").forEach((inp) => {
    inp.addEventListener("change", (e) => {
      const seg = activeWorkout.segments[Number(inp.dataset.seg)];
      if (!seg) return;
      seg[inp.dataset.segField] =
        inp.dataset.segField === "type" ? e.target.value : Number(e.target.value) || 0;
      renderLogPanel();
    });
  });

  panel.querySelectorAll("[data-toggle-set]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [exIdx, sIdx] = btn.dataset.toggleSet.split(":").map(Number);
      const set = activeWorkout.exercises?.[exIdx]?.sets?.[sIdx];
      if (!set) return;
      set.completed = !set.completed;
      renderLogPanel();
    });
  });

  panel.querySelectorAll("[data-add-set]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ex = activeWorkout.exercises[Number(btn.dataset.addSet)];
      if (!ex) return;
      const last = ex.sets[ex.sets.length - 1];
      ex.sets.push({
        weightKg: last?.weightKg ?? "",
        reps: last?.reps ?? "",
        setType: "working",
        completed: false
      });
      renderLogPanel();
    });
  });

  panel.querySelectorAll("[data-fit-sport]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeWorkout = createEmptyWorkout(btn.dataset.fitSport);
      renderLogPanel();
    });
  });

  panel.querySelectorAll("[data-fit-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const act = btn.dataset.fitAction;
      if (act === "new-workout") {
        activeWorkout = createEmptyWorkout(activeWorkout.sportType);
        renderLogPanel();
      } else if (act === "open-templates") {
        modalState = { type: "templates" };
        renderLogPanel();
      } else if (act === "open-all-sports") {
        modalState = { type: "sports" };
        renderLogPanel();
      } else if (act === "toggle-visibility") {
        activeWorkout.visibility = activeWorkout.visibility === "friends" ? "private" : "friends";
        renderLogPanel();
      } else if (act === "open-exercise-picker") {
        modalState = { type: "exercise", selectedIds: [], search: "", muscleFilter: "all" };
        renderLogPanel();
      } else if (act === "add-segment") {
        activeWorkout.segments.push({ type: "run", durationMin: 5, speedKmh: 8, inclinePct: 1 });
        renderLogPanel();
      } else if (act === "finish-workout") {
        modalState = { type: "finish" };
        renderLogPanel();
      } else if (act === "cancel-edit") {
        delete activeWorkout.editingWorkoutId;
        if (activeWorkout.details) delete activeWorkout.details.editingWorkoutId;
        activeWorkout =
          typeof createEmptyWorkout === "function"
            ? createEmptyWorkout(activeWorkout.sportType)
            : { ...activeWorkout, id: null, exercises: [], segments: [], notes: "", details: {} };
        renderLogPanel();
      }
    });
  });

  panel.querySelectorAll("[data-set-rpe]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeWorkout.rpe = Number(btn.dataset.setRpe) || 3;
      activeWorkout.notes = panel.querySelector("#empFitFinishNotes")?.value ?? activeWorkout.notes;
      renderLogPanel();
    });
  });

  panel.querySelectorAll("[data-close-modal]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target === el) {
        modalState = null;
        renderLogPanel();
      }
    });
  });

  panel.querySelectorAll("[data-pick-sport]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeWorkout = createEmptyWorkout(btn.dataset.pickSport);
      modalState = null;
      renderLogPanel();
    });
  });

  panel.querySelectorAll("[data-pick-template]").forEach((btn) => {
    const templates = loadJson(STORAGE_KEY_TEMPLATES, DEFAULT_TEMPLATES);
    const tpl = templates.find((t) => t.id === btn.dataset.pickTemplate);
    btn.addEventListener("click", () => {
      if (tpl) activeWorkout = createEmptyWorkout(tpl.sportType, tpl);
      modalState = null;
      renderLogPanel();
    });
  });

  panel.querySelectorAll("[data-pick-exercise]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modalState?.type !== "exercise") return;
      const exerciseId = btn.dataset.pickExercise;
      const selectedIds = modalState.selectedIds;
      const selectedIndex = selectedIds.indexOf(exerciseId);
      if (selectedIndex === -1) selectedIds.push(exerciseId);
      else selectedIds.splice(selectedIndex, 1);

      const isSelected = selectedIndex === -1;
      btn.classList.toggle("is-selected", isSelected);
      btn.setAttribute("aria-pressed", String(isSelected));
      btn.querySelector(".emp-fit-exercise-choice-mark").textContent = isSelected ? "✓" : "+";
      const count = selectedIds.length;
      panel.querySelector("[data-exercise-selection-count]").textContent =
        getLang() === "en" ? `${count} selected` : `${count} geselecteerd`;
      panel.querySelector("[data-confirm-exercise-picks]").disabled = count === 0;
    });
  });

  panel.querySelector("[data-exercise-search]")?.addEventListener("input", (event) => {
    if (modalState?.type !== "exercise") return;
    modalState.search = event.target.value;
    filterExerciseChoices(panel, modalState.search, modalState.muscleFilter);
  });

  panel.querySelector("[data-exercise-muscle-filter]")?.addEventListener("change", (event) => {
    if (modalState?.type !== "exercise") return;
    modalState.muscleFilter = event.target.value;
    filterExerciseChoices(panel, modalState.search, modalState.muscleFilter);
  });
  if (modalState?.type === "exercise") {
    filterExerciseChoices(panel, modalState.search, modalState.muscleFilter);
  }

  panel.querySelector("[data-confirm-exercise-picks]")?.addEventListener("click", () => {
    if (modalState?.type !== "exercise") return;
    const catalog = getExerciseCatalog();
    const selectedExercises = modalState.selectedIds
      .map((id) => catalog.find((exercise) => String(exercise.id || exercise.name) === id))
      .filter(Boolean);
    const alreadyAdded = new Set(
      (activeWorkout.exercises || [])
        .map((exercise) => String(exercise.name || "").trim().toLowerCase())
        .filter(Boolean)
    );

    selectedExercises.forEach((exercise, index) => {
      if (alreadyAdded.has(String(exercise.name).trim().toLowerCase())) return;
      activeWorkout.exercises.push({
        id: `ex-${Date.now()}-${index}`,
        exerciseId: exercise.id,
        name: exercise.name,
        supersetGroup: null,
        sets: [{ weightKg: "", reps: "", setType: "working", completed: false }]
      });
      alreadyAdded.add(String(exercise.name).trim().toLowerCase());
    });

    modalState = null;
    renderLogPanel();
  });

  panel.querySelector("[data-confirm-finish]")?.addEventListener("click", () => {
    // 1. Alle ingevulde sets automatisch op voltooid zetten vóór totalen & PR's
    (activeWorkout.exercises || []).forEach((ex) => {
      (ex.sets || []).forEach((s) => {
        const hasReps = Number(s.reps) > 0;
        const hasWeight = Number(s.weightKg) > 0;
        if (hasReps || hasWeight) {
          s.completed = true;
        }
      });
    });

    const editingId =
      activeWorkout.editingWorkoutId ||
      activeWorkout.details?.editingWorkoutId ||
      null;

    const rawWorkouts = loadJson(STORAGE_KEY_WORKOUTS, []);
    const workouts = Array.isArray(rawWorkouts) ? [...rawWorkouts] : [];
    const existingIdx = editingId
      ? workouts.findIndex((w) => String(w.id) === String(editingId))
      : -1;
    const existing = existingIdx !== -1 ? workouts[existingIdx] : null;

    const rpe = Number(activeWorkout.rpe) || 3;
    const notes = panel.querySelector("#empFitFinishNotes")?.value || "";
    const runStats = computeRunTotals(activeWorkout.segments);
    const strengthStats = computeStrengthTotals(activeWorkout);

    // 2. Totale tijd: loopband via segmenten, anders live timer -> details -> sets-schatting
    const totalSetsCount = (activeWorkout.exercises || []).reduce(
      (sum, ex) => sum + (ex.sets?.length || 0),
      0
    );
    const elapsedMin = activeWorkout.startedAt
      ? Math.max(1, Math.round((Date.now() - activeWorkout.startedAt) / 60000))
      : null;
    const fallbackStrengthMin = Math.max(15, totalSetsCount * 4 + 5);
    const durationMin =
      activeWorkout.sportType === "run"
        ? Math.max(1, Math.round(runStats.durationMin))
        : Number(activeWorkout.details?.durationMin) || elapsedMin || fallbackStrengthMin;

    const caloriesBurned = estimateCalories({
      ...activeWorkout,
      details: { ...activeWorkout.details, durationMin }
    });

    const nowIso = new Date().toISOString();
    const cleanDetails = { ...(activeWorkout.details || {}) };
    delete cleanDetails.editingWorkoutId;

    const workoutDoc = {
      id: existing ? existing.id : `wo-${Date.now()}`,
      userId: existing?.userId || window.empCurrentUserId || "local",
      sportType: activeWorkout.sportType,
      category: getSportByCode(activeWorkout.sportType).category,
      title: activeWorkout.title,
      date: activeWorkout.date,
      startTime: existing?.startTime || activeWorkout.startTime,
      durationMin,
      caloriesBurned,
      rpe,
      visibility: activeWorkout.visibility,
      notes,
      hasPr: existing?.hasPr ?? false,
      templateId: activeWorkout.templateId ?? existing?.templateId ?? null,
      details: {
        ...cleanDetails,
        durationMin,
        exercises: activeWorkout.exercises,
        segments: activeWorkout.segments,
        totalVolumeKg: strengthStats.totalVolumeKg,
        distanceKm:
          activeWorkout.sportType === "run"
            ? runStats.distanceKm
            : cleanDetails.distanceKm || 0
      },
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso
    };

    const nextWorkouts =
      existingIdx !== -1
        ? workouts.map((w, i) => (i === existingIdx ? workoutDoc : w))
        : [workoutDoc, ...workouts];

    saveJson(STORAGE_KEY_WORKOUTS, nextWorkouts);
    window.onEmpFitnessWorkoutsChanged?.(nextWorkouts);
    window.dispatchEvent(new CustomEvent("empulse:pulse-data-updated"));

    try {
      syncStrengthPrsFromWorkouts?.(nextWorkouts);
      evaluateWorkoutAgainstSportGoals?.(workoutDoc);
    } catch (err) {
      console.warn("[fitness] PR/goal sync after save failed:", err);
    }

    // Hook voor latere Firestore-sync
    window.onEmpFitnessWorkoutSaved?.(workoutDoc);

    modalState = null;
    activeWorkout = createEmptyWorkout(activeWorkout.sportType);
    switchFitnessSubtab("history");
  });
}

function escapeHtml(v = "") {
  return String(v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(v = "") {
  return escapeHtml(v);
}

export function initFitnessView() {
  const container = document.getElementById("empFitnessView");
  if (!container) return;

  if (!fitnessInitialized) {
    container.querySelectorAll(".emp-fit-subtab").forEach((btn) => {
      btn.addEventListener("click", () => {
        switchFitnessSubtab(btn.dataset.fitTab);
      });
    });
    fitnessInitialized = true;
  }

  switchFitnessSubtab(activeSubtab);
}

export function switchFitnessSubtab(tab) {
  activeSubtab = tab || "log";
  const container = document.getElementById("empFitnessView");
  if (!container) return;

  container.querySelectorAll(".emp-fit-subtab").forEach((btn) => {
    const isActive = btn.dataset.fitTab === activeSubtab;
    btn.classList.toggle("is-active", isActive);
    btn.setAttribute("aria-selected", String(isActive));
  });

  container.querySelectorAll(".emp-fit-panel").forEach((panel) => {
    panel.classList.toggle("hidden", panel.dataset.fitPanel !== activeSubtab);
  });

  if (activeSubtab === "log") {
    renderLogPanel();
  } else if (activeSubtab === "templates") {
    renderTemplatesPanel();
  } else if (activeSubtab === "exercises") {
    renderExercisesPanel();
  } else if (activeSubtab === "prs") {
    renderPrsPanel();
  } else if (activeSubtab === "history") {
    window.renderHistoryPanel?.();
  }
}

function renderPrsPanel() {
  const panel = document.getElementById("empFitPanelPrs");
  if (!panel) return;

  try {
    const lang = getLang();
    const strengthPrs = syncStrengthPrsFromWorkouts()
      .sort((a, b) => b.bestWeightKg - a.bestWeightKg || a.exerciseName.localeCompare(b.exerciseName));
    const goals = getSportGoals();
    const catalog = typeof getExerciseCatalog === "function" ? getExerciseCatalog() : [];
    const q = prSearch.trim().toLowerCase();

    const filteredStrength =
      prFilterMode === "goals"
        ? []
        : strengthPrs.filter((p) => !q || `${p.exerciseName} ${p.loadMode}`.toLowerCase().includes(q));

    const filteredGoals =
      prFilterMode === "strength"
        ? []
        : goals.filter((g) => !q || `${g.label} ${g.sportId} ${g.metric}`.toLowerCase().includes(q));

    panel.innerHTML = `
      <div class="emp-fit-row-head emp-fit-pr-heading">
        <h2 class="emp-fit-section-title">${lang === "en" ? "Personal Records & Goals" : "PR's & Sportdoelen"}</h2>
        <div class="emp-fit-actions-inline">
          <button type="button" class="emp-fit-icon-button emp-fit-pr-baseline-toggle" data-pr-toggle-baseline="1"
            title="${showManualPrBox ? (lang === "en" ? "Hide baseline" : "Verberg startwaarde") : (lang === "en" ? "Add baseline" : "Startwaarde toevoegen")}"
            aria-label="${showManualPrBox ? (lang === "en" ? "Hide baseline" : "Verberg startwaarde") : (lang === "en" ? "Add baseline" : "Startwaarde toevoegen")}"
            aria-expanded="${showManualPrBox}">
            ${showManualPrBox ? "−" : "+"}
          </button>
        </div>
      </div>

      <div class="emp-fit-card" style="margin-bottom:12px;">
        <div class="emp-fit-pr-filter-grid">
          <input type="search" class="emp-fit-input" id="empFitPrSearch" value="${escapeAttr(prSearch)}"
            placeholder="${lang === "en" ? "Filter exercise or sport goal..." : "Filter oefening of sportdoel..."}" />
          <button type="button" class="emp-fit-btn ${prFilterMode === "all" ? "emp-fit-btn--primary" : ""}" data-pr-filter="all">${lang === "en" ? "All" : "Alles"}</button>
          <button type="button" class="emp-fit-btn ${prFilterMode === "strength" ? "emp-fit-btn--primary" : ""}" data-pr-filter="strength">${lang === "en" ? "Strength" : "Kracht"}</button>
          <button type="button" class="emp-fit-btn ${prFilterMode === "goals" ? "emp-fit-btn--primary" : ""}" data-pr-filter="goals">${lang === "en" ? "Goals" : "Doelen"}</button>
        </div>

        ${
          showManualPrBox
            ? `
              <div class="emp-fit-pr-baseline-grid">
                <input type="text" class="emp-fit-input emp-fit-pr-baseline-exercise" id="empFitBaseExercise" list="empFitPrCatalogList"
                  placeholder="${lang === "en" ? "Exercise (1 active PR)" : "Oefening (1 actief PR)"}" />
                <datalist id="empFitPrCatalogList">
                  ${catalog.map((ex) => `<option value="${escapeAttr(ex.name)}"></option>`).join("")}
                </datalist>
                <input type="number" step="0.5" class="emp-fit-input emp-fit-pr-baseline-weight" id="empFitBaseWeight" placeholder="kg" />
                <input type="number" step="1" class="emp-fit-input emp-fit-pr-baseline-reps" id="empFitBaseReps" placeholder="reps" />
                <button type="button" class="emp-fit-icon-button emp-fit-btn--primary emp-fit-form-icon-button" data-pr-save-baseline="1"
                  title="${lang === "en" ? "Save baseline" : "Startwaarde vastleggen"}"
                  aria-label="${lang === "en" ? "Save baseline" : "Startwaarde vastleggen"}">
                  ✓
                </button>
              </div>
            `
            : ""
        }
      </div>

      ${
        prFilterMode !== "goals"
          ? `
            <h3 class="emp-fit-section-title" style="margin-bottom:8px;">
              ${lang === "en" ? "Strength PRs (1 per exercise)" : "Kracht-PR's (1 per oefening)"}
            </h3>
            <div class="emp-fit-tpl-grid" style="margin-bottom:16px;">
              ${
                filteredStrength.length
                  ? filteredStrength.map((pr) => `
                      <div class="emp-fit-tpl-card">
                        <div class="emp-fit-tpl-top">
                          <div>
                            <strong>${escapeHtml(pr.exerciseName)}</strong>
                            <div class="emp-fit-tpl-meta">
                              <strong>${pr.bestWeightKg} kg</strong> × ${pr.bestRepsAtWeight} reps
                              · e1RM ${pr.bestE1rmKg} kg
                              ${pr.bestDate ? ` · ${escapeHtml(pr.bestDate)}` : ""}
                              ${pr.previousBest ? ` · ${lang === "en" ? "Prev" : "Vorige"}: ${pr.previousBest.weightKg}×${pr.previousBest.reps}` : ""}
                            </div>
                          </div>
                          <span class="emp-fit-pr-badge">${pr.source === "baseline" ? "Start" : "🏆 PR"}</span>
                        </div>
                      </div>
                    `).join("")
                  : `<div class="emp-fit-card emp-fit-tpl-meta">${lang === "en" ? "Strength PRs appear automatically after a better workout set." : "Kracht-PR's verschijnen automatisch na een betere set in een training."}</div>`
              }
            </div>
          `
          : ""
      }

      ${
        prFilterMode !== "strength"
          ? `
            <h3 class="emp-fit-section-title" style="margin-bottom:8px;">
              ${lang === "en" ? "Sport Goal PRs" : "Sportdoel-PR's"}
            </h3>
            <div class="emp-fit-card emp-fit-goal-card" style="margin-bottom:10px;">
              <div class="emp-fit-goal-grid">
                <input type="text" class="emp-fit-input emp-fit-goal-sport" id="empFitGoalSport"
                  placeholder="${lang === "en" ? "Sport" : "Sport"}" />
                <input type="text" class="emp-fit-input emp-fit-goal-label" id="empFitGoalLabel"
                  placeholder="${lang === "en" ? "Goal name" : "Naam van doel"}" />
                <select class="emp-fit-input" id="empFitGoalMetric">
                  <option value="distance_km">${lang === "en" ? "Distance (km)" : "Afstand (km)"}</option>
                  <option value="duration_min">${lang === "en" ? "Duration (min)" : "Duur (min)"}</option>
                  <option value="pace_min_km">${lang === "en" ? "Pace (min/km)" : "Tempo (min/km)"}</option>
                  <option value="steps">${lang === "en" ? "Steps" : "Stappen"}</option>
                </select>
                <input type="number" step="0.1" class="emp-fit-input emp-fit-goal-target" id="empFitGoalTarget"
                  placeholder="${lang === "en" ? "Target" : "Doelwaarde"}" />
                <button type="button" class="emp-fit-icon-button emp-fit-btn--primary emp-fit-form-icon-button" data-goal-add="1"
                  title="${lang === "en" ? "Add goal" : "Doel toevoegen"}"
                  aria-label="${lang === "en" ? "Add goal" : "Doel toevoegen"}">+</button>
              </div>
            </div>
            <div class="emp-fit-tpl-grid">
              ${
                filteredGoals.length
                  ? filteredGoals.map((g) => `
                      <div class="emp-fit-tpl-card">
                        <div class="emp-fit-tpl-top">
                          <div>
                            <strong>${escapeHtml(g.label)}</strong>
                            <div class="emp-fit-tpl-meta">
                              ${escapeHtml(g.sportId)} · ${escapeHtml(g.metric)} · ${lang === "en" ? "Target" : "Doel"}: ${g.targetValue}
                              ${g.bestValue != null ? ` · ${lang === "en" ? "Best" : "Beste"}: ${g.bestValue}` : ""}
                            </div>
                          </div>
                          <div class="emp-fit-actions-inline">
                            <span class="emp-fit-pr-badge">${g.isAchieved ? "✓ PR" : (lang === "en" ? "Goal" : "Doel")}</span>
                            <button type="button" class="emp-fit-icon-danger" data-goal-delete="${escapeAttr(g.id)}">✕</button>
                          </div>
                        </div>
                      </div>
                    `).join("")
                  : `<div class="emp-fit-card emp-fit-tpl-meta">${lang === "en" ? "Add a sport goal to track PRs for cardio, walking, cycling or other sports." : "Voeg een sportdoel toe om PR's te volgen voor cardio, wandelen, fietsen of andere sporten."}</div>`
              }
            </div>
          `
          : ""
      }
    `;

    bindPrGoalEvents(panel);
  } catch (err) {
    console.error("[fitness] renderPrsPanel failed:", err);
    panel.innerHTML = `<div class="emp-fit-card" style="color:#dc2626;font-size:13px;">Kon PR's niet laden: ${escapeHtml(err?.message || String(err))}</div>`;
  }
}

function bindPrGoalEvents(panel) {
  panel.querySelector("#empFitPrSearch")?.addEventListener("input", (e) => {
    prSearch = e.target.value;
  });
  panel.querySelector("#empFitPrSearch")?.addEventListener("change", () => {
    renderPrsPanel();
  });

  panel.querySelectorAll("[data-pr-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      prFilterMode = btn.dataset.prFilter || "all";
      renderPrsPanel();
    });
  });

  panel.querySelector("[data-pr-toggle-baseline]")?.addEventListener("click", () => {
    showManualPrBox = !showManualPrBox;
    renderPrsPanel();
  });

  panel.querySelector("[data-pr-save-baseline]")?.addEventListener("click", () => {
    const name = panel.querySelector("#empFitBaseExercise")?.value.trim();
    const weightKg = Number(panel.querySelector("#empFitBaseWeight")?.value) || 0;
    const reps = Number(panel.querySelector("#empFitBaseReps")?.value) || 0;
    if (!name || weightKg <= 0 || reps <= 0) return;

    const meta = typeof getExerciseMeta === "function" ? getExerciseMeta(name) : null;
    const key = normalizePrKey(name);
    const records = getPrRecords().filter((r) => !(r.kind === "strength" && r.exerciseKey === key));
    records.push({
      id: `pr-strength-${key}`,
      kind: "strength",
      exerciseKey: key,
      exerciseName: meta?.name || name,
      loadMode: meta?.loadMode || "machine",
      bestWeightKg: weightKg,
      bestRepsAtWeight: reps,
      bestE1rmKg: Number((reps === 1 ? weightKg : weightKg * (1 + reps / 30)).toFixed(1)),
      bestDate: new Date().toISOString().slice(0, 10),
      source: "baseline",
      previousBest: null
    });
    savePrRecords(records);
    showManualPrBox = false;
    renderPrsPanel();
  });

  panel.querySelector("[data-goal-add]")?.addEventListener("click", () => {
    const sportId = panel.querySelector("#empFitGoalSport")?.value.trim().toLowerCase() || "cardio";
    const label = panel.querySelector("#empFitGoalLabel")?.value.trim();
    const metric = panel.querySelector("#empFitGoalMetric")?.value || "distance_km";
    const targetValue = Number(panel.querySelector("#empFitGoalTarget")?.value) || 0;
    if (!label || targetValue <= 0) return;

    const goals = [
      {
        id: `goal-${Date.now()}`,
        sportId,
        label,
        metric,
        targetValue,
        direction: metric === "pace_min_km" ? "at_most" : "at_least",
        bestValue: null,
        achievedDate: null,
        isAchieved: false
      },
      ...getSportGoals()
    ];
    saveSportGoals(goals);
    renderPrsPanel();
  });

  panel.querySelectorAll("[data-goal-delete]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.goalDelete;
      saveSportGoals(getSportGoals().filter((g) => g.id !== id));
      renderPrsPanel();
    });
  });
}

function bindPrPanelEvents(panel) {
  panel.querySelector("#empFitPrSearch")?.addEventListener("input", (e) => {
    prSearch = e.target.value;
  });
  panel.querySelector("#empFitPrSearch")?.addEventListener("change", () => {
    renderPrsPanel();
  });

  panel.querySelectorAll("[data-pr-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      prFilterMode = btn.dataset.prFilter || "all";
      renderPrsPanel();
    });
  });

  panel.querySelector("[data-pr-add]")?.addEventListener("click", () => {
    const exerciseName = panel.querySelector("#empFitPrExercise")?.value.trim();
    const weightKg = Number(panel.querySelector("#empFitPrWeight")?.value) || 0;
    const reps = Number(panel.querySelector("#empFitPrReps")?.value) || 0;
    const notes = panel.querySelector("#empFitPrNotes")?.value.trim() || "";
    if (!exerciseName || (weightKg <= 0 && reps <= 0)) return;

    const next = [
      {
        id: `pr-${Date.now()}`,
        exerciseKey: normalizePrKey(exerciseName),
        exerciseName,
        weightKg,
        reps,
        notes,
        createdAt: new Date().toISOString()
      },
      ...getManualPrs()
    ];

    saveManualPrs(next);
    renderPrsPanel();
  });

  panel.querySelectorAll("[data-pr-delete]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.prDelete;
      saveManualPrs(getManualPrs().filter((pr) => pr.id !== id));
      renderPrsPanel();
    });
  });
}

function renderTemplatesPanel() {
  const panel = document.getElementById("empFitPanelTemplates");
  if (!panel) return;

  try {
    const lang = getLang();
    const allTemplates = getTemplates();
    const query = templateSearch.trim().toLowerCase();

    const filtered = allTemplates
      .filter((t) => {
        const matchSport = templateFilterSport === "all" || t.sportType === templateFilterSport;
        const matchQuery =
          !query ||
          t.title.toLowerCase().includes(query) ||
          getSportLabel(t.sportType, lang).toLowerCase().includes(query);
        return matchSport && matchQuery;
      })
      .sort((a, b) => Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned)));

    panel.innerHTML = `
      <div class="emp-fit-panel-sticky">
      <div class="emp-fit-row-head">
        <h2 class="emp-fit-section-title">${lang === "en" ? "Templates" : "Schema's"}</h2>
        <button type="button" class="emp-fit-btn emp-fit-btn--primary" data-tpl-action="create">
          + ${lang === "en" ? "New template" : "Nieuw schema"}
        </button>
      </div>

      <div style="display:grid;grid-template-columns:1fr 180px;gap:8px;margin-bottom:8px;">
        <input type="search" class="emp-fit-input" id="empFitTplSearch"
          placeholder="${lang === "en" ? "Search template..." : "Zoek schema..."}"
          value="${escapeAttr(templateSearch)}" />
        <select class="emp-fit-input" id="empFitTplSportFilter">
          <option value="all">${lang === "en" ? "All sports" : "Alle sporten"}</option>
          ${FITNESS_SPORTS.map(
            (sp) => `<option value="${sp.code}" ${templateFilterSport === sp.code ? "selected" : ""}>${getSportLabel(sp.code, lang)}</option>`
          ).join("")}
        </select>
      </div>
      </div>

      <div class="emp-fit-tpl-grid">
        ${
          filtered.length
            ? filtered
                .map((t) => {
                  const exCount = t.exercises?.length || 0;
                  const segCount = t.segments?.length || 0;
                  const visibilityLabel =
                    t.visibility === "friends"
                      ? (lang === "en" ? "Visibility: friends" : "Zichtbaarheid: vrienden")
                      : (lang === "en" ? "Visibility: private" : "Zichtbaarheid: privé");
                  const summary =
                    exCount > 0
                      ? `${exCount} ${lang === "en" ? "exercises" : "oefeningen"}`
                      : segCount > 0
                        ? `${segCount} ${lang === "en" ? "segments" : "segmenten"}`
                        : getSportLabel(t.sportType, lang);
                  return `
                    <div class="emp-fit-tpl-card">
                      <div class="emp-fit-tpl-top">
                        <div>
                          <strong>${escapeHtml(t.title)}</strong>
                          <div class="emp-fit-tpl-meta">
                            ${getSportLabel(t.sportType, lang)} · ${summary}
                          </div>
                        </div>
                        <div class="emp-fit-tpl-badges">
                          <button type="button" class="emp-fit-icon-button ${t.isPinned ? "is-pinned" : "is-unpinned"}"
                            data-tpl-pin="${escapeAttr(t.id)}"
                            title="${t.isPinned ? (lang === "en" ? "Unpin template" : "Schema losmaken") : (lang === "en" ? "Pin template" : "Schema vastzetten")}"
                            aria-label="${t.isPinned ? (lang === "en" ? "Unpin template" : "Schema losmaken") : (lang === "en" ? "Pin template" : "Schema vastzetten")}"
                            aria-pressed="${Boolean(t.isPinned)}">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 3 5 5-4 1-4 5-1 5-2-2-2-2-2-2 5-1 5-4zM7 17l-4 4"/></svg>
                          </button>
                          <button type="button" class="emp-fit-icon-button" data-tpl-vis="${escapeAttr(t.id)}"
                            title="${visibilityLabel}" aria-label="${visibilityLabel}" aria-pressed="${t.visibility === "friends"}">
                            ${t.visibility === "friends" ? "👥" : "🔒"}
                          </button>
                        </div>
                      </div>
                      <div class="emp-fit-tpl-actions">
                        <button type="button" class="emp-fit-btn emp-fit-btn--primary" data-tpl-start="${t.id}">
                          ▶ ${lang === "en" ? "Start" : "Starten"}
                        </button>
                        <button type="button" class="emp-fit-icon-button" data-tpl-edit="${escapeAttr(t.id)}"
                          title="${lang === "en" ? "Edit" : "Bewerken"}"
                          aria-label="${lang === "en" ? "Edit" : "Bewerken"}">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 4 4 4M4 20l4-.8L19 8a2.8 2.8 0 0 0-4-4L4 15z"/></svg>
                        </button>
                        <button type="button" class="emp-fit-icon-button emp-fit-icon-danger" data-tpl-delete="${escapeAttr(t.id)}"
                          title="${lang === "en" ? "Delete" : "Verwijderen"}"
                          aria-label="${lang === "en" ? "Delete" : "Verwijderen"}">
                          ✕
                        </button>
                      </div>
                    </div>
                  `;
                })
                .join("")
            : `<div class="emp-fit-card" style="color:#64748b;font-size:13px;">
                ${lang === "en" ? "No templates match your filter." : "Geen schema's gevonden voor dit filter."}
              </div>`
        }
      </div>

      ${renderTemplateModal(lang)}
    `;

    bindTemplateEvents(panel);
  } catch (err) {
    console.error("[fitness] renderTemplatesPanel failed:", err);
    panel.innerHTML = `<div class="emp-fit-card" style="color:#dc2626;font-size:13px;">Kon schema's niet laden: ${escapeHtml(err?.message || String(err))}</div>`;
  }
}

function renderTemplateModal(lang) {
  if (!modalState || modalState.type !== "template-editor") return "";
  const tpl = modalState.draft;
  const isStrength = tpl.sportType === "weight_training" || tpl.sportType === "crossfit_hyrox";
  const exercises = Array.isArray(tpl.exercises) ? tpl.exercises : [];
  const catalog = getExerciseCatalog()
    .slice()
    .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), lang, { sensitivity: "base" }));

  return `
    <div class="emp-fit-modal-backdrop" data-close-tpl-modal="1">
      <div class="emp-fit-modal">
        <div class="emp-fit-row-head">
          <strong>${editingTemplateId ? (lang === "en" ? "Edit template" : "Schema bewerken") : (lang === "en" ? "New template" : "Nieuw schema")}</strong>
          <button type="button" class="emp-fit-btn" data-close-tpl-modal="1">✕</button>
        </div>

        <label style="display:block;font-size:12.5px;margin-bottom:8px;">
          ${lang === "en" ? "Title" : "Naam"}
          <input type="text" class="emp-fit-input" id="empFitTplTitle" value="${escapeAttr(tpl.title)}" />
        </label>

        <div class="emp-fit-template-meta-grid">
          <label style="font-size:12.5px;">
            ${lang === "en" ? "Sport" : "Sport"}
            <select class="emp-fit-input" id="empFitTplSport">
              ${FITNESS_SPORTS.map(
                (sp) => `<option value="${sp.code}" ${tpl.sportType === sp.code ? "selected" : ""}>${getSportLabel(sp.code, lang)}</option>`
              ).join("")}
            </select>
          </label>
          <label style="font-size:12.5px;">
            ${lang === "en" ? "Visibility" : "Zichtbaarheid"}
            <select class="emp-fit-input" id="empFitTplVis">
              <option value="private" ${tpl.visibility === "private" ? "selected" : ""}>🔒 Privé</option>
              <option value="friends" ${tpl.visibility === "friends" ? "selected" : ""}>👥 Vrienden</option>
            </select>
          </label>
        </div>

        ${
          isStrength
            ? `
              <div class="emp-fit-template-exercise-section">
                <label class="emp-fit-modal-field">
                  ${lang === "en" ? "Choose an exercise" : "Oefening kiezen"}
                  <div class="emp-fit-template-exercise-picker">
                    <select class="emp-fit-input" id="empFitTplExerciseSelect">
                      <option value="">${lang === "en" ? "Select exercise..." : "Selecteer oefening..."}</option>
                      ${catalog.map((exercise) => `
                        <option value="${escapeAttr(exercise.id)}">${escapeHtml(exercise.name)}</option>
                      `).join("")}
                    </select>
                    <button type="button" class="emp-fit-icon-button emp-fit-btn--primary"
                      data-tpl-add-exercise="1"
                      title="${lang === "en" ? "Add exercise" : "Oefening toevoegen"}"
                      aria-label="${lang === "en" ? "Add exercise" : "Oefening toevoegen"}">+</button>
                  </div>
                </label>
                <div class="emp-fit-template-selected-list">
                  ${
                    exercises.length
                      ? exercises.map((exercise, index) => `
                          <div class="emp-fit-template-selected-item">
                            <span class="emp-fit-template-exercise-number">${index + 1}</span>
                            <strong>${escapeHtml(exercise.name || "")}</strong>
                            <div class="emp-fit-actions-inline">
                              <button type="button" class="emp-fit-icon-button" data-tpl-exercise-move="${index}:up"
                                ${index === 0 ? "disabled" : ""}
                                title="${lang === "en" ? "Move up" : "Omhoog"}"
                                aria-label="${lang === "en" ? "Move up" : "Omhoog"}">↑</button>
                              <button type="button" class="emp-fit-icon-button" data-tpl-exercise-move="${index}:down"
                                ${index === exercises.length - 1 ? "disabled" : ""}
                                title="${lang === "en" ? "Move down" : "Omlaag"}"
                                aria-label="${lang === "en" ? "Move down" : "Omlaag"}">↓</button>
                              <button type="button" class="emp-fit-icon-button emp-fit-icon-danger"
                                data-tpl-exercise-remove="${index}"
                                title="${lang === "en" ? "Remove exercise" : "Oefening verwijderen"}"
                                aria-label="${lang === "en" ? "Remove exercise" : "Oefening verwijderen"}">✕</button>
                            </div>
                          </div>
                        `).join("")
                      : `<p class="emp-fit-tpl-meta">${lang === "en" ? "No exercises selected yet." : "Nog geen oefeningen geselecteerd."}</p>`
                  }
                </div>
              </div>
            `
            : `<p class="emp-fit-tpl-meta">${lang === "en" ? "Exercise selection is available for strength templates." : "Oefeningen selecteren kan bij krachttrainingsschema's."}</p>`
        }

        <button type="button" class="emp-fit-btn emp-fit-btn--primary emp-fit-btn--full" data-save-tpl="1">
          ${lang === "en" ? "Save template" : "Schema opslaan"}
        </button>
      </div>
    </div>
  `;
}

function bindTemplateEvents(panel) {
  panel.querySelector("#empFitTplSearch")?.addEventListener("input", (e) => {
    templateSearch = e.target.value;
  });
  panel.querySelector("#empFitTplSearch")?.addEventListener("change", () => {
    renderTemplatesPanel();
  });

  panel.querySelector("#empFitTplSportFilter")?.addEventListener("change", (e) => {
    templateFilterSport = e.target.value;
    renderTemplatesPanel();
  });

  panel.querySelector("#empFitTplTitle")?.addEventListener("input", (e) => {
    if (modalState?.type === "template-editor") modalState.draft.title = e.target.value;
  });
  panel.querySelector("#empFitTplVis")?.addEventListener("change", (e) => {
    if (modalState?.type === "template-editor") modalState.draft.visibility = e.target.value;
  });
  panel.querySelector("#empFitTplSport")?.addEventListener("change", (e) => {
    if (modalState?.type !== "template-editor") return;
    modalState.draft.sportType = e.target.value;
    renderTemplatesPanel();
  });

  panel.querySelector("[data-tpl-add-exercise]")?.addEventListener("click", () => {
    if (modalState?.type !== "template-editor") return;
    const selectedId = panel.querySelector("#empFitTplExerciseSelect")?.value;
    const exercise = getExerciseCatalog().find((item) => String(item.id) === String(selectedId));
    if (!exercise) return;

    const draftExercises = Array.isArray(modalState.draft.exercises) ? modalState.draft.exercises : [];
    const exists = draftExercises.some((item) =>
      String(item.exerciseId || "") === String(exercise.id) ||
      String(item.name || "").trim().toLowerCase() === String(exercise.name || "").trim().toLowerCase()
    );
    if (exists) return;

    draftExercises.push({
      id: `ex-${Date.now()}-${draftExercises.length}`,
      exerciseId: exercise.id,
      name: exercise.name,
      supersetGroup: null,
      sets: [{ weightKg: "", reps: "", setType: "working", completed: false }]
    });
    modalState.draft.exercises = draftExercises;
    renderTemplatesPanel();
  });

  panel.querySelectorAll("[data-tpl-exercise-move]").forEach((button) => {
    button.addEventListener("click", () => {
      if (modalState?.type !== "template-editor") return;
      const [indexText, direction] = button.dataset.tplExerciseMove.split(":");
      const exercises = modalState.draft.exercises || [];
      const index = Number(indexText);
      const nextIndex = index + (direction === "up" ? -1 : 1);
      if (nextIndex < 0 || nextIndex >= exercises.length) return;
      [exercises[index], exercises[nextIndex]] = [exercises[nextIndex], exercises[index]];
      renderTemplatesPanel();
    });
  });

  panel.querySelectorAll("[data-tpl-exercise-remove]").forEach((button) => {
    button.addEventListener("click", () => {
      if (modalState?.type !== "template-editor") return;
      modalState.draft.exercises.splice(Number(button.dataset.tplExerciseRemove), 1);
      renderTemplatesPanel();
    });
  });

  panel.querySelector('[data-tpl-action="create"]')?.addEventListener("click", () => {
    editingTemplateId = null;
    modalState = {
      type: "template-editor",
      draft: {
        id: `tpl-${Date.now()}`,
        title: "",
        sportType: "weight_training",
        isPinned: false,
        visibility: "private",
        source: "custom",
        exercises: [],
        segments: []
      }
    };
    renderTemplatesPanel();
  });

  panel.querySelectorAll("[data-tpl-start]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tpl = getTemplates().find((t) => t.id === btn.dataset.tplStart);
      if (!tpl) return;
      activeWorkout = createEmptyWorkout(tpl.sportType, tpl);
      switchFitnessSubtab("log");
    });
  });

  panel.querySelectorAll("[data-tpl-pin]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const list = getTemplates().map((t) =>
        t.id === btn.dataset.tplPin ? { ...t, isPinned: !t.isPinned } : t
      );
      saveTemplates(list);
      renderTemplatesPanel();
    });
  });

  panel.querySelectorAll("[data-tpl-vis]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const list = getTemplates().map((t) =>
        t.id === btn.dataset.tplVis
          ? { ...t, visibility: t.visibility === "friends" ? "private" : "friends" }
          : t
      );
      saveTemplates(list);
      publishRoutine(list.find((template) => template.id === btn.dataset.tplVis));
      renderTemplatesPanel();
    });
  });

  panel.querySelectorAll("[data-tpl-edit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tpl = getTemplates().find((t) => t.id === btn.dataset.tplEdit);
      if (!tpl) return;
      editingTemplateId = tpl.id;
      modalState = { type: "template-editor", draft: structuredClone(tpl) };
      renderTemplatesPanel();
    });
  });

  panel.querySelectorAll("[data-tpl-delete]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const removed = getTemplates().find((template) => template.id === btn.dataset.tplDelete);
      const list = getTemplates().filter((t) => t.id !== btn.dataset.tplDelete);
      saveTemplates(list);
      if (removed) publishRoutine({ ...removed, visibility: "private" });
      renderTemplatesPanel();
    });
  });

  panel.querySelectorAll("[data-close-tpl-modal]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target === el) {
        modalState = null;
        editingTemplateId = null;
        renderTemplatesPanel();
      }
    });
  });

  panel.querySelector("[data-save-tpl]")?.addEventListener("click", () => {
    const title = panel.querySelector("#empFitTplTitle")?.value.trim() || "Nieuw schema";
    const sportType = panel.querySelector("#empFitTplSport")?.value || "weight_training";
    const visibility = panel.querySelector("#empFitTplVis")?.value || "private";
    const isStrength = sportType === "weight_training" || sportType === "crossfit_hyrox";

    const existing = getTemplates();
    const draft = modalState.draft;
    const savedDoc = {
      ...draft,
      title,
      sportType,
      visibility,
      exercises: isStrength ? (Array.isArray(draft.exercises) ? draft.exercises : []) : [],
      updatedAt: new Date().toISOString()
    };

    const nextList = editingTemplateId
      ? existing.map((t) => (t.id === editingTemplateId ? savedDoc : t))
      : [savedDoc, ...existing];

    saveTemplates(nextList);
    publishRoutine(savedDoc);
    modalState = null;
    editingTemplateId = null;
    renderTemplatesPanel();
  });
}

window.initFitnessView = initFitnessView;
window.switchFitnessSubtab = switchFitnessSubtab;
window.empFitnessDebug = {
  sportsCount: FITNESS_SPORTS.length,
  defaultPinned: DEFAULT_PINNED_SPORTS
};

document.addEventListener("DOMContentLoaded", () => {
  if (!document.getElementById("empFitnessView")?.classList.contains("hidden")) {
    initFitnessView();
  }
});