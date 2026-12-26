export const DEFAULT_FEATURE_FLAGS = {
  v2027Shell: true,
  serverAiScanner: false,
  factsWeightSync: false,
  friendsChallenges: true,
  adminModule: false
};

export async function loadVersionConfig() {
  try {
    const res = await fetch("./public/version.json", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return {
      version: data.version || "5.2.0-test",
      channel: data.channel || "empulse-test",
      features: { ...DEFAULT_FEATURE_FLAGS, ...(data.features || {}) }
    };
  } catch {
    return {
      version: "5.2.0-test",
      channel: "empulse-test",
      features: { ...DEFAULT_FEATURE_FLAGS }
    };
  }
}