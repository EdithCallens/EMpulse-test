// ==================== EXERCISE TEMPLATES, CATEGORIES & CALORIE/PR METADATA ====================
// Single Source of Truth aligned with sportapp_master_requirements_v1.xlsx (SPORT-001 to SPORT-022)
// Backward-compatible with existing [name, category, type] tuple readers via DEFAULT_EXERCISES_CATALOG

export const EXERCISE_CATEGORIES = [
  "Legs & Glutes",
  "Back",
  "Chest",
  "Shoulders",
  "Shoulders & Rear Delts",
  "Biceps",
  "Triceps",
  "Core",
  "Core / Functional",
  "Bodyweight",
  "Cardio"
];

export const EXERCISE_TYPES = [
  "Compound",
  "Isolation",
  "Bodyweight",
  "Functional",
  "Cardio"
];

export const LOAD_MODE_LABELS = {
  barbell_total: { nl: "Totaal gewicht (incl. halterstang)", en: "Total barbell load" },
  per_dumbbell: { nl: "Per dumbbell", en: "Per dumbbell" },
  machine: { nl: "Machine / kabelgewicht", en: "Machine / cable load" },
  per_hand: { nl: "Per hand", en: "Per hand" },
  added_weight: { nl: "Extra toegevoegd gewicht", en: "Added weight" },
  assistance: { nl: "Ondersteuning (kg / band)", en: "Assistance (kg / band)" },
  bodyweight: { nl: "Lichaamsgewicht (impliciet)", en: "Bodyweight (implicit)" },
  none: { nl: "Geen extern gewicht", en: "No external load" }
};

export function normalizeExerciseCategory(cat) {
  if (!cat) return "Core / Functional";
  const s = String(cat).trim();
  const lower = s.toLowerCase();
  if (lower === "legs" || lower === "glutes" || lower === "legs & glutes" || lower === "benen") return "Legs & Glutes";
  if (lower === "back" || lower === "rug") return "Back";
  if (lower === "chest" || lower === "borst") return "Chest";
  if (lower === "shoulders" || lower === "schouders") return "Shoulders";
  if (lower === "shoulders & rear delts" || lower === "rear delts") return "Shoulders & Rear Delts";
  if (lower === "biceps") return "Biceps";
  if (lower === "triceps") return "Triceps";
  if (lower === "core" || lower === "abs" || lower === "buik") return "Core";
  if (lower === "core / functional" || lower === "functional") return "Core / Functional";
  if (lower === "bodyweight") return "Bodyweight";
  if (lower === "cardio") return "Cardio";
  return s;
}

export function normalizeExerciseType(tp) {
  if (!tp) return "Compound";
  const s = String(tp).trim();
  const lower = s.toLowerCase();
  if (lower === "compound") return "Compound";
  if (lower === "isolation" || lower === "isolatie") return "Isolation";
  if (lower === "bodyweight") return "Bodyweight";
  if (lower === "functional" || lower === "functioneel") return "Functional";
  if (lower === "cardio") return "Cardio";
  return s;
}

const STRENGTH_PR_SUGGESTIONS = ["max_weight", "max_reps", "estimated_1rm", "total_volume"];
const BODYWEIGHT_REPS_PR_SUGGESTIONS = ["max_reps_set", "total_reps"];
const CARRY_PR_SUGGESTIONS = ["heaviest_load", "longest_distance", "fastest_time"];
const DISTANCE_CARDIO_PR_SUGGESTIONS = ["fastest_time", "longest_distance", "longest_duration"];

/**
 * Detailed exercise templates (49 master requirements exercises + extended catalog).
 * Fields:
 * - name: canonical exercise name
 * - category: normalized category
 * - type: Compound | Isolation | Bodyweight | Functional | Cardio
 * - registrationMethod: "strength_sets" | "timed_sets" | "timed_or_distance_sets" | "carry_sets" | "unilateral_carry_sets" | "cardio" | "dance"
 * - standardFields: fields shown immediately by default (SPORT-001)
 * - extraFields: optional fields placed under expandable 'Extra details' (SPORT-001)
 * - loadMode: barbell_total | per_dumbbell | machine | per_hand | added_weight | assistance | bodyweight | none
 * - unilateral: boolean (supports Left / Right / Both)
 * - supportsIntervals: boolean (for applicable cardio exercises)
 * - distanceUnit: "km" | "m" (for cardio / carry exercises)
 * - kcalPerHour70kg: indicative kcal/hour for a 70 kg reference adult (SPORT-019)
 * - danceRates70kg: { low: 250, moderate: 370, high: 500 } (SPORT-021)
 * - suggestedPrMetrics: suggested PR metrics (never auto-activated; user selects manually - SPORT-009)
 * - logicNote: concise guidance displayed in the workout modal
 */
