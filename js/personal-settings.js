let selectedLanguage = "";

function context() {
  return window.getAppContext?.() || {
    lang: localStorage.getItem("empulse_lang") || "nl",
    userData: window.getSafeUserData?.() || {}
  };
}

function text(nl, en) {
  return (selectedLanguage || context().lang) === "en" ? en : nl;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
  })[char]);
}

const TILE_LABELS = {
  fitness: ["Fitness", "Fitness"],
  fuel: ["Fuel", "Fuel"],
  facts: ["Facts", "Facts"],
  focus: ["Focus", "Focus"]
};
const TILE_ICONS = { fitness: "🏋️", fuel: "🥗", facts: "📈", focus: "🎯" };
const ROLE_LABELS = {
  basic: ["Basis", "Basic"],
  licensed: ["Licentie", "Licensed"],
  testers: ["Tester", "Tester"],
  admin: ["Beheerder", "Admin"]
};
const ROLE_HINTS = {
  basic: ["Standaard toegang tot de kernmodules.", "Standard access to core modules."],
  licensed: ["Actieve licentie inclusief add-ons.", "Active license including add-ons."],
  testers: ["Vroege toegang tot bètafuncties en testlimieten.", "Early access to beta features and test limits."],
  admin: ["Volledig beheer van producten, functies en gebruikersrollen.", "Full management of products, features, and user roles."]
};

