import {
  auth,
  db,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  functions,
  httpsCallable
} from "./config/firebase.js";

const TABS = ["feed", "friends", "requests", "challenges"];
const CHALLENGE_TYPES = ["steps", "workouts", "cardio_minutes", "nutrition_streak"];
const state = {
  uid: "",
  tab: "feed",
  friends: [],
  incoming: [],
  outgoing: [],
  feed: [],
  challenges: [],
  people: [],
  comments: {},
  loading: false,
  loadingComments: "",
  searching: false,
  error: "",
  inviteOpen: false,
  challengeOpen: false,
  profileUid: "",
  highlightFeedId: "",
  loadedUid: "",
  profileSyncedUid: "",
  generation: 0,
  refreshPromise: null
};
const callableCache = new Map();

function appContext() {
  return window.getAppContext?.() || {
    lang: localStorage.getItem("empulse_lang") || "nl",
    date: new Date().toISOString().slice(0, 10),
    userData: window.getSafeUserData?.() || {},
    userId: auth.currentUser?.uid || ""
  };
}

function tx(nl, en) {
  return appContext().lang === "en" ? en : nl;
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
  })[char]);
}

function safePhoto(value) {
  const photo = String(value || "");
  return /^https:\/\//i.test(photo) ? esc(photo) : "";
}

function initials(name) {
  return String(name || "U").trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase() || "U";
}

function avatar(person, size = "") {
  const photo = safePhoto(person?.photoURL);
  const name = esc(person?.displayName || person?.authorName || tx("EMpulse gebruiker", "EMpulse user"));
  return `<span class="emp-friend-avatar ${size}" aria-label="${name}">
    ${photo ? `<img src="${photo}" alt="" loading="lazy">` : `<span aria-hidden="true">${esc(initials(person?.displayName || person?.authorName))}</span>`}
  </span>`;
}

function timeValue(value) {
  if (value?.toDate) return value.toDate().getTime();
  const parsed = Date.parse(value || "");
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatTime(value) {
  const timestamp = timeValue(value);
  if (!timestamp) return tx("Zojuist", "Just now");
  const diff = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return tx("Zojuist", "Just now");
  if (minutes < 60) return tx(`${minutes} min geleden`, `${minutes} min ago`);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return tx(`${hours} uur geleden`, `${hours} hr ago`);
  return new Date(timestamp).toLocaleDateString(appContext().lang === "en" ? "en-GB" : "nl-BE", {
    day: "numeric", month: "short"
  });
}

function formatDate(value) {
  const timestamp = timeValue(value);
  return timestamp
    ? new Date(timestamp).toLocaleDateString(appContext().lang === "en" ? "en-GB" : "nl-BE", {
      day: "numeric", month: "short", year: "numeric"
    })
    : "";
}

function callable(name) {
  if (!callableCache.has(name)) callableCache.set(name, httpsCallable(functions, name));
  return callableCache.get(name);
}

function reportError(error, action) {
  console.error(`[friends] ${action} failed:`, error);
  const messages = {
    "functions/unauthenticated": tx("Log in om deze actie uit te voeren.", "Sign in to complete this action."),
    "unauthenticated": tx("Log in om deze actie uit te voeren.", "Sign in to complete this action."),
    "functions/permission-denied": tx("Je hebt geen toestemming voor deze actie.", "You do not have permission to do this."),
    "permission-denied": tx("Je hebt geen toegang tot deze actie. Controleer of jullie vriendschap is bevestigd.", "You don't have access to this action. Check that the friendship has been accepted."),
    "functions/already-exists": tx("Dit verzoek of deze vriendschap bestaat al.", "This request or friendship already exists."),
    "functions/resource-exhausted": tx("Je hebt dit te vaak geprobeerd. Probeer het later opnieuw.", "Too many attempts. Please try again later."),
    "functions/not-found": tx("Dit item is niet meer beschikbaar.", "This item is no longer available."),
    "functions/invalid-argument": tx("Controleer de ingevulde gegevens.", "Please check the information you entered.")
  };
  state.error = messages[error?.code] || tx("Er ging iets mis. Probeer het opnieuw.", "Something went wrong. Please try again.");
  window.showToast?.(state.error, "bg-rose-600");
  render();
}

async function run(action, callback) {
  try {
    await callback();
  } catch (error) {
    reportError(error, action);
  }
}

function root() {
  return document.getElementById("empFriendsView");
}

function isVisible() {
  return !document.getElementById("tabFriends")?.classList.contains("hidden");
}

async function syncProfile() {
  const context = appContext();
  const profile = context.userData?.profile || {};
  await callable("syncPublicProfile")({
    displayName: profile.displayName || auth.currentUser?.displayName || "",
    discoverable: profile.discoverable === true,
    allowFriendRequests: profile.allowFriendRequests !== false
  });
}
window.syncFriendsPublicProfile = syncProfile;

async function loadFeed(uid = state.uid, friends = state.friends, generation = state.generation) {
  const authors = [...new Set([uid, ...friends.map((friend) => friend.uid)].filter(Boolean))];
  const results = await Promise.allSettled(authors.map((authorId) => getDocs(query(
    collection(db, "feedItems"),
    where("authorId", "==", authorId),
    where("visibility", "==", "friends"),
    orderBy("createdAt", "desc"),
    limit(20)
  ))));
  const entries = [];
  results.forEach((result, index) => {
    if (result.status === "rejected") {
      console.error(`[friends] Could not load feed from ${authors[index]}:`, result.reason);
      return;
    }
    result.value.docs.forEach((snapshot) => entries.push({ id: snapshot.id, ...snapshot.data() }));
  });
  entries.sort((first, second) => timeValue(second.createdAt) - timeValue(first.createdAt));
  const visibleEntries = entries.slice(0, 20);
  const interactionCounts = await Promise.allSettled(visibleEntries.map(async (entry) => {
    const base = doc(db, "feedItems", entry.id);
    const [kudos, comments, myKudo] = await Promise.all([
      getDocs(collection(base, "kudos")),
      getDocs(collection(base, "comments")),
      state.uid ? getDoc(doc(base, "kudos", state.uid)) : Promise.resolve(null)
    ]);
    return {
      id: entry.id,
      kudosCount: kudos.size,
      commentsCount: comments.size,
      isKudoed: Boolean(myKudo?.exists())
    };
  }));
  const countById = new Map();
  interactionCounts.forEach((result) => {
    if (result.status === "fulfilled") countById.set(result.value.id, result.value);
    else console.error("[friends] Could not load a feed item's reactions:", result.reason);
  });
  if (generation !== state.generation || uid !== state.uid) return;
  state.feed = visibleEntries.map((entry) => ({ ...entry, ...(countById.get(entry.id) || {}) }));
  window.empulseFriendGoals = state.feed.filter((entry) => entry.type === "goal");
  window.dispatchEvent(new CustomEvent("empulse:friends-feed-updated"));
}

async function refresh() {
  const uid = appContext().userId || auth.currentUser?.uid || "";
  if (!uid) {
    if (state.uid) state.generation += 1;
    state.uid = "";
    state.loadedUid = "";
    state.refreshPromise = null;
    state.people = [];
    state.friends = [];
    state.incoming = [];
    state.outgoing = [];
    state.feed = [];
    state.challenges = [];
    state.loading = false;
    state.error = tx("Log in om Friends te gebruiken.", "Sign in to use Friends.");
    render();
    return;
  }
  if (state.uid !== uid) {
    state.generation += 1;
    state.refreshPromise = null;
    state.loading = false;
    state.loadedUid = "";
    state.uid = uid;
    state.friends = [];
    state.incoming = [];
    state.outgoing = [];
    state.feed = [];
    state.challenges = [];
    state.people = [];
    state.comments = {};
    state.profileUid = "";
    state.highlightFeedId = "";
    window.empulseFriendGoals = [];
  }
  if (state.refreshPromise && state.uid === uid) return state.refreshPromise;
  state.uid = uid;
  const generation = state.generation;
  state.loading = true;
  state.error = "";
  render();
  state.refreshPromise = (async () => {
    try {
      const [friends, incoming, outgoing, challenges, invitedChallenges] = await Promise.all([
        getDocs(collection(db, "users", uid, "friends")),
        getDocs(query(collection(db, "friendRequests"), where("toUserId", "==", uid))),
        getDocs(query(collection(db, "friendRequests"), where("fromUserId", "==", uid))),
        getDocs(query(collection(db, "challenges"), where("participantIds", "array-contains", uid))),
        getDocs(query(collection(db, "challenges"), where("invitedIds", "array-contains", uid)))
      ]);
      if (generation !== state.generation || uid !== state.uid) return;
      state.friends = friends.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() }))
        .sort((a, b) => String(a.displayName).localeCompare(String(b.displayName), appContext().lang));
      state.incoming = incoming.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() }))
        .filter((entry) => entry.status === "pending");
      state.outgoing = outgoing.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() }))
        .filter((entry) => entry.status === "pending");
      const challengeMap = new Map();
      [...challenges.docs, ...invitedChallenges.docs].forEach((snapshot) => challengeMap.set(snapshot.id, { id: snapshot.id, ...snapshot.data() }));
      state.challenges = [...challengeMap.values()];
      await loadFeed(uid, state.friends, generation);
      if (generation !== state.generation || uid !== state.uid) return;
      state.loadedUid = uid;
      if (state.profileSyncedUid !== uid) {
        try {
          await syncProfile();
          if (generation !== state.generation || uid !== state.uid) return;
          state.profileSyncedUid = uid;
        } catch (error) {
          if (generation !== state.generation || uid !== state.uid) return;
          console.error("[friends] Could not sync the private public-profile index:", error);
          state.error = tx("Je profielindex kon niet worden bijgewerkt. Naamzoeken kan tijdelijk beperkt zijn.", "Your profile index could not be updated. Name search may be limited temporarily.");
        }
      }
    } catch (error) {
      if (generation !== state.generation || uid !== state.uid) return;
      state.loadedUid = uid;
      state.error = tx("Gegevens konden niet worden geladen. Controleer je verbinding en Firestore-toegang.", "Could not load data. Check your connection and Firestore access.");
      console.error("[friends] Could not load Friends data:", error);
    } finally {
      if (generation === state.generation && uid === state.uid) {
        state.loading = false;
        state.refreshPromise = null;
        render();
        window.dispatchEvent(new CustomEvent("empulse:friends-feed-updated"));
      }
    }
  })();
  return state.refreshPromise;
}