export const EXERCISE_TEMPLATES = [
  // ==================== LEGS & GLUTES ====================
  {
    name: "Deadlift",
    category: "Legs & Glutes",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "tempo", "notes"],
    loadMode: "barbell_total",
    unilateral: false,
    kcalPerHour70kg: 300,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Gewicht is inclusief halterstang; elke set heeft eigen reps en belasting."
  },
  {
    name: "Squat (Barbell)",
    category: "Legs & Glutes",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "tempo", "notes"],
    loadMode: "barbell_total",
    unilateral: false,
    kcalPerHour70kg: 310,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Gewicht is inclusief halterstang."
  },
  {
    name: "Romanian Deadlift (RDL)",
    category: "Legs & Glutes",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "tempo", "notes"],
    loadMode: "barbell_total",
    unilateral: false,
    kcalPerHour70kg: 290,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Noteer totaalgewicht inclusief stang (of per dumbbell indien met dumbbells)."
  },
  {
    name: "Bulgarian Split Squat",
    category: "Legs & Glutes",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["side", "leftRightReps", "rpe", "restTime", "notes"],
    loadMode: "per_dumbbell",
    unilateral: true,
    kcalPerHour70kg: 290,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Reps zijn per been; noteer gewicht per dumbbell."
  },
  {
    name: "Leg Press",
    category: "Legs & Glutes",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "footPosition", "notes"],
    loadMode: "machine",
    unilateral: false,
    kcalPerHour70kg: 280,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Machinebelasting zoals weergegeven op het toestel."
  },
  {
    name: "Hip Thrust",
    category: "Legs & Glutes",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "pauseAtTop", "notes"],
    loadMode: "barbell_total",
    unilateral: false,
    kcalPerHour70kg: 280,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Noteer totale externe belasting (stang of machine)."
  },
  {
    name: "Zercher Bench Squat",
    category: "Legs & Glutes",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "notes"],
    loadMode: "barbell_total",
    unilateral: false,
    kcalPerHour70kg: 320,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Gewicht is inclusief halterstang."
  },
  {
    name: "Leg Extension",
    category: "Legs & Glutes",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "notes"],
    loadMode: "machine",
    unilateral: false,
    kcalPerHour70kg: 240,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Machinebelasting."
  },
  {
    name: "Seated Leg Curl",
    category: "Legs & Glutes",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "notes"],
    loadMode: "machine",
    unilateral: false,
    kcalPerHour70kg: 240,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Machinebelasting."
  },
  {
    name: "Lying Leg Curl",
    category: "Legs & Glutes",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "notes"],
    loadMode: "machine",
    unilateral: false,
    kcalPerHour70kg: 240,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Machinebelasting."
  },
  {
    name: "Hip Adduction",
    category: "Legs & Glutes",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "notes"],
    loadMode: "machine",
    unilateral: false,
    kcalPerHour70kg: 220,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Machinebelasting."
  },
  {
    name: "Hip Abduction",
    category: "Legs & Glutes",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "notes"],
    loadMode: "machine",
    unilateral: false,
    kcalPerHour70kg: 220,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Machinebelasting."
  },
  {
    name: "Calf Raises",
    category: "Legs & Glutes",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "equipment", "notes"],
    loadMode: "machine",
    unilateral: false,
    kcalPerHour70kg: 250,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Noteer toestel/uitvoering (machine, halter of dumbbells) bij Extra details."
  },

  // ==================== BACK ====================
  {
    name: "Band-Assisted Pull-Ups",
    category: "Back",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "assistance"],
    extraFields: ["rpe", "restTime", "bandDescription", "notes"],
    loadMode: "assistance",
    unilateral: false,
    kcalPerHour70kg: 300,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Ondersteuning (kg of weerstandsband) is geen toegevoegd gewicht; minder ondersteuning = sterker."
  },
  {
    name: "Chin-Ups",
    category: "Back",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps"],
    extraFields: ["addedWeight", "assistance", "rpe", "restTime", "notes"],
    loadMode: "bodyweight",
    unilateral: false,
    kcalPerHour70kg: 320,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Lichaamsgewicht is impliciet; vul extra gewicht of ondersteuning alleen in indien van toepassing."
  },
  {
    name: "Pull-ups",
    category: "Back",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps"],
    extraFields: ["addedWeight", "assistance", "rpe", "restTime", "notes"],
    loadMode: "bodyweight",
    unilateral: false,
    kcalPerHour70kg: 320,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Lichaamsgewicht is impliciet; vul extra gewicht of ondersteuning optioneel in."
  },
  {
    name: "Lat Pulldown",
    category: "Back",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "attachment", "notes"],
    loadMode: "machine",
    unilateral: false,
    kcalPerHour70kg: 260,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Machine-/kabelbelasting."
  },
  {
    name: "Close-Grip Lat Pulldown",
    category: "Back",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "notes"],
    loadMode: "machine",
    unilateral: false,
    kcalPerHour70kg: 260,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Machinebelasting."
  },
  {
    name: "Seated Cable Row",
    category: "Back",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "attachment", "notes"],
    loadMode: "machine",
    unilateral: false,
    kcalPerHour70kg: 260,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Machine-/kabelbelasting."
  },
  {
    name: "Barbell Row",
    category: "Back",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "tempo", "notes"],
    loadMode: "barbell_total",
    unilateral: false,
    kcalPerHour70kg: 280,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Totaalgewicht inclusief halterstang."
  },
  {
    name: "Single-Arm Dumbbell Row",
    category: "Back",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["side", "leftRightReps", "rpe", "restTime", "notes"],
    loadMode: "per_dumbbell",
    unilateral: true,
    kcalPerHour70kg: 270,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Reps zijn per arm; gewicht is per dumbbell."
  },
  {
    name: "Lat Pullover",
    category: "Back",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "equipment", "notes"],
    loadMode: "machine",
    unilateral: false,
    kcalPerHour70kg: 250,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Kabel of dumbbell; noteer uitvoering bij Extra details."
  },
  {
    name: "Gorilla Rows",
    category: "Back",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "leftRightReps", "notes"],
    loadMode: "per_dumbbell",
    unilateral: true,
    kcalPerHour70kg: 300,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Reps zijn per zijde; gewicht is per dumbbell (niet optellen)."
  },

  // ==================== SHOULDERS & REAR DELTS ====================
  {
    name: "Face Pulls",
    category: "Shoulders & Rear Delts",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "attachment", "notes"],
    loadMode: "machine",
    unilateral: false,
    kcalPerHour70kg: 230,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Kabel-/machinebelasting."
  },
  {
    name: "Rear Delt Fly",
    category: "Shoulders & Rear Delts",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "equipment", "side", "notes"],
    loadMode: "per_dumbbell",
    unilateral: true,
    kcalPerHour70kg: 230,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Dumbbell (gewicht per dumbbell) of machine."
  },
  {
    name: "Lateral Raises",
    category: "Shoulders",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "leftRightLoad", "notes"],
    loadMode: "per_dumbbell",
    unilateral: false,
    kcalPerHour70kg: 240,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Gewicht per dumbbell (of machinebelasting)."
  },
  {
    name: "Dumbbell Shoulder Press",
    category: "Shoulders",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "leftRightLoad", "notes"],
    loadMode: "per_dumbbell",
    unilateral: false,
    kcalPerHour70kg: 280,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Gewicht is per dumbbell, niet gecombineerd."
  },
  {
    name: "Machine Shoulder Press",
    category: "Shoulders",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "notes"],
    loadMode: "machine",
    unilateral: false,
    kcalPerHour70kg: 260,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Machinebelasting."
  },
  {
    name: "Overhead Press (Barbell)",
    category: "Shoulders",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "tempo", "notes"],
    loadMode: "barbell_total",
    unilateral: false,
    kcalPerHour70kg: 280,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Totaalgewicht inclusief halterstang."
  },
  {
    name: "EZ-Bar Upright Row",
    category: "Shoulders",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "notes"],
    loadMode: "barbell_total",
    unilateral: false,
    kcalPerHour70kg: 270,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Noteer totaalgewicht inclusief EZ-stang."
  },

  // ==================== CHEST ====================
  {
    name: "Supine Bench Press",
    category: "Chest",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "tempo", "notes"],
    loadMode: "barbell_total",
    unilateral: false,
    kcalPerHour70kg: 300,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Gewicht is inclusief halterstang."
  },
  {
    name: "Barbell Bench Press",
    category: "Chest",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "tempo", "notes"],
    loadMode: "barbell_total",
    unilateral: false,
    kcalPerHour70kg: 300,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Gewicht is inclusief halterstang."
  },
  {
    name: "Dumbbell Bench Press",
    category: "Chest",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "leftRightLoad", "notes"],
    loadMode: "per_dumbbell",
    unilateral: false,
    kcalPerHour70kg: 290,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Gewicht is per dumbbell, niet gecombineerd."
  },
  {
    name: "Incline Dumbbell Bench Press",
    category: "Chest",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["benchAngle", "rpe", "restTime", "leftRightLoad", "notes"],
    loadMode: "per_dumbbell",
    unilateral: false,
    kcalPerHour70kg: 300,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Gewicht is per dumbbell; bankhoek is optioneel onder Extra details."
  },
  {
    name: "Chest Fly",
    category: "Chest",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "equipment", "notes"],
    loadMode: "per_dumbbell",
    unilateral: false,
    kcalPerHour70kg: 240,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Per dumbbell of machinebelasting."
  },

  // ==================== BICEPS ====================
  {
    name: "Dumbbell Bicep Curls",
    category: "Biceps",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["side", "leftRightReps", "rpe", "restTime", "notes"],
    loadMode: "per_dumbbell",
    unilateral: true,
    kcalPerHour70kg: 240,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Gewicht is per dumbbell; noteer reps per arm."
  },
  {
    name: "Hammer Curl",
    category: "Biceps",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["side", "leftRightReps", "rpe", "restTime", "notes"],
    loadMode: "per_dumbbell",
    unilateral: true,
    kcalPerHour70kg: 240,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Gewicht is per dumbbell; noteer reps per arm."
  },
  {
    name: "Bicep Curl Machine",
    category: "Biceps",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "notes"],
    loadMode: "machine",
    unilateral: false,
    kcalPerHour70kg: 230,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Machinebelasting."
  },
  {
    name: "Barbell Bicep Curls",
    category: "Biceps",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "notes"],
    loadMode: "barbell_total",
    unilateral: false,
    kcalPerHour70kg: 250,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Totaalgewicht inclusief stang."
  },

  // ==================== TRICEPS ====================
  {
    name: "Tricep Dips",
    category: "Triceps",
    type: "Compound",
    registrationMethod: "strength_sets",
    standardFields: ["reps"],
    extraFields: ["assistance", "addedWeight", "rpe", "restTime", "notes"],
    loadMode: "bodyweight",
    unilateral: false,
    kcalPerHour70kg: 300,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Lichaamsgewicht is impliciet; ondersteuning of extra gewicht is optioneel."
  },
  {
    name: "Tricep Rope Pushdown",
    category: "Triceps",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "notes"],
    loadMode: "machine",
    unilateral: false,
    kcalPerHour70kg: 230,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Kabelbelasting."
  },
  {
    name: "Triceps Bar Pushdown",
    category: "Triceps",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "notes"],
    loadMode: "machine",
    unilateral: false,
    kcalPerHour70kg: 230,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Kabelbelasting."
  },
  {
    name: "Single-Arm Cable Pushdown",
    category: "Triceps",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["side", "leftRightReps", "rpe", "restTime", "notes"],
    loadMode: "machine",
    unilateral: true,
    kcalPerHour70kg: 220,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Reps zijn per zijde; links/rechts afzonderlijk te loggen zonder stilzwijgend te verdubbelen."
  },
  {
    name: "Overhead Tricep Extension",
    category: "Triceps",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["equipment", "rpe", "restTime", "notes"],
    loadMode: "machine",
    unilateral: false,
    kcalPerHour70kg: 230,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Kabel- of dumbbellbelasting."
  },
  {
    name: "Skullcrushers",
    category: "Triceps",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "tempo", "notes"],
    loadMode: "barbell_total",
    unilateral: false,
    kcalPerHour70kg: 240,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Totaalgewicht inclusief EZ-stang of halter."
  },

  // ==================== CORE & FUNCTIONAL ====================
  {
    name: "Plank",
    category: "Core",
    type: "Bodyweight",
    registrationMethod: "timed_sets",
    standardFields: ["durationSec"],
    extraFields: ["addedWeight", "variation", "restTime", "notes"],
    loadMode: "bodyweight",
    unilateral: false,
    kcalPerHour70kg: 190,
    suggestedPrMetrics: ["longest_hold", "total_hold_time"],
    logicNote: "Elke set registreert de hold-duur in seconden; geen herhalingenveld."
  },
  {
    name: "Sit-Ups",
    category: "Core",
    type: "Bodyweight",
    registrationMethod: "strength_sets",
    standardFields: ["reps"],
    extraFields: ["durationSec", "addedWeight", "restTime", "notes"],
    loadMode: "bodyweight",
    unilateral: false,
    kcalPerHour70kg: 260,
    suggestedPrMetrics: BODYWEIGHT_REPS_PR_SUGGESTIONS,
    logicNote: "Reps per set; duur optioneel voor getimede sets."
  },
  {
    name: "Russian Twists",
    category: "Core",
    type: "Bodyweight",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["durationSec", "restTime", "notes"],
    loadMode: "added_weight",
    unilateral: false,
    kcalPerHour70kg: 240,
    suggestedPrMetrics: BODYWEIGHT_REPS_PR_SUGGESTIONS,
    logicNote: "Gewicht is optioneel (0 kg bij enkel lichaamsgewicht)."
  },
  {
    name: "Dead Bugs",
    category: "Core",
    type: "Bodyweight",
    registrationMethod: "strength_sets",
    standardFields: ["reps"],
    extraFields: ["durationSec", "variation", "leftRightReps", "restTime", "notes"],
    loadMode: "bodyweight",
    unilateral: true,
    kcalPerHour70kg: 180,
    suggestedPrMetrics: BODYWEIGHT_REPS_PR_SUGGESTIONS,
    logicNote: "Reps per zijde voorkomt verwarring."
  },
  {
    name: "Ab Wheel Rollout",
    category: "Core",
    type: "Bodyweight",
    registrationMethod: "strength_sets",
    standardFields: ["reps"],
    extraFields: ["variation", "rpe", "restTime", "notes"],
    loadMode: "bodyweight",
    unilateral: false,
    kcalPerHour70kg: 240,
    suggestedPrMetrics: BODYWEIGHT_REPS_PR_SUGGESTIONS,
    logicNote: "Reps per set."
  },
  {
    name: "Cable Crunch",
    category: "Core",
    type: "Isolation",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "notes"],
    loadMode: "machine",
    unilateral: false,
    kcalPerHour70kg: 230,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Kabelbelasting."
  },
  {
    name: "Hanging Leg Raises",
    category: "Core",
    type: "Bodyweight",
    registrationMethod: "strength_sets",
    standardFields: ["reps"],
    extraFields: ["addedWeight", "variation", "restTime", "notes"],
    loadMode: "bodyweight",
    unilateral: false,
    kcalPerHour70kg: 250,
    suggestedPrMetrics: BODYWEIGHT_REPS_PR_SUGGESTIONS,
    logicNote: "Lichaamsgewicht is impliciet."
  },
  {
    name: "Bear Walk (Bear Crawl)",
    category: "Core / Functional",
    type: "Bodyweight",
    registrationMethod: "timed_or_distance_sets",
    standardFields: ["durationSec", "distanceM"],
    extraFields: ["rounds", "workRestIntervals", "direction", "notes"],
    loadMode: "bodyweight",
    unilateral: false,
    distanceUnit: "m",
    kcalPerHour70kg: 330,
    suggestedPrMetrics: CARRY_PR_SUGGESTIONS,
    logicNote: "Vul duur (sec) en/of afstand (meter) in per set of ronde."
  },
  {
    name: "Farmer's Carry",
    category: "Core / Functional",
    type: "Functional",
    registrationMethod: "carry_sets",
    standardFields: ["weight", "distanceM"],
    extraFields: ["durationSec", "restTime", "notes"],
    loadMode: "per_hand",
    unilateral: false,
    distanceUnit: "m",
    kcalPerHour70kg: 360,
    suggestedPrMetrics: CARRY_PR_SUGGESTIONS,
    logicNote: "Gewicht is per hand; tel linker- en rechtergewicht niet bij elkaar op."
  },
  {
    name: "Suitcase Carry",
    category: "Core / Functional",
    type: "Functional",
    registrationMethod: "unilateral_carry_sets",
    standardFields: ["weight", "distanceM", "side"],
    extraFields: ["durationSec", "restTime", "notes"],
    loadMode: "per_hand",
    unilateral: true,
    distanceUnit: "m",
    kcalPerHour70kg: 330,
    suggestedPrMetrics: CARRY_PR_SUGGESTIONS,
    logicNote: "Unilaterale carry; log linker- en rechterzijde afzonderlijk."
  },
  {
    name: "Single-Arm Cable Plank Row",
    category: "Core",
    type: "Functional",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["side", "restTime", "durationSec", "notes"],
    loadMode: "machine",
    unilateral: true,
    kcalPerHour70kg: 300,
    suggestedPrMetrics: ["best_duration", "best_distance", "max_weight"],
    logicNote: "Reps per zijde; ondersteunt links/rechts afzonderlijk."
  },
  {
    name: "Standing Cable Rotation / Rotational Cable Push",
    category: "Core",
    type: "Functional",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["side", "restTime", "notes"],
    loadMode: "machine",
    unilateral: true,
    kcalPerHour70kg: 260,
    suggestedPrMetrics: ["best_duration", "best_distance", "max_weight"],
    logicNote: "Reps per zijde; ondersteunt links/rechts afzonderlijk."
  },
  {
    name: "Kettlebell Swings",
    category: "Core / Functional",
    type: "Functional",
    registrationMethod: "strength_sets",
    standardFields: ["reps", "weight"],
    extraFields: ["rpe", "restTime", "notes"],
    loadMode: "per_hand",
    unilateral: false,
    kcalPerHour70kg: 380,
    suggestedPrMetrics: STRENGTH_PR_SUGGESTIONS,
    logicNote: "Noteer kettlebellgewicht en reps per set."
  },

  // ==================== BODYWEIGHT ====================
  {
    name: "Push-Ups",
    category: "Bodyweight",
    type: "Bodyweight",
    registrationMethod: "strength_sets",
    standardFields: ["reps"],
    extraFields: ["addedWeight", "variation", "restTime", "notes"],
    loadMode: "bodyweight",
    unilateral: false,
    kcalPerHour70kg: 300,
    suggestedPrMetrics: BODYWEIGHT_REPS_PR_SUGGESTIONS,
    logicNote: "Lichaamsgewicht is impliciet; noteer variatie (standaard/incline/decline/knieën) bij Extra details."
  },
  {
    name: "Burpees",
    category: "Bodyweight",
    type: "Bodyweight",
    registrationMethod: "strength_sets",
    standardFields: ["reps"],
    extraFields: ["durationSec", "restTime", "notes"],
    loadMode: "bodyweight",
    unilateral: false,
    kcalPerHour70kg: 480,
    suggestedPrMetrics: BODYWEIGHT_REPS_PR_SUGGESTIONS,
    logicNote: "Lichaamsgewicht is impliciet."
  },

  // ==================== CARDIO ====================
  {
    name: "Running",
    category: "Cardio",
    type: "Cardio",
    registrationMethod: "cardio",
    standardFields: ["durationMin", "distanceKm"],
    extraFields: ["inclinePct", "intervals", "notes"],
    loadMode: "none",
    unilateral: false,
    supportsIntervals: true,
    distanceUnit: "km",
    kcalPerHour70kg: 590,
    suggestedPrMetrics: DISTANCE_CARDIO_PR_SUGGESTIONS,
    logicNote: "Gemiddelde snelheid (km/u) en tempo (min/km) worden automatisch berekend."
  },
  {
    name: "Walking",
    category: "Cardio",
    type: "Cardio",
    registrationMethod: "cardio",
    standardFields: ["durationMin", "distanceKm"],
    extraFields: ["inclinePct", "steps", "walkingType", "notes"],
    loadMode: "none",
    unilateral: false,
    supportsIntervals: false,
    distanceUnit: "km",
    kcalPerHour70kg: 260,
    suggestedPrMetrics: ["longest_distance", "longest_duration", "most_steps"],
    logicNote: "Gemiddelde snelheid en tempo worden automatisch berekend; stappen zijn optioneel."
  },
  {
    name: "Incline Treadmill Walk (12-3-30)",
    category: "Cardio",
    type: "Cardio",
    registrationMethod: "cardio",
    standardFields: ["durationMin", "distanceKm"],
    extraFields: ["inclinePct", "steps", "notes"],
    loadMode: "none",
    unilateral: false,
    supportsIntervals: false,
    distanceUnit: "km",
    kcalPerHour70kg: 380,
    suggestedPrMetrics: ["longest_distance", "longest_duration", "most_steps"],
    logicNote: "Vul helling (%) optioneel in onder Extra details."
  },
  {
    name: "Stairclimber",
    category: "Cardio",
    type: "Cardio",
    registrationMethod: "cardio",
    standardFields: ["durationMin", "steps"],
    extraFields: ["level", "floors", "intervals", "notes"],
    loadMode: "none",
    unilateral: false,
    supportsIntervals: true,
    kcalPerHour70kg: 620,
    suggestedPrMetrics: ["most_steps", "longest_duration", "highest_level"],
    logicNote: "Stappen/min wordt automatisch berekend indien stappen ingevuld zijn."
  },
  {
    name: "Rowing",
    category: "Cardio",
    type: "Cardio",
    registrationMethod: "cardio",
    standardFields: ["durationMin", "distanceM"],
    extraFields: ["resistanceLevel", "intervals", "notes"],
    loadMode: "none",
    unilateral: false,
    supportsIntervals: true,
    distanceUnit: "m",
    kcalPerHour70kg: 500,
    suggestedPrMetrics: DISTANCE_CARDIO_PR_SUGGESTIONS,
    logicNote: "Gemiddeld tempo per 500m wordt automatisch berekend; watt of slagfrequentie niet vereist."
  },
  {
    name: "Cycling",
    category: "Cardio",
    type: "Cardio",
    registrationMethod: "cardio",
    standardFields: ["durationMin", "distanceKm"],
    extraFields: ["resistanceLevel", "inclinePct", "intervals", "notes"],
    loadMode: "none",
    unilateral: false,
    supportsIntervals: true,
    distanceUnit: "km",
    kcalPerHour70kg: 490,
    suggestedPrMetrics: DISTANCE_CARDIO_PR_SUGGESTIONS,
    logicNote: "Gemiddelde snelheid wordt automatisch berekend uit duur en afstand."
  },
  {
    name: "Dancing",
    category: "Cardio",
    type: "Cardio",
    registrationMethod: "dance",
    standardFields: ["durationMin", "intensity"],
    extraFields: ["danceStyle", "notes"],
    loadMode: "none",
    unilateral: false,
    supportsIntervals: false,
    kcalPerHour70kg: 370,
    danceRates70kg: { low: 250, moderate: 370, high: 500 },
    suggestedPrMetrics: ["longest_duration", "highest_intensity_duration"],
    logicNote: "Kies intensiteit (Low ~250, Moderate ~370, High ~500 kcal/u bij 70 kg) voor de automatische kcal-schatting."
  },
  {
    name: "Elliptical Cross-Trainer",
    category: "Cardio",
    type: "Cardio",
    registrationMethod: "cardio",
    standardFields: ["durationMin", "distanceKm"],
    extraFields: ["resistanceLevel", "intervals", "notes"],
    loadMode: "none",
    unilateral: false,
    supportsIntervals: true,
    distanceUnit: "km",
    kcalPerHour70kg: 460,
    suggestedPrMetrics: DISTANCE_CARDIO_PR_SUGGESTIONS,
    logicNote: "Duur en optioneel afstand of weerstandsniveau."
  },
  {
    name: "Battle Ropes",
    category: "Cardio",
    type: "Cardio",
    registrationMethod: "cardio",
    standardFields: ["durationMin"],
    extraFields: ["intervals", "notes"],
    loadMode: "none",
    unilateral: false,
    supportsIntervals: true,
    kcalPerHour70kg: 560,
    suggestedPrMetrics: ["longest_duration"],
    logicNote: "Gebruik optioneel intervalsegmenten onder Extra details voor werk-/rustrondes."
  },
  {
    name: "HIIT Sprints",
    category: "Cardio",
    type: "Cardio",
    registrationMethod: "cardio",
    standardFields: ["durationMin", "distanceKm"],
    extraFields: ["intervals", "notes"],
    loadMode: "none",
    unilateral: false,
    supportsIntervals: true,
    distanceUnit: "km",
    kcalPerHour70kg: 680,
    suggestedPrMetrics: DISTANCE_CARDIO_PR_SUGGESTIONS,
    logicNote: "Ondersteunt intervalsegmenten met werk- en hersteltijd."
  },
  {
    name: "Jump Rope",
    category: "Cardio",
    type: "Cardio",
    registrationMethod: "cardio",
    standardFields: ["durationMin"],
    extraFields: ["steps", "intervals", "notes"],
    loadMode: "none",
    unilateral: false,
    supportsIntervals: true,
    kcalPerHour70kg: 640,
    suggestedPrMetrics: ["longest_duration", "most_steps"],
    logicNote: "Duur in minuten; sprongen/stappen en intervallen optioneel."
  }
];