function renderPersonalSettings() {
  const body = document.getElementById("personalSettingsBody");
  const userData = context().userData || {};
  const profile = userData.profile || {};
  const pulseTiles = userData.pulseTiles || {};
  if (!body) return;
  if (!selectedLanguage) selectedLanguage = context().lang === "en" ? "en" : "nl";

  const displayName = profile.displayName || context().userName || "";
  const discoverable = profile.discoverable === true;
  const allowRequests = profile.allowFriendRequests !== false;
  const defaultVisibility = profile.defaultVisibility === "friends" ? "friends" : "private";
  const email = context().accountEmail || "";
  const title = text("Persoonlijke instellingen", "Personal settings");
  const roleLabel = text("Accounttype", "Account type");
  const role = profile.role || "basic";
  const roleBadge = document.getElementById("profileRoleBadge");
  const roleHint = document.getElementById("profileRoleHint");
  const roleHeading = document.querySelector(".emp-profile-role-label");
  const titleElement = document.getElementById("profileModalTitle");
  const closeButton = document.getElementById("closeMyProfileModalBtn");
  const editButton = document.querySelector("[data-profile-edit]");
  const syncStatus = document.getElementById("profileSyncStatus");
  if (titleElement) titleElement.textContent = title;
  if (closeButton) closeButton.setAttribute("aria-label", text("Sluiten", "Close"));
  if (editButton) {
    editButton.setAttribute("aria-label", text("Profiel bewerken", "Edit profile"));
    editButton.title = text("Profiel bewerken", "Edit profile");
  }
  if (syncStatus) syncStatus.textContent = text("Cloudsynchronisatie", "Cloud sync");
  document.querySelectorAll("[data-profile-lang]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.profileLang === selectedLanguage));
  });
  if (roleHeading) roleHeading.textContent = roleLabel;
  if (roleBadge) roleBadge.textContent = text(...(ROLE_LABELS[role] || ROLE_LABELS.basic));
  if (roleHint) roleHint.textContent = text(...(ROLE_HINTS[role] || ROLE_HINTS.basic));

  body.innerHTML = `<form class="emp-personal-settings" data-personal-settings>
    <div class="emp-personal-identity">
      <div class="emp-personal-avatar" aria-hidden="true">${escapeHtml(displayName.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase() || "U")}</div>
      <label><span>${text("Weergavenaam", "Display name")}</span><input name="displayName" value="${escapeHtml(displayName)}" maxlength="80" required></label>
      <small>${escapeHtml(email)}</small>
    </div>

    <section class="emp-personal-section">
      <header><strong>${text("Algemeen & weergave", "General & display")}</strong><span aria-hidden="true">⚙</span></header>
      <div class="emp-personal-setting-row"><span>${text("Taal", "Language")}</span><div class="emp-personal-segment">
        <button type="button" data-personal-lang="nl" aria-pressed="${selectedLanguage === "nl"}">NL</button>
        <button type="button" data-personal-lang="en" aria-pressed="${selectedLanguage === "en"}">EN</button>
      </div></div>
      <div class="emp-personal-setting-row"><span>${text("Gewichtseenheid", "Weight unit")}</span>
        <select name="weightUnit"><option value="kg" ${(userData.weightUnit || "kg") === "kg" ? "selected" : ""}>kg</option><option value="lb" ${userData.weightUnit === "lb" ? "selected" : ""}>lb</option></select>
      </div>
      <div class="emp-personal-setting-row"><span>${text("Grafiekperiode", "Chart period")}</span>
        <select name="defaultChartPeriod">${[["month", ["Maand", "Month"]], ["quarter", ["Kwartaal", "Quarter"]], ["year", ["Jaar", "Year"]]].map(([value, label]) => `<option value="${value}" ${(userData.defaultChartPeriod || "month") === value ? "selected" : ""}>${text(...label)}</option>`).join("")}</select>
      </div>
    </section>

    <section class="emp-personal-section is-purple">
      <header><strong>${text("Facts-trackers & iconen", "Facts trackers & icons")}</strong><span aria-hidden="true">♙</span></header>
      <p>${text("Beheer welke persoonlijke gezondheidsgegevens je zelf bijhoudt.", "Choose which personal health data you track.")}</p>
      <button type="button" class="emp-personal-link" data-personal-action="facts">${text("Facts-trackers beheren", "Manage Facts trackers")} <span aria-hidden="true">›</span></button>
    </section>

    <section class="emp-personal-section is-cyan">
      <header><strong>${text("Pulse-dashboard", "Pulse dashboard")}</strong><span aria-hidden="true">⌁</span></header>
      <div class="emp-personal-tiles">
        ${Object.entries(TILE_LABELS).map(([key, label]) => `<label><input type="checkbox" name="pulse-${key}" ${pulseTiles[key] !== false ? "checked" : ""}><span aria-hidden="true">${TILE_ICONS[key]}</span><span>${text(...label)}</span></label>`).join("")}
      </div>
    </section>

    <section class="emp-personal-section is-amber">
      <header><strong>${text("Privacy & delen", "Privacy & sharing")}</strong><span aria-hidden="true">♧</span></header>
      <div class="emp-personal-setting-row"><span>${text("Standaard zichtbaarheid", "Default visibility")}</span>
        <select name="defaultVisibility"><option value="private" ${defaultVisibility === "private" ? "selected" : ""}>🔒 ${text("Privé", "Private")}</option><option value="friends" ${defaultVisibility === "friends" ? "selected" : ""}>👥 ${text("Vrienden", "Friends")}</option></select>
      </div>
      <label class="emp-personal-toggle"><span><strong>${text("Vindbaar op naam", "Discoverable by name")}</strong><small>${text("Je e-mailadres wordt nooit getoond.", "Your email address is never shown.")}</small></span><input type="checkbox" name="discoverable" ${discoverable ? "checked" : ""}><i></i></label>
      <label class="emp-personal-toggle"><span><strong>${text("Vriendschapsverzoeken toestaan", "Allow friend requests")}</strong><small>${text("Je kunt dit later op elk moment aanpassen.", "You can change this at any time.")}</small></span><input type="checkbox" name="allowFriendRequests" ${allowRequests ? "checked" : ""}><i></i></label>
    </section>

    <section class="emp-personal-section is-slate">
      <header><strong>${text("Account & synchronisatie", "Account & sync")}</strong><span aria-hidden="true">☁</span></header>
      <div class="emp-personal-setting-row"><span>${text("Cloudsynchronisatie", "Cloud sync")}</span><strong class="emp-personal-status">${text("Synchroniseert bij opslaan", "Syncs when saved")}</strong></div>
    </section>

    <div class="emp-personal-actions">
      <button type="button" data-personal-action="close">${text("Sluiten", "Close")}</button>
      <button type="submit">${text("Wijzigingen opslaan", "Save changes")}</button>
    </div>
  </form>`;
}