function tabName(id) {
  return ({
    feed: tx("Tijdlijn", "Timeline"),
    friends: tx("Mijn vrienden", "My friends"),
    requests: tx("Verzoeken", "Requests"),
    challenges: tx("Uitdagingen", "Challenges")
  })[id];
}

function renderHeader() {
  const tabIcons = { feed: "◷", friends: "♧", requests: "✉", challenges: "🏆" };
  return `<header class="emp-friends-header">
    <div class="emp-friends-title"><span aria-hidden="true">♧</span><h1>Friends</h1></div>
    <div class="emp-friends-header-actions">
      <button type="button" data-friend-action="settings" aria-label="${tx("Persoonlijke instellingen", "Personal settings")}" title="${tx("Instellingen", "Settings")}">⚙</button>
      <button type="button" class="is-primary" data-friend-action="invite-open" aria-label="${tx("Vriend uitnodigen", "Invite a friend")}" title="${tx("Vriend uitnodigen", "Invite a friend")}">+</button>
    </div>
    <nav class="emp-friends-subnav" role="tablist" aria-label="${tx("Friends-onderdelen", "Friends sections")}">
      ${TABS.map((id) => `<button type="button" role="tab" data-friend-tab="${id}" aria-label="${tabName(id)}" title="${tabName(id)}" aria-selected="${state.tab === id}">
        <span aria-hidden="true">${tabIcons[id]}</span><span>${tabName(id)}</span>
        ${id === "requests" && state.incoming.length ? `<small aria-label="${state.incoming.length} ${tx("open verzoeken", "pending requests")}">${state.incoming.length}</small>` : ""}
      </button>`).join("")}
    </nav>
  </header>`;
}

function renderError() {
  return state.error ? `<div class="emp-friends-error" role="alert">${esc(state.error)}</div>` : "";
}

function renderEmpty(icon, title, description = "") {
  return `<div class="emp-friends-empty"><span aria-hidden="true">${icon}</span><strong>${esc(title)}</strong>${description ? `<p>${esc(description)}</p>` : ""}</div>`;
}

function findFriend(uid) {
  return state.friends.find((friend) => friend.uid === uid);
}

function authorFor(item) {
  if (item.authorId === state.uid) {
    return {
      displayName: appContext().userData?.profile?.displayName || auth.currentUser?.displayName || tx("Jij", "You"),
      photoURL: auth.currentUser?.photoURL || ""
    };
  }
  return findFriend(item.authorId) || { displayName: tx("Vriend", "Friend") };
}

