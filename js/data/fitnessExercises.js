// js/data/fitnessExercises.js
import {
  EXERCISE_TEMPLATES as LEGACY_TEMPLATES,
  EXERCISE_CATEGORIES,
  EXERCISE_TYPES,
  LOAD_MODE_LABELS,
  DEFAULT_EXERCISES_CATALOG,
  getExerciseTemplate as getLegacyExerciseTemplate,
  estimateWorkoutCalories
} from "./exercises.js";

export {
  EXERCISE_CATEGORIES,
  EXERCISE_TYPES,
  LOAD_MODE_LABELS,
  DEFAULT_EXERCISES_CATALOG,
  estimateWorkoutCalories
};

export const MUSCLE_GROUPS = [
  { code: "quads", nl: "Quads", en: "Quads" },
  { code: "hamstrings", nl: "Hamstrings", en: "Hamstrings" },
  { code: "glutes", nl: "Bilspieren", en: "Glutes" },
  { code: "calves", nl: "Kuiten", en: "Calves" },
  { code: "chest", nl: "Borst", en: "Chest" },
  { code: "lats", nl: "Lats / brede rug", en: "Lats" },
  { code: "upper_back", nl: "Bovenrug & traps", en: "Upper back" },
  { code: "lower_back", nl: "Onderrug", en: "Lower back" },
  { code: "front_delts", nl: "Voorste schouders", en: "Front delts" },
  { code: "side_delts", nl: "Zijdelingse schouders", en: "Side delts" },
  { code: "rear_delts", nl: "Achterste schouders", en: "Rear delts" },
  { code: "biceps", nl: "Biceps", en: "Biceps" },
  { code: "triceps", nl: "Triceps", en: "Triceps" },
  { code: "core", nl: "Core / buik", en: "Core" }
];

const CATEGORY_TO_MUSCLES = {
  "Legs & Glutes": { primary: "glutes", secondary: ["quads", "hamstrings"] },
  Back: { primary: "lats", secondary: ["upper_back", "biceps"] },
  Chest: { primary: "chest", secondary: ["front_delts", "triceps"] },
  Shoulders: { primary: "side_delts", secondary: ["front_delts", "triceps"] },
  "Shoulders & Rear Delts": { primary: "rear_delts", secondary: ["upper_back"] },
  Biceps: { primary: "biceps", secondary: ["core"] },
  Triceps: { primary: "triceps", secondary: ["front_delts"] },
  Core: { primary: "core", secondary: [] },
  "Core / Functional": { primary: "core", secondary: ["glutes", "upper_back"] },
  Bodyweight: { primary: "core", secondary: ["chest", "triceps"] },
  Cardio: { primary: "core", secondary: ["quads", "calves"] }
};

function slugifyExerciseId(name = "") {
  return `ex-${String(name).trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
}

function inferEquipment(tpl) {
  if (tpl.loadMode === "barbell_total") return "barbell";
  if (tpl.loadMode === "per_dumbbell" || tpl.loadMode === "per_hand") return "dumbbell";
  if (tpl.loadMode === "machine") return "cable_machine";
  if (tpl.loadMode === "assistance") return "bands";
  if (tpl.loadMode === "bodyweight" || tpl.loadMode === "none") return "bodyweight";
  return "custom";
}

export const FITNESS_EXERCISES = (Array.isArray(LEGACY_TEMPLATES) ? LEGACY_TEMPLATES : []).map((tpl) => {
  const fallbackMuscles = CATEGORY_TO_MUSCLES[tpl.category] || { primary: "core", secondary: [] };
  const muscleGroups = tpl.muscleGroups || fallbackMuscles;

  return {
    ...tpl,
    id: tpl.id || slugifyExerciseId(tpl.name),
    nameEn: tpl.nameEn || tpl.name,
    nameNl: tpl.nameNl || tpl.name,
    equipment: tpl.equipment || inferEquipment(tpl),
    muscleGroups,
    isBase: tpl.isBase ?? true,
    isCustom: false
  };
});

export function getExerciseMeta(nameOrId) {
  const needle = String(nameOrId || "").trim().toLowerCase();
  return (
    FITNESS_EXERCISES.find(
      (ex) => ex.id.toLowerCase() === needle || ex.name.toLowerCase() === needle
    ) || getLegacyExerciseTemplate(nameOrId)
  );
}