function captureSettingsForm() {
  const form = document.querySelector("[data-personal-settings]");
  if (!form) return {};
  return Object.fromEntries([...form.elements]
    .filter((element) => element.name)
    .map((element) => [element.name, element.type === "checkbox" ? element.checked : element.value]));
}

function restoreSettingsForm(values) {
  const form = document.querySelector("[data-personal-settings]");
  if (!form) return;
  Object.entries(values).forEach(([name, value]) => {
    const element = form.elements.namedItem(name);
    if (!element) return;
    if (element.type === "checkbox") element.checked = value;
    else element.value = value;
  });
}

function handleClick(event) {
  const langButton = event.target.closest("[data-personal-lang]");
  if (langButton) {
    const values = captureSettingsForm();
    selectedLanguage = langButton.dataset.personalLang;
    renderPersonalSettings();
    restoreSettingsForm(values);
    return;
  }
  const action = event.target.closest("[data-personal-action]")?.dataset.personalAction;
  if (action === "close") {
    window.closeMyProfileModal?.();
  } else if (action === "facts") {
    window.closeMyProfileModal?.();
    window.switchV2027Tab?.("facts");
    requestAnimationFrame(() => window.openFactsSettings?.());
  }
}

async function handleSubmit(event) {
  const form = event.target.closest("[data-personal-settings]");
  if (!form) return;
  event.preventDefault();
  const data = new FormData(form);
  const pulseTiles = Object.fromEntries(Object.keys(TILE_LABELS).map((key) => [key, data.get(`pulse-${key}`) === "on"]));
  try {
    await window.savePersonalProfile?.({
      displayName: data.get("displayName"),
      discoverable: data.get("discoverable") === "on",
      allowFriendRequests: data.get("allowFriendRequests") === "on",
      defaultVisibility: data.get("defaultVisibility"),
      pulseTiles,
      weightUnit: data.get("weightUnit"),
      defaultChartPeriod: data.get("defaultChartPeriod"),
      lang: selectedLanguage
    });
    window.showToast?.(text("Instellingen opgeslagen.", "Settings saved."), "bg-emerald-600");
    renderPersonalSettings();
  } catch (error) {
    console.error("[profile] Could not save personal settings:", error);
    window.showToast?.(error?.message || text("Instellingen konden niet worden opgeslagen.", "Settings could not be saved."), "bg-rose-600");
  }
}

function handleLanguageClick(event) {
  const button = event.target.closest("[data-profile-lang]");
  if (!button) return;
  const values = captureSettingsForm();
  selectedLanguage = button.dataset.profileLang;
  renderPersonalSettings();
  restoreSettingsForm(values);
}

function handleProfileEdit(event) {
  if (event.target.closest("[data-profile-edit]")) {
    document.querySelector('#personalSettingsBody [name="displayName"]')?.focus();
  }
}

window.renderPersonalSettings = renderPersonalSettings;
window.openPersonalSettings = () => {
  window.openMyProfileModal?.();
  requestAnimationFrame(() => document.getElementById("personalSettingsBody")?.scrollIntoView({ behavior: "smooth", block: "start" }));
};
window.closeMyProfileModal = window.closeMyProfileModal || (() => {
  document.getElementById("myProfileModal")?.classList.add("hidden");
});

document.getElementById("personalSettingsBody")?.addEventListener("click", handleClick);
document.getElementById("personalSettingsBody")?.addEventListener("submit", handleSubmit);
document.getElementById("myProfileModal")?.addEventListener("click", handleLanguageClick);
document.getElementById("myProfileModal")?.addEventListener("click", handleProfileEdit);