function renderComments(item) {
  const comments = state.comments[item.id];
  if (!comments) return `<div class="emp-friends-comments"><p>${tx("Reacties laden…", "Loading comments…")}</p></div>`;
  return `<div class="emp-friends-comments">
    ${comments.length ? comments.map((comment) => {
      const author = authorFor({ authorId: comment.authorId });
      return `<div class="emp-friend-comment">${avatar(author, "is-small")}<p><strong>${esc(author.displayName)}</strong> ${esc(comment.text)}</p></div>`;
    }).join("") : `<p class="emp-friends-no-comments">${tx("Nog geen reacties.", "No comments yet.")}</p>`}
    <form data-friend-form="comment" data-feed-id="${esc(item.id)}">
      <input type="text" name="text" maxlength="280" required placeholder="${tx("Schrijf een korte reactie…", "Write a short comment…")}" aria-label="${tx("Reactie", "Comment")}">
      <button type="submit" title="${tx("Reageren", "Reply")}" aria-label="${tx("Reageren", "Reply")}">➤</button>
    </form>
  </div>`;
}

function renderFeedCard(item) {
  const author = authorFor(item);
  const summary = item.summaryPayload || {};
  const isOwn = item.authorId === state.uid;
  const typeIcon = { workout: "🏋️", pr: "🏆", goal: "🎯", recipe: "🥗", routine: "📋" }[item.type] || "•";
  const focused = item.id === state.highlightFeedId;
  const expanded = Object.prototype.hasOwnProperty.call(state.comments, item.id);
  const date = summary.date ? ` · ${esc(summary.date)}` : "";
  return `<article class="emp-friends-feed-card ${focused ? "is-highlighted" : ""}" id="friend-feed-${esc(item.id)}">
    <div class="emp-friends-feed-author">${avatar(author)}<div><strong>${esc(author.displayName)}</strong><span>${formatTime(item.createdAt)}${date}</span></div>
      ${isOwn ? `<span class="emp-friends-own-tag">${tx("Jij", "You")}</span>` : ""}
    </div>
    <div class="emp-friends-feed-body">
      <span class="emp-friends-feed-icon" aria-hidden="true">${typeIcon}</span>
      <div><h3>${esc(summary.title || tx("Activiteit", "Activity"))}</h3><p>${esc(summary.summary || "")}</p>
        ${summary.category ? `<div class="emp-friends-tags"><span>${esc(summary.category)}</span></div>` : ""}
      </div>
    </div>
    <div class="emp-friends-feed-actions">
      <button type="button" data-friend-action="kudo" data-feed-id="${esc(item.id)}" aria-pressed="${Boolean(item.isKudoed)}" ${isOwn ? "disabled" : ""} title="${tx("Kudo geven", "Give kudos")}">👏 <span>${Number(item.kudosCount) || 0}</span></button>
      <button type="button" data-friend-action="comments" data-feed-id="${esc(item.id)}" aria-expanded="${expanded}" title="${tx("Reacties", "Comments")}">◯ <span>${Number(item.commentsCount) || 0} ${tx("reacties", "comments")}</span></button>
      ${item.type === "routine" && !isOwn ? `<button type="button" data-friend-action="duplicate-routine" data-feed-id="${esc(item.id)}" title="${tx("Schema dupliceren", "Duplicate routine")}">⧉</button>` : ""}
    </div>
    ${expanded ? renderComments(item) : ""}
  </article>`;
}

function renderFeed() {
  return `<section class="emp-friends-content">
    <div class="emp-friends-section-heading"><div><h2>${tx("Vriendenactiviteit", "Friends' activity")}</h2><span>${state.feed.length} ${tx("berichten", "posts")}</span></div>
      <button type="button" data-friend-action="refresh" title="${tx("Vernieuwen", "Refresh")}" aria-label="${tx("Vernieuwen", "Refresh")}">↻</button>
    </div>
    ${renderError()}
    ${state.loading ? `<div class="emp-friends-loading" role="status">${tx("Tijdlijn laden…", "Loading timeline…")}</div>` : ""}
    ${state.feed.map(renderFeedCard).join("") || renderEmpty("◷", tx("Nog geen activiteit", "No activity yet"), tx("Gedeelde workouts en Focus-doelen van jou en je vrienden verschijnen hier.", "Shared workouts and Focus goals from you and your friends will appear here."))}
  </section>`;
}

function renderFriendRow(friend) {
  const lastActivity = friend.lastActivity ? formatTime(friend.lastActivity) : tx("Nog geen activiteit", "No activity yet");
  const streak = Number(friend.streakDays) || 0;
  return `<button type="button" class="emp-friends-person-row" data-friend-action="profile" data-friend-id="${esc(friend.uid)}">
    ${avatar(friend)}
    <span class="emp-friends-person-main"><strong>${esc(friend.displayName || tx("EMpulse gebruiker", "EMpulse user"))}</strong><small>${esc(lastActivity)}</small></span>
    <span class="emp-friends-person-meta">${streak ? `⚡ ${streak} ${tx("dagen", "days")}` : ""}</span>
    <span class="emp-friends-row-arrow" aria-hidden="true">›</span>
  </button>`;
}

function renderFriendsList() {
  const term = root()?.querySelector("[data-friend-filter]")?.value?.trim().toLocaleLowerCase() || "";
  const shownFriends = state.friends.filter((friend) => String(friend.displayName || "").toLocaleLowerCase().includes(term));
  return `<section class="emp-friends-content">
    ${renderError()}
    <form class="emp-friends-search-row" data-friend-form="search">
      <label><span aria-hidden="true">⌕</span><input name="term" data-friend-filter type="search" placeholder="${tx("Zoek vrienden of e-mail…", "Search friends or email…")}" aria-label="${tx("Zoek vrienden", "Search friends")}" value="${esc(root()?.querySelector("[data-friend-filter]")?.value || "")}"></label>
      <button type="submit" title="${tx("Zoeken", "Search")}" aria-label="${tx("Zoeken", "Search")}">⌕</button>
    </form>
    <div class="emp-friends-section-heading"><div><h2>${tx("Mijn vrienden", "My friends")} (${state.friends.length})</h2></div>
      <button type="button" data-friend-action="invite-open" title="${tx("Vriend uitnodigen", "Invite a friend")}" aria-label="${tx("Vriend uitnodigen", "Invite a friend")}">+</button>
    </div>
    ${state.friends.length ? shownFriends.map(renderFriendRow).join("") : renderEmpty("♧", tx("Nog geen vrienden", "No friends yet"), tx("Zoek iemand op naam of e-mail om een verzoek te sturen.", "Search for someone by name or email to send a request."))}
    ${state.friends.length > 0 && shownFriends.length === 0 ? renderEmpty("⌕", tx("Geen resultaten", "No results")) : ""}
    ${renderSearchResults()}
  </section>`;
}