// Map by lowercase name for O(1) lookup
export const EXERCISE_TEMPLATES_MAP = new Map(
  EXERCISE_TEMPLATES.map(tpl => [tpl.name.toLowerCase(), tpl])
);

// Backward-compatible [name, category, type] catalog sorted alphabetically
export const DEFAULT_EXERCISES_CATALOG = [...EXERCISE_TEMPLATES]
  .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }))
  .map(tpl => [tpl.name, tpl.category, tpl.type]);

/**
 * Returns full template metadata for any exercise (catalog or custom).
 */
export function getExerciseTemplate(exerciseName, fallbackCategory = "Core / Functional", fallbackType = "Compound") {
  const key = String(exerciseName || "").trim().toLowerCase();
  if (key && EXERCISE_TEMPLATES_MAP.has(key)) {
    return { ...EXERCISE_TEMPLATES_MAP.get(key) };
  }

  const normType = normalizeExerciseType(fallbackType);
  const normCat = normalizeExerciseCategory(fallbackCategory);
  const isCardio = normType === "Cardio" || normCat === "Cardio";
  const isBodyweight = normType === "Bodyweight" || normCat === "Bodyweight";

  return {
    name: String(exerciseName || "").trim(),
    category: normCat,
    type: normType,
    registrationMethod: isCardio ? "cardio" : "strength_sets",
    standardFields: isCardio ? ["durationMin", "distanceKm"] : (isBodyweight ? ["reps"] : ["reps", "weight"]),
    extraFields: isCardio ? ["intervals", "notes"] : (isBodyweight ? ["addedWeight", "rpe", "restTime", "notes"] : ["rpe", "restTime", "notes"]),
    loadMode: isCardio ? "none" : (isBodyweight ? "bodyweight" : "machine"),
    unilateral: false,
    supportsIntervals: isCardio,
    distanceUnit: "km",
    kcalPerHour70kg: isCardio ? 480 : (isBodyweight ? 260 : 260),
    suggestedPrMetrics: isCardio ? DISTANCE_CARDIO_PR_SUGGESTIONS : STRENGTH_PR_SUGGESTIONS,
    logicNote: ""
  };
}

/**
 * Automatic calorie estimation (SPORT-017, SPORT-020, SPORT-021, SPORT-022):
 * Formula: indicative kcal/hour * (activeMinutes / 60) * (profileWeightKg / 70)
 */
export function estimateWorkoutCalories({
  template,
  activeMinutes = 0,
  profileWeightKg = 70,
  danceIntensity = "moderate"
}) {
  const mins = Math.max(0, Number(activeMinutes || 0));
  if (mins <= 0) return 0;

  const weight = Number(profileWeightKg) > 0 ? Number(profileWeightKg) : 70;
  let rate70kg = Number(template?.kcalPerHour70kg || 260);

  if (template?.registrationMethod === "dance" && template?.danceRates70kg) {
    const levelKey = String(danceIntensity || "moderate").toLowerCase();
    rate70kg = Number(template.danceRates70kg[levelKey] || template.danceRates70kg.moderate || 370);
  }

  const rawKcal = rate70kg * (mins / 60) * (weight / 70);
  return Math.round(rawKcal);
}
