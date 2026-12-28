// js/data/fitnessSports.js

export const FITNESS_CATEGORIES = {
  strength: { code: "strength", labelNl: "Kracht", labelEn: "Strength" },
  cardio: { code: "cardio", labelNl: "Duur & Cardio", labelEn: "Cardio & Endurance" },
  water: { code: "water", labelNl: "Water", labelEn: "Water" },
  mind_body: { code: "mind_body", labelNl: "Mind-Body", labelEn: "Mind-Body" },
  racket: { code: "racket", labelNl: "Racket", labelEn: "Racket" },
  team: { code: "team", labelNl: "Team", labelEn: "Team" }
};

export const FITNESS_SPORTS = [
  {
    code: "weight_training",
    category: "strength",
    prCategory: "strength",
    labelNl: "Krachttraining",
    labelEn: "Weight Training",
    defaultPinned: true,
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 6.5v11M17.5 6.5v11M4 9v6M20 9v6M6.5 12h11"/></svg>`
  },
  {
    code: "run",
    category: "cardio",
    prCategory: "cardio",
    labelNl: "Hardlopen",
    labelEn: "Run",
    defaultPinned: true,
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="13" cy="5" r="2"/><path d="M4 17l4-2 2-4 4 1 3-3M10 15l2 3 4 2M9 9l-2 2"/></svg>`
  },
  {
    code: "walk",
    category: "cardio",
    prCategory: "cardio",
    labelNl: "Wandelen",
    labelEn: "Walk",
    defaultPinned: true,
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="5" r="2"/><path d="M9 20l2-6-2-3 4-2 3 4M11 14l4 6M10 9l-2 3"/></svg>`
  },
  {
    code: "hike",
    category: "cardio",
    prCategory: "cardio",
    labelNl: "Hiken / Bergwandelen",
    labelEn: "Hike",
    defaultPinned: false,
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 19l6-10 4 6 3-4 5 8H3z"/></svg>`
  },
  {
    code: "ride",
    category: "cardio",
    prCategory: "cardio",
    labelNl: "Fietsen",
    labelEn: "Ride",
    defaultPinned: true,
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6.5" cy="17.5" r="3.5"/><circle cx="17.5" cy="17.5" r="3.5"/><path d="M15 6h3l-2 4-4.5 7.5M6.5 17.5L10 10h6"/></svg>`
  },
  {
    code: "ebike_ride",
    category: "cardio",
    prCategory: "cardio",
    labelNl: "E-Bike / Speed Pedelec",
    labelEn: "E-Bike Ride",
    defaultPinned: false,
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6.5" cy="17.5" r="3.5"/><circle cx="17.5" cy="17.5" r="3.5"/><path d="M13 4l-3 6h4l-2 5"/></svg>`
  },
  {
    code: "mtb_ride",
    category: "cardio",
    prCategory: "cardio",
    labelNl: "Mountainbike",
    labelEn: "Mountain Bike Ride",
    defaultPinned: false,
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6.5" cy="17.5" r="3.5"/><circle cx="17.5" cy="17.5" r="3.5"/><path d="M3 12l4-4 3 3 4-5 7 6"/></svg>`
  },
  {
    code: "swim",
    category: "water",
    prCategory: "cardio",
    labelNl: "Zwemmen",
    labelEn: "Swim",
    defaultPinned: true,
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 16c2-2 4-2 6 0s4 2 6 0 4-2 6 0M2 20c2-2 4-2 6 0s4 2 6 0 4-2 6 0M7 11l4-3 3 3"/><circle cx="16" cy="6" r="1.5"/></svg>`
  },
  {
    code: "yoga",
    category: "mind_body",
    prCategory: "cardio",
    labelNl: "Yoga",
    labelEn: "Yoga",
    defaultPinned: false,
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="5" r="2"/><path d="M12 7v5M7 18c2-2 3-4 5-4s3 2 5 4M6 12h12"/></svg>`
  },
  {
    code: "pilates",
    category: "mind_body",
    prCategory: "cardio",
    labelNl: "Pilates",
    labelEn: "Pilates",
    defaultPinned: false,
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="6" r="2"/><path d="M5 17c3-4 11-4 14 0M8 11h8"/></svg>`
  },
  {
    code: "hiit",
    category: "cardio",
    prCategory: "cardio",
    labelNl: "HIIT / Cardio-interval",
    labelEn: "HIIT",
    defaultPinned: false,
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/></svg>`
  },
  {
    code: "padel",
    category: "racket",
    prCategory: "cardio",
    labelNl: "Padel",
    labelEn: "Padel",
    defaultPinned: false,
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="13" cy="9" r="5"/><path d="M9.5 13.5L5 19M12 8h.01M14.5 10h.01"/></svg>`
  },
  {
    code: "tennis",
    category: "racket",
    prCategory: "cardio",
    labelNl: "Tennis",
    labelEn: "Tennis",
    defaultPinned: false,
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M6.3 6.3c3 3 3 8.4 0 11.4M17.7 6.3c-3 3-3 8.4 0 11.4"/></svg>`
  },
  {
    code: "football",
    category: "team",
    prCategory: "cardio",
    labelNl: "Voetbal",
    labelEn: "Football / Soccer",
    defaultPinned: false,
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polygon points="12 7 15.5 9.5 14 13.5 10 13.5 8.5 9.5"/></svg>`
  },
  {
    code: "crossfit_hyrox",
    category: "strength",
    prCategory: "strength",
    labelNl: "CrossFit / Hybrid Racing",
    labelEn: "CrossFit / HYROX",
    defaultPinned: false,
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h16M7 7v10M17 7v10M9.5 9v6M14.5 9v6"/></svg>`
  }
];

export const DEFAULT_PINNED_SPORTS = FITNESS_SPORTS
  .filter((s) => s.defaultPinned)
  .map((s) => s.code);

export function getSportByCode(code) {
  return FITNESS_SPORTS.find((s) => s.code === code) || FITNESS_SPORTS[0];
}

export function getSportLabel(code, lang = "nl") {
  const sport = getSportByCode(code);
  return lang === "en" ? sport.labelEn : sport.labelNl;
}