function renderSearchResults() {
  if (!state.people.length) return "";
  return `<div class="emp-friends-search-results"><h3>${tx("Mensen die je misschien kent", "People you may know")}</h3>
    ${state.people.map((person) => `<div class="emp-friends-person-row">
      ${avatar(person)}<span class="emp-friends-person-main"><strong>${esc(person.displayName)}</strong><small>${tx("EMpulse-lid", "EMpulse member")}</small></span>
      <button type="button" data-friend-action="send-request" data-friend-id="${esc(person.uid)}" title="${tx("Verzoek versturen", "Send request")}" aria-label="${tx("Vriend toevoegen", "Add friend")}">+</button>
    </div>`).join("")}
  </div>`;
}

function renderRequest(request, direction) {
  const person = direction === "incoming" ? request.fromProfile : request.toProfile;
  return `<div class="emp-friends-request-row">
    ${avatar(person)}<div class="emp-friends-person-main"><strong>${esc(person?.displayName || tx("EMpulse gebruiker", "EMpulse user"))}</strong>
      <small>${direction === "incoming" ? tx("Wil vrienden worden", "Wants to be friends") : tx("Verstuurd", "Sent")} · ${formatTime(request.createdAt)}</small></div>
    ${direction === "incoming"
      ? `<button class="is-accept" type="button" data-friend-action="accept" data-request-id="${esc(request.id)}" title="${tx("Accepteren", "Accept")}" aria-label="${tx("Accepteren", "Accept")}">✓</button>
         <button type="button" data-friend-action="decline" data-request-id="${esc(request.id)}" title="${tx("Weigeren", "Decline")}" aria-label="${tx("Weigeren", "Decline")}">×</button>`
      : `<button type="button" data-friend-action="cancel-request" data-request-id="${esc(request.id)}" title="${tx("Verzoek intrekken", "Cancel request")}" aria-label="${tx("Verzoek intrekken", "Cancel request")}">×</button>`}
  </div>`;
}

function renderRequests() {
  return `<section class="emp-friends-content">
    ${renderError()}
    <form class="emp-friends-search-row" data-friend-form="search">
      <label><span aria-hidden="true">⌕</span><input name="term" type="search" minlength="2" required placeholder="${tx("Zoek op naam of e-mail…", "Search by name or email…")}" aria-label="${tx("Zoek mensen", "Search people")}"></label>
      <button type="submit" title="${tx("Zoeken", "Search")}" aria-label="${tx("Zoeken", "Search")}">⌕</button>
    </form>
    <div class="emp-friends-section-heading"><div><h2>${tx("Ontvangen verzoeken", "Received requests")} (${state.incoming.length})</h2></div></div>
    ${state.incoming.map((request) => renderRequest(request, "incoming")).join("") || renderEmpty("✉", tx("Geen openstaande verzoeken", "No pending requests"))}
    <div class="emp-friends-section-heading is-secondary"><div><h2>${tx("Verstuurde verzoeken", "Sent requests")} (${state.outgoing.length})</h2></div></div>
    ${state.outgoing.map((request) => renderRequest(request, "outgoing")).join("") || `<p class="emp-friends-muted">${tx("Geen verstuurde verzoeken.", "No sent requests.")}</p>`}
    ${renderSearchResults()}
  </section>`;
}

function challengeTypeLabel(type) {
  const labels = {
    steps: tx("Stappen", "Steps"),
    workouts: tx("Aantal trainingen", "Workouts"),
    cardio_minutes: tx("Cardio-minuten", "Cardio minutes"),
    nutrition_streak: tx("Voedingsreeks", "Nutrition streak")
  };
  return labels[type] || tx("Uitdaging", "Challenge");
}

function progressValue(challenge, uid) {
  return Math.max(0, Number(challenge.progressByUser?.[uid]?.value) || 0);
}

function challengeRoster(challenge) {
  const people = new Map(state.friends.map((friend) => [friend.uid, friend]));
  if (auth.currentUser) {
    people.set(state.uid, {
      uid: state.uid,
      displayName: appContext().userData?.profile?.displayName || auth.currentUser.displayName || tx("Jij", "You"),
      photoURL: auth.currentUser.photoURL || ""
    });
  }
  const rows = (challenge.participantIds || []).map((uid) => ({
    person: people.get(uid) || { uid, displayName: tx("Vriend", "Friend") },
    value: progressValue(challenge, uid)
  })).sort((a, b) => b.value - a.value);
  return rows;
}

function renderChallenge(challenge) {
  const invited = (challenge.invitedIds || []).includes(state.uid)
    && challenge.inviteStatus?.[state.uid] === "pending";
  const myProgress = progressValue(challenge, state.uid);
  const target = Number(challenge.targetValue) || 1;
  const progress = Math.min(100, Math.round(myProgress / target * 100));
  const roster = challengeRoster(challenge);
  return `<article class="emp-friend-challenge">
    <div class="emp-friend-challenge-heading"><span aria-hidden="true">🏆</span><div><h3>${esc(challenge.title)}</h3><small>${challengeTypeLabel(challenge.type)} · ${esc(challenge.startDate)} – ${esc(challenge.endDate)}</small></div></div>
    ${invited ? `<div class="emp-friends-challenge-invite"><span>${tx("Je bent uitgenodigd", "You are invited")}</span>
      <button type="button" data-friend-action="challenge-accept" data-challenge-id="${esc(challenge.id)}" title="${tx("Deelnemen", "Join")}">✓</button>
      <button type="button" data-friend-action="challenge-decline" data-challenge-id="${esc(challenge.id)}" title="${tx("Weigeren", "Decline")}">×</button></div>` : ""}
    <div class="emp-friend-challenge-target"><span>${tx("Doel", "Target")}: <strong>${target.toLocaleString()} ${esc(challengeTypeLabel(challenge.type).toLocaleLowerCase())}</strong></span><span>${progress}%</span></div>
    <div class="emp-friends-progress"><span style="width:${progress}%"></span></div>
    <ol class="emp-friend-leaderboard">${roster.map((row, index) => `<li><span>${index + 1}. ${esc(row.person.displayName)}${row.person.uid === state.uid ? ` (${tx("jij", "you")})` : ""}</span><strong>${row.value.toLocaleString()}</strong></li>`).join("")}</ol>
    ${!invited && (challenge.participantIds || []).includes(state.uid) && challenge.status === "active"
      ? `<form class="emp-friend-progress-form" data-friend-form="challenge-progress" data-challenge-id="${esc(challenge.id)}">
          <label><span>${tx("Mijn voortgang", "My progress")}</span><input name="value" type="number" min="0" max="${target}" step="1" value="${myProgress}" aria-label="${tx("Mijn voortgang", "My progress")}"></label>
          <button type="submit" title="${tx("Voortgang opslaan", "Save progress")}" aria-label="${tx("Voortgang opslaan", "Save progress")}">✓</button>
        </form>` : ""}
  </article>`;
}

