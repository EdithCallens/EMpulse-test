export const DEFAULT_FEATURE_FLAGS = {
  v2027Shell: true,
  serverAiScanner: false,
  factsWeightSync: false,
  friendsChallenges: true,
  showFriendsFeed: false,
  adminModule: false
};

export const USER_ROLES = Object.freeze(["basic", "licensed", "testers", "admin"]);

export const ROLE_ENTITLEMENTS = Object.freeze({
  basic: {
    modules: ["pulse", "fitness", "fuel", "facts", "focus", "friends"],
    addons: [],
    betaFeatures: false,
    billingRequired: false,
    limits: {
      maxCustomProducts: 100,
      maxRoutines: 5,
      aiScanMonthly: 20
    }
  },
  licensed: {
    modules: ["pulse", "fitness", "fuel", "facts", "focus", "friends"],
    addons: ["serverAiScanner", "factsWeightSync"],
    betaFeatures: false,
    billingRequired: true,
    limits: {
      maxCustomProducts: 1000,
      maxRoutines: 50,
      aiScanMonthly: 250
    }
  },
  testers: {
    modules: ["pulse", "fitness", "fuel", "facts", "focus", "friends"],
    addons: ["serverAiScanner", "factsWeightSync", "v2027Shell"],
    betaFeatures: true,
    billingRequired: false,
    limits: {
      maxCustomProducts: 5000,
      maxRoutines: 999,
      aiScanMonthly: 1000
    }
  },
  admin: {
    modules: ["pulse", "fitness", "fuel", "facts", "focus", "friends", "admin"],
    addons: ["*"],
    betaFeatures: true,
    billingRequired: false,
    limits: {
      maxCustomProducts: Infinity,
      maxRoutines: Infinity,
      aiScanMonthly: Infinity
    }
  }
});

export function normalizeUserRole(rawRole) {
  const role = String(rawRole || "").toLowerCase().trim();
  return USER_ROLES.includes(role) ? role : "basic";
}

export function getCurrentUserRole() {
  const claimRole = window.currentUserClaims?.role;
  const profileRole = window.userData?.profile?.role;
  const rawRole = claimRole || profileRole;

  if (!rawRole) {
    return window.__empAuthReady ? "basic" : "loading";
  }

  return normalizeUserRole(rawRole);
}

export function hasRole(...allowedRoles) {
  const current = getCurrentUserRole();
  const normalized = allowedRoles.map(normalizeUserRole);
  return current === "admin" || normalized.includes(current);
}

export function getRoleEntitlements(role = getCurrentUserRole()) {
  return ROLE_ENTITLEMENTS[normalizeUserRole(role)] || ROLE_ENTITLEMENTS.basic;
}

export function canUseFeature(featureKey, flags = window.FEATURE_FLAGS || DEFAULT_FEATURE_FLAGS) {
  const role = getCurrentUserRole();
  if (role === "admin") return true;

  // adminModule is altijd exclusief voor admins
  if (featureKey === "adminModule") return false;

  // Globale kill-switch in version.json (tenzij je voor testers expliciet wilt overrulen)
  const flagEnabled = flags?.[featureKey];
  if (flagEnabled === false && !getRoleEntitlements(role).betaFeatures) {
    return false;
  }

  const entitlements = getRoleEntitlements(role);
  if (entitlements.addons.includes("*")) return true;
  if (entitlements.addons.includes(featureKey)) return true;

  // Kern-flags die voor iedereen aan staan zolang ze in version.json op true staan
  if (["v2027Shell", "friendsChallenges"].includes(featureKey)) {
    return Boolean(flagEnabled);
  }

  return false;
}

export function getRoleLimit(limitKey, fallback = 0) {
  const val = getRoleEntitlements().limits?.[limitKey];
  return typeof val === "number" ? val : fallback;
}

export async function loadVersionConfig() {
  try {
    const res = await fetch("./public/version.json", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const features = { ...DEFAULT_FEATURE_FLAGS, ...(data.features || {}) };
    window.FEATURE_FLAGS = features;
    return {
      version: data.version || "5.2.0-test",
      channel: data.channel || "empulse-test",
      features
    };
  } catch {
    const features = { ...DEFAULT_FEATURE_FLAGS };
    window.FEATURE_FLAGS = features;
    return {
      version: "5.2.0-test",
      channel: "empulse-test",
      features
    };
  }
}

// Handig als fallback voor inline handlers / DevTools-checks
window.USER_ROLES = USER_ROLES;
window.ROLE_ENTITLEMENTS = ROLE_ENTITLEMENTS;
window.normalizeUserRole = normalizeUserRole;
window.getCurrentUserRole = getCurrentUserRole;
window.hasRole = hasRole;
window.getRoleEntitlements = getRoleEntitlements;
window.canUseFeature = canUseFeature;
window.getRoleLimit = getRoleLimit;