function renderChallenges() {
  const now = appContext().date;
  const active = state.challenges.filter((challenge) => challenge.status === "active" && challenge.endDate >= now);
  const invited = state.challenges.filter((challenge) => challenge.inviteStatus?.[state.uid] === "pending");
  const pendingIds = new Set(invited.map((challenge) => challenge.id));
  const challenges = [...invited, ...active.filter((challenge) => !pendingIds.has(challenge.id))];
  return `<section class="emp-friends-content">
    ${renderError()}
    <div class="emp-friends-section-heading"><div><h2>${tx("Actieve uitdagingen", "Active challenges")}</h2><span>${active.length}</span></div>
      <button type="button" data-friend-action="challenge-open" title="${tx("Nieuwe challenge", "New challenge")}" aria-label="${tx("Nieuwe challenge", "New challenge")}">+</button>
    </div>
    ${challenges.map(renderChallenge).join("") || renderEmpty("🏆", tx("Nog geen uitdagingen", "No challenges yet"), tx("Maak een challenge met je vrienden.", "Start a challenge with your friends."))}
  </section>`;
}

function renderProfile() {
  const friend = findFriend(state.profileUid);
  if (!friend) {
    state.profileUid = "";
    return "";
  }
  const feed = state.feed.filter((item) => item.authorId === friend.uid);
  const routines = feed.filter((item) => item.type === "routine");
  const since = formatDate(friend.since);
  return `<div class="emp-friends-profile-overlay" data-friend-close="profile">
    <section class="emp-friends-profile" role="dialog" aria-modal="true" aria-labelledby="friendProfileTitle">
      <header><button type="button" data-friend-action="close-profile" aria-label="${tx("Terug", "Back")}">‹</button><h2 id="friendProfileTitle">${tx("Profiel", "Profile")}</h2><button type="button" data-friend-action="remove-friend" data-friend-id="${esc(friend.uid)}" title="${tx("Vriend verwijderen", "Remove friend")}" aria-label="${tx("Vriend verwijderen", "Remove friend")}">⌫</button></header>
      <div class="emp-friends-profile-identity">${avatar(friend, "is-large")}<div><strong>${esc(friend.displayName)}</strong><small>${friend.streakDays ? `⚡ ${friend.streakDays} ${tx("dagen streak", "day streak")}` : `${tx("Vriend sinds", "Friends since")} ${esc(since)}`}</small></div></div>
      <section><div class="emp-friends-profile-section-title"><h3>${tx("Gedeelde workouts en doelen", "Shared workouts and goals")}</h3><span>${feed.filter((item) => item.type !== "routine").length}</span></div>
        ${feed.filter((item) => item.type !== "routine").map(renderFeedCard).join("") || `<p class="emp-friends-muted">${tx("Nog geen gedeelde activiteiten.", "No shared activity yet.")}</p>`}
      </section>
      <section><div class="emp-friends-profile-section-title"><h3>${tx("Gedeelde Fitness-schema's", "Shared Fitness routines")}</h3><span>${routines.length}</span></div>
        ${routines.map((item) => `<div class="emp-friends-routine-row"><span>📋</span><div><strong>${esc(item.summaryPayload?.title || tx("Schema", "Routine"))}</strong><small>${esc(item.summaryPayload?.summary || "")}</small></div><button type="button" data-friend-action="duplicate-routine" data-feed-id="${esc(item.id)}" title="${tx("Dupliceren naar Mijn schema's", "Duplicate to My routines")}" aria-label="${tx("Schema dupliceren", "Duplicate routine")}">⧉</button></div>`).join("") || `<p class="emp-friends-muted">${tx("Geen gedeelde schema's.", "No shared routines.")}</p>`}
      </section>
    </section>
  </div>`;
}

function renderInviteModal() {
  if (!state.inviteOpen) return "";
  return `<div class="emp-friends-modal-overlay" data-friend-close="invite">
    <section class="emp-friends-modal" role="dialog" aria-modal="true" aria-labelledby="inviteFriendTitle">
      <header><div><span aria-hidden="true">＋</span><h2 id="inviteFriendTitle">${tx("Vriend uitnodigen", "Invite a friend")}</h2></div><button type="button" data-friend-action="close-invite" aria-label="${tx("Sluiten", "Close")}">×</button></header>
      <p>${tx("Zoek op naam of e-mailadres. E-mailadressen worden niet aan andere gebruikers getoond.", "Search by name or email. Email addresses are never shown to other users.")}</p>
      <form class="emp-friends-search-row" data-friend-form="search">
        <label><span aria-hidden="true">⌕</span><input name="term" type="search" minlength="2" required placeholder="${tx("Naam of e-mailadres", "Name or email address")}" aria-label="${tx("Naam of e-mailadres", "Name or email address")}"></label>
        <button type="submit" title="${tx("Zoeken", "Search")}" aria-label="${tx("Zoeken", "Search")}">${state.searching ? "…" : "⌕"}</button>
      </form>
      ${renderSearchResults()}
      <button type="button" class="emp-friends-modal-secondary" data-friend-action="close-invite">${tx("Sluiten", "Close")}</button>
    </section>
  </div>`;
}

function renderChallengeModal() {
  if (!state.challengeOpen) return "";
  const today = appContext().date;
  const nextWeek = new Date(`${today}T12:00:00`);
  nextWeek.setDate(nextWeek.getDate() + 7);
  const weekEnd = nextWeek.toISOString().slice(0, 10);
  return `<div class="emp-friends-modal-overlay" data-friend-close="challenge">
    <section class="emp-friends-modal emp-friends-challenge-modal" role="dialog" aria-modal="true" aria-labelledby="challengeTitle">
      <header><div><span aria-hidden="true">🏆</span><h2 id="challengeTitle">${tx("Nieuwe challenge", "New challenge")}</h2></div><button type="button" data-friend-action="close-challenge" aria-label="${tx("Sluiten", "Close")}">×</button></header>
      <form data-friend-form="challenge">
        <label>${tx("Naam", "Title")}<input name="title" maxlength="80" required placeholder="${tx("Bijv. 10.000 stappen per dag", "E.g. 10,000 steps per day")}"></label>
        <label>${tx("Type", "Type")}<select name="type">
          ${CHALLENGE_TYPES.map((type) => `<option value="${type}">${challengeTypeLabel(type)}</option>`).join("")}
        </select></label>
        <label>${tx("Doelwaarde", "Target")}<input name="targetValue" type="number" min="1" max="1000000" required value="10000"></label>
        <div class="emp-friends-date-grid"><label>${tx("Startdatum", "Start date")}<input name="startDate" type="date" value="${esc(today)}" required></label>
          <label>${tx("Duur", "Duration")}<select name="duration"><option value="week">${tx("1 week", "1 week")}</option><option value="month">${tx("1 maand", "1 month")}</option><option value="custom">${tx("Vaste einddatum", "Fixed end date")}</option></select></label>
        </div>
        <label data-challenge-end-wrap class="hidden">${tx("Einddatum", "End date")}<input name="endDate" type="date" value="${esc(weekEnd)}"></label>
        <fieldset><legend>${tx("Nodig vrienden uit", "Invite friends")}</legend>
          ${state.friends.map((friend) => `<label class="emp-friends-check-row"><input type="checkbox" name="friendIds" value="${esc(friend.uid)}">${avatar(friend, "is-small")}<span>${esc(friend.displayName)}</span></label>`).join("") || `<p class="emp-friends-muted">${tx("Voeg eerst vrienden toe.", "Add friends first.")}</p>`}
        </fieldset>
        <button type="submit" class="emp-friends-submit">${tx("Challenge aanmaken", "Create challenge")}</button>
      </form>
    </section>
  </div>`;
}

function render() {
  const target = root();
  if (!target) return;
  const activeUid = appContext().userId || auth.currentUser?.uid || "";
  if (activeUid && state.uid !== activeUid) {
    state.generation += 1;
    state.refreshPromise = null;
    state.loading = false;
    state.loadedUid = "";
    state.uid = activeUid;
    state.friends = [];
    state.feed = [];
    state.incoming = [];
    state.outgoing = [];
    state.challenges = [];
    state.comments = {};
    state.people = [];
    state.profileUid = "";
    state.highlightFeedId = "";
    window.empulseFriendGoals = [];
  } else if (!activeUid && state.uid) {
    state.generation += 1;
    state.refreshPromise = null;
    state.uid = "";
    state.loadedUid = "";
    state.friends = [];
    state.feed = [];
    state.incoming = [];
    state.outgoing = [];
    state.challenges = [];
    state.people = [];
    state.comments = {};
    state.profileUid = "";
    state.highlightFeedId = "";
    state.loading = false;
    state.error = tx("Log in om Friends te gebruiken.", "Sign in to use Friends.");
    window.empulseFriendGoals = [];
  }
  if (!isVisible()) return;
  target.innerHTML = `<section class="emp-friends-shell">
    ${renderHeader()}
    ${state.loading ? `<p class="emp-friends-loading" role="status">${tx("Laden…", "Loading…")}</p>` : ""}
    ${state.tab === "feed" ? renderFeed()
      : state.tab === "friends" ? (state.profileUid ? renderProfile() : renderFriendsList())
        : state.tab === "requests" ? renderRequests()
          : renderChallenges()}
    ${renderInviteModal()}
    ${renderChallengeModal()}
  </section>`;
  if (state.uid && state.loadedUid !== state.uid && !state.refreshPromise && !state.loading) void refresh();
}

async function searchPeople(form) {
  const term = String(new FormData(form).get("term") || "").trim();
  if (term.length < 2) return;
  state.searching = true;
  state.people = [];
  state.error = "";
  render();
  try {
    const result = await callable("searchPeople")({ term });
    state.people = Array.isArray(result.data?.people) ? result.data.people : [];
  } catch (error) {
    reportError(error, "search");
  } finally {
    state.searching = false;
    render();
  }
}

async function sendRequest(friendId) {
  await callable("sendFriendRequest")({ toUserId: friendId });
  state.people = state.people.filter((person) => person.uid !== friendId);
  state.inviteOpen = false;
  await refresh();
  window.showToast?.(tx("Vriendschapsverzoek verstuurd.", "Friend request sent."), "bg-emerald-600");
}

async function respondToRequest(requestId, accept) {
  await callable("respondToFriendRequest")({ requestId, accept });
  await refresh();
  window.showToast?.(accept ? tx("Vriendschap bevestigd.", "Friendship confirmed.") : tx("Verzoek geweigerd.", "Request declined."), "bg-emerald-600");
}

async function toggleKudo(itemId) {
  const uid = state.uid;
  const kudoRef = doc(db, "feedItems", itemId, "kudos", uid);
  const item = state.feed.find((entry) => entry.id === itemId);
  if (!item || item.authorId === uid) return;
  if (item.isKudoed) await deleteDoc(kudoRef);
  else await setDoc(kudoRef, { userId: uid, createdAt: serverTimestamp() });
  await loadFeed();
  render();
}

async function loadComments(itemId) {
  state.loadingComments = itemId;
  render();
  try {
    const snapshot = await getDocs(query(
      collection(db, "feedItems", itemId, "comments"),
      orderBy("createdAt", "asc"),
      limit(50)
    ));
    state.comments[itemId] = snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }))
      .sort((a, b) => timeValue(a.createdAt) - timeValue(b.createdAt));
  } finally {
    state.loadingComments = "";
  }
  render();
  window.dispatchEvent(new CustomEvent("empulse:friends-feed-updated"));
}

async function addCommentText(itemId, rawText) {
  const text = String(rawText || "").trim().slice(0, 280);
  if (!itemId || !text) return false;
  const commentRef = doc(collection(db, "feedItems", itemId, "comments"));
  await setDoc(commentRef, {
    authorId: state.uid,
    text,
    createdAt: serverTimestamp()
  });
  delete state.comments[itemId];
  await loadComments(itemId);
  await loadFeed();
  return true;
}

async function addComment(form) {
  const formData = new FormData(form);
  await addCommentText(form.dataset.feedId, formData.get("text"));
}

function challengeEndDate(startDate, duration) {
  const end = new Date(`${startDate}T12:00:00`);
  end.setDate(end.getDate() + (duration === "month" ? 30 : 7));
  return end.toISOString().slice(0, 10);
}

async function createChallenge(form) {
  const data = new FormData(form);
  const startDate = String(data.get("startDate") || "");
  const duration = String(data.get("duration") || "week");
  const customEnd = String(data.get("endDate") || "");
  const friendIds = data.getAll("friendIds").map(String);
  const payload = {
    title: String(data.get("title") || "").trim(),
    type: String(data.get("type") || "steps"),
    targetValue: Number(data.get("targetValue")),
    startDate,
    endDate: duration === "custom" ? customEnd : challengeEndDate(startDate, duration),
    friendIds
  };
  await callable("createChallenge")(payload);
  state.challengeOpen = false;
  await refresh();
  window.showToast?.(tx("Challenge aangemaakt.", "Challenge created."), "bg-emerald-600");
}

async function updateChallengeProgress(form) {
  const value = Number(new FormData(form).get("value"));
  await callable("updateChallengeProgress")({
    challengeId: form.dataset.challengeId,
    value
  });
  await refresh();
}

async function respondToChallenge(challengeId, accept) {
  await callable("respondToChallenge")({ challengeId, accept });
  await refresh();
}

async function publishFeedItem(payload) {
  const uid = state.uid || auth.currentUser?.uid;
  if (!uid || !payload?.sourceId || !payload?.type) return;
  const type = ["workout", "pr", "goal", "recipe", "routine"].includes(payload.type) ? payload.type : "";
  if (!type || (type === "goal" && payload.goalType === "weight")) return;
  const itemId = `${uid}__${type}__${String(payload.sourceId).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 100)}`;
  const itemRef = doc(db, "feedItems", itemId);
  if (payload.visibility !== "friends") {
    const existing = await getDoc(itemRef);
    if (existing.exists()) await deleteDoc(itemRef);
    return;
  }

  const summaryPayload = {
    title: String(payload.title || "").trim().slice(0, 120),
    summary: String(payload.summary || "").trim().slice(0, 500)
  };
  ["date", "category", "durationMin", "distanceKm", "sportType", "exerciseCount", "goalType"].forEach((key) => {
    if (payload[key] !== undefined && payload[key] !== null) summaryPayload[key] = payload[key];
  });
  if (type === "routine" && payload.routineData && typeof payload.routineData === "object") {
    const routine = payload.routineData;
    summaryPayload.routineData = {
      title: String(routine.title || summaryPayload.title).slice(0, 120),
      sportType: String(routine.sportType || "").slice(0, 40),
      exercises: Array.isArray(routine.exercises) ? routine.exercises.slice(0, 30) : [],
      segments: Array.isArray(routine.segments) ? routine.segments.slice(0, 30) : []
    };
  }
  if (!summaryPayload.title) return;
  const existing = await getDoc(itemRef);
  const createdAt = existing.exists() ? existing.data()?.createdAt : null;
  if (existing.exists() && !createdAt) {
    throw new Error(tx("De bestaande activiteit mist een aanmaaktijd.", "The existing activity has no creation time."));
  }
  await setDoc(itemRef, {
    authorId: uid,
    type,
    visibility: "friends",
    summaryPayload,
    createdAt: createdAt || serverTimestamp()
  }, { merge: true });
  if (isVisible()) await refresh();
}

function handleClick(event) {
  const tabButton = event.target.closest("[data-friend-tab]");
  if (tabButton) {
    state.tab = tabButton.dataset.friendTab;
    state.profileUid = "";
    state.error = "";
    state.people = [];
    render();
    if (state.loadedUid !== state.uid) void refresh();
    return;
  }

  const closeTarget = event.target.closest("[data-friend-close]");
  if (closeTarget && event.target === closeTarget) {
    if (closeTarget.dataset.friendClose === "profile") state.profileUid = "";
    if (closeTarget.dataset.friendClose === "invite") state.inviteOpen = false;
    if (closeTarget.dataset.friendClose === "challenge") state.challengeOpen = false;
    render();
    return;
  }

  const button = event.target.closest("[data-friend-action]");
  if (!button) return;
  const action = button.dataset.friendAction;
  const friendId = button.dataset.friendId;
  const requestId = button.dataset.requestId;
  const feedId = button.dataset.feedId;
  const challengeId = button.dataset.challengeId;
  if (action === "settings") window.openPersonalSettings?.("friends");
  else if (action === "invite-open") { state.inviteOpen = true; state.people = []; render(); }
  else if (action === "close-invite") { state.inviteOpen = false; state.people = []; render(); }
  else if (action === "refresh") void refresh();
  else if (action === "profile") { state.profileUid = friendId; render(); }
  else if (action === "close-profile") { state.profileUid = ""; render(); }
  else if (action === "send-request") void run("send request", () => sendRequest(friendId));
  else if (action === "accept") void run("accept request", () => respondToRequest(requestId, true));
  else if (action === "decline") void run("decline request", () => respondToRequest(requestId, false));
  else if (action === "cancel-request") void run("cancel request", async () => {
    if (!window.confirm(tx("Verzoek intrekken?", "Cancel this request?"))) return;
    await callable("cancelFriendRequest")({ requestId });
    await refresh();
  });
  else if (action === "remove-friend") void run("remove friend", async () => {
    if (!window.confirm(tx("Vriendschap verwijderen? Jullie zien elkaars gedeelde activiteiten dan niet meer.", "Remove this friendship? You will no longer see each other's shared activity."))) return;
    await callable("removeFriend")({ friendId });
    state.profileUid = "";
    await refresh();
  });
  else if (action === "kudo") void run("kudo", () => toggleKudo(feedId));
  else if (action === "comments") {
    if (Object.prototype.hasOwnProperty.call(state.comments, feedId)) {
      delete state.comments[feedId];
      render();
    } else void run("comments", () => loadComments(feedId));
  } else if (action === "duplicate-routine") void run("duplicate routine", async () => {
    const item = state.feed.find((entry) => entry.id === feedId);
    const routine = item?.summaryPayload?.routineData;
    if (!routine) throw new Error(tx("Dit schema kan niet worden gedupliceerd.", "This routine cannot be duplicated."));
    await window.duplicateSharedFitnessRoutine?.(routine);
    window.showToast?.(tx("Schema toegevoegd aan Mijn schema's.", "Routine added to My routines."), "bg-emerald-600");
  });
  else if (action === "challenge-open") { state.challengeOpen = true; render(); }
  else if (action === "close-challenge") { state.challengeOpen = false; render(); }
  else if (action === "challenge-accept") void run("join challenge", () => respondToChallenge(challengeId, true));
  else if (action === "challenge-decline") void run("decline challenge", () => respondToChallenge(challengeId, false));
}

function handleSubmit(event) {
  const form = event.target.closest("[data-friend-form]");
  if (!form) return;
  event.preventDefault();
  const type = form.dataset.friendForm;
  if (type === "search") void searchPeople(form);
  else if (type === "comment") void run("add comment", () => addComment(form));
  else if (type === "challenge") void run("create challenge", () => createChallenge(form));
  else if (type === "challenge-progress") void run("update challenge progress", () => updateChallengeProgress(form));
}

function handleChange(event) {
  const target = event.target;
  if (target.matches("[data-friend-filter]")) {
    const position = target.selectionStart;
    render();
    const nextInput = root()?.querySelector("[data-friend-filter]");
    nextInput?.focus();
    if (position !== null) nextInput?.setSelectionRange(position, position);
  }
  if (target.name === "duration") {
    root()?.querySelector("[data-challenge-end-wrap]")?.classList.toggle("hidden", target.value !== "custom");
  }
  if (target.name === "startDate") {
    const endInput = root()?.querySelector('[name="endDate"]');
    if (endInput && endInput.value < target.value) endInput.value = target.value;
  }
}

function handleInput(event) {
  const target = event.target;
  if (!target.matches("[data-friend-filter]")) return;
  const value = target.value;
  const position = target.selectionStart;
  const container = target.closest(".emp-friends-content");
  const shown = state.friends.filter((friend) => String(friend.displayName || "").toLocaleLowerCase().includes(value.toLocaleLowerCase()));
  const list = container?.querySelector(".emp-friends-person-row");
  if (!list) return;
  const section = container.querySelector(".emp-friends-section-heading");
  const nextRows = shown.map(renderFriendRow).join("") || `<div class="emp-friends-muted">${tx("Geen resultaten", "No results")}</div>`;
  container.querySelectorAll(".emp-friends-person-row").forEach((row) => row.remove());
  section?.insertAdjacentHTML("afterend", nextRows);
  const nextInput = root()?.querySelector("[data-friend-filter]");
  nextInput?.focus();
  if (position !== null) nextInput?.setSelectionRange(position, position);
}

function handleKeydown(event) {
  if (event.key !== "Escape") return;
  if (state.profileUid) state.profileUid = "";
  else if (state.inviteOpen) state.inviteOpen = false;
  else if (state.challengeOpen) state.challengeOpen = false;
  else return;
  render();
}

window.renderFriendsPage = render;
window.refreshFriendsData = refresh;
window.getFriendsPulseSnapshot = () => {
  const activeUid = appContext().userId || auth.currentUser?.uid || "";
  if (activeUid && activeUid !== state.uid) {
    return { loading: true, hasFriends: false, items: [], error: "" };
  }
  return {
    loading: Boolean(activeUid && (state.loading || state.loadedUid !== activeUid)),
    hasFriends: state.friends.length > 0,
    error: state.error,
    items: state.feed.slice(0, 2).map((item) => ({
      id: item.id,
      author: authorFor(item),
      isOwn: item.authorId === state.uid,
      timeLabel: formatTime(item.createdAt),
      title: item.summaryPayload?.title || tx("Activiteit", "Activity"),
      summary: item.summaryPayload?.summary || "",
      kudosCount: Number(item.kudosCount) || 0,
      commentsCount: Number(item.commentsCount) || 0,
      isKudoed: Boolean(item.isKudoed),
      comments: Object.prototype.hasOwnProperty.call(state.comments, item.id)
        ? state.comments[item.id].map((comment) => ({
          ...comment,
          author: authorFor(comment)
        }))
        : null
    }))
  };
};
async function runPulseFriendAction(action, callback) {
  try {
    return (await callback()) !== false;
  } catch (error) {
    reportError(error, action);
    return false;
  }
}
window.toggleFriendKudoFromPulse = (feedId) => runPulseFriendAction("kudo", () => toggleKudo(feedId));
window.loadFriendCommentsFromPulse = (feedId) => runPulseFriendAction("comments", () => loadComments(feedId));
window.addFriendCommentFromPulse = (feedId, text) => runPulseFriendAction("add comment", () => addCommentText(feedId, text));
window.getFriendsPulseSummary = () => {
  const latest = state.feed[0];
  if (!state.friends.length) return { value: tx("Geen vrienden", "No friends"), detail: tx("Nodig vrienden uit", "Invite friends") };
  if (!latest) return { value: `${state.friends.length} ${tx("vrienden", "friends")}`, detail: tx("Nog geen gedeelde activiteit", "No shared activity yet") };
  const author = authorFor(latest);
  return {
    value: `${author.displayName} · ${formatTime(latest.createdAt)}`,
    detail: latest.summaryPayload?.title || tx("Activiteit", "Activity")
  };
};
window.getFriendDisplayName = (uid) => findFriend(uid)?.displayName || tx("Vriend", "Friend");
window.openFriendActivity = (feedId) => {
  state.tab = "feed";
  state.profileUid = "";
  state.highlightFeedId = feedId;
  window.switchV2027Tab?.("friends");
  requestAnimationFrame(() => document.getElementById(`friend-feed-${CSS.escape(feedId)}`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
};
window.publishFriendFeed = (payload) => {
  window.dispatchEvent(new CustomEvent("empulse:publish-friend-feed", { detail: payload }));
};
window.getFriendSharedGoals = () => [...(window.empulseFriendGoals || [])];
window.ensureFriendFeedForFocus = () => {
  const uid = appContext().userId || auth.currentUser?.uid || "";
  if (uid && state.loadedUid !== uid && !state.refreshPromise && !state.loading) void refresh();
};
window.ensureFriendsDataForPulse = window.ensureFriendFeedForFocus;

const friendsRoot = root();
friendsRoot?.addEventListener("click", handleClick);
friendsRoot?.addEventListener("submit", handleSubmit);
friendsRoot?.addEventListener("change", handleChange);
friendsRoot?.addEventListener("input", handleInput);
friendsRoot?.addEventListener("keydown", handleKeydown);
window.addEventListener("empulse:publish-friend-feed", (event) => {
  void run("publish shared activity", () => publishFeedItem(event.detail));
});
window.addEventListener("empulse:friends-feed-updated", () => {
  if (document.getElementById("empFocusView") && !document.getElementById("tabProgress")?.classList.contains("hidden")) {
    window.renderFocusPage?.();
  }
});
