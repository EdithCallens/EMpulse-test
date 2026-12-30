const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const admin = require("firebase-admin");
const { randomUUID } = require("node:crypto");

if (!admin.apps.length) {
  admin.initializeApp();
}

const VALID_ROLES = new Set(["admin", "basic", "licensed", "testers"]);
const FRIEND_SEARCH_LIMIT = 12;
const CHALLENGE_TYPES = new Set(["steps", "workouts", "cardio_minutes", "nutrition_streak"]);
const db = admin.firestore();
const fieldValue = admin.firestore.FieldValue;

function requireUser(request) {
  if (!request.auth?.uid) {
    throw new HttpsError("unauthenticated", "Je moet ingelogd zijn.");
  }
  return request.auth.uid;
}

function cleanText(value, maxLength = 80) {
  return String(value || "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, maxLength);
}

function pairKey(firstUid, secondUid) {
  return [firstUid, secondUid].sort().join("__");
}

function safePhotoUrl(value) {
  const url = cleanText(value, 2048);
  return /^https:\/\//i.test(url) ? url : "";
}

async function enforceSocialRateLimit(uid, action, maxPerMinute) {
  const ref = db.doc(`socialRateLimits/${uid}_${action}`);
  const now = Date.now();
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const previous = snapshot.data() || {};
    const activeWindow = now - Number(previous.windowStart || 0) < 60_000;
    const count = activeWindow ? Number(previous.count || 0) + 1 : 1;
    if (count > maxPerMinute) {
      throw new HttpsError("resource-exhausted", "Probeer het over een minuut opnieuw.");
    }
    transaction.set(ref, { windowStart: activeWindow ? previous.windowStart : now, count });
  });
}

async function getDirectoryProfile(uid) {
  const [directory, authUser] = await Promise.all([
    db.doc(`publicProfiles/${uid}`).get(),
    admin.auth().getUser(uid)
  ]);
  const profile = directory.data() || {};
  return {
    uid,
    displayName: cleanText(profile.displayName || authUser.displayName || "EMpulse gebruiker", 80),
    photoURL: safePhotoUrl(profile.photoURL || authUser.photoURL || "")
  };
}

function challengeDate(value) {
  const text = String(value || "");
  const parsed = new Date(`${text}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)
    || Number.isNaN(parsed.getTime())
    || parsed.toISOString().slice(0, 10) !== text) {
    throw new HttpsError("invalid-argument", "Ongeldige challengedeadline.");
  }
  return text;
}

exports.setUserRole = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Je moet ingelogd zijn.");
  }

  const callerRole = request.auth.token?.role;
  if (callerRole !== "admin") {
    throw new HttpsError("permission-denied", "Alleen admins mogen rollen wijzigen.");
  }

  const targetUid = String(request.data?.uid || "").trim();
  const nextRole = String(request.data?.role || "").trim().toLowerCase();

  if (!targetUid || !VALID_ROLES.has(nextRole)) {
    throw new HttpsError("invalid-argument", "Ongeldige uid of rol.");
  }

  const userRecord = await admin.auth().getUser(targetUid);
  const existingClaims = userRecord.customClaims || {};

  await admin.auth().setCustomUserClaims(targetUid, {
    ...existingClaims,
    role: nextRole
  });

  await admin.firestore()
    .doc(`users/${targetUid}`)
    .set(
      {
        profile: {
          role: nextRole
        },
        roleUpdatedAt: admin.firestore.FieldValue.serverTimestamp()
      },
      { merge: true }
    );

  return { ok: true, uid: targetUid, role: nextRole };
});

exports.syncPublicProfile = onCall(async (request) => {
  const uid = requireUser(request);
  const name = cleanText(request.data?.displayName, 80);
  const discoverable = request.data?.discoverable === true;
  const allowFriendRequests = request.data?.allowFriendRequests !== false;
  const authUser = await admin.auth().getUser(uid);
  const userRef = db.doc(`users/${uid}`);
  const userSnapshot = await userRef.get();
  const storedName = userSnapshot.data()?.profile?.displayName;
  const displayName = name || cleanText(storedName || authUser.displayName || "EMpulse gebruiker", 80);
  const photoURL = safePhotoUrl(authUser.photoURL || "");
  const profile = {
    uid,
    displayName,
    photoURL,
    discoverable,
    allowFriendRequests,
    updatedAt: fieldValue.serverTimestamp()
  };

  await db.doc(`publicProfiles/${uid}`).set(profile);
  const searchableRef = db.doc(`searchableProfiles/${uid}`);
  if (discoverable) {
    await searchableRef.set({
      uid,
      displayName,
      photoURL,
      allowFriendRequests,
      nameKey: displayName.toLocaleLowerCase("nl").normalize("NFKD").replace(/\p{Diacritic}/gu, ""),
      updatedAt: fieldValue.serverTimestamp()
    });
  } else {
    await searchableRef.delete();
  }

  return { ok: true };
});

exports.searchPeople = onCall(async (request) => {
  const uid = requireUser(request);
  await enforceSocialRateLimit(uid, "search", 20);
  const term = cleanText(request.data?.term, 120);
  if (term.length < 2) {
    throw new HttpsError("invalid-argument", "Geef minstens twee tekens op.");
  }

  let candidates = [];
  if (term.includes("@")) {
    try {
      const match = await admin.auth().getUserByEmail(term.toLowerCase());
      const profileSnapshot = await db.doc(`publicProfiles/${match.uid}`).get();
      if (match.uid !== uid && profileSnapshot.data()?.allowFriendRequests !== false) {
        candidates = [{ uid: match.uid, displayName: cleanText(profileSnapshot.data()?.displayName || match.displayName || "EMpulse gebruiker", 80), photoURL: safePhotoUrl(profileSnapshot.data()?.photoURL || match.photoURL || "") }];
      }
    } catch (error) {
      if (error.code !== "auth/user-not-found") throw error;
    }
  } else {
    const nameKey = term.toLocaleLowerCase("nl").normalize("NFKD").replace(/\p{Diacritic}/gu, "");
    const results = await db.collection("searchableProfiles")
      .orderBy("nameKey")
      .startAt(nameKey)
      .endAt(`${nameKey}\uf8ff`)
      .limit(FRIEND_SEARCH_LIMIT + 1)
      .get();
    candidates = results.docs
      .map((entry) => entry.data())
      .filter((profile) => profile.uid !== uid && profile.allowFriendRequests !== false)
      .slice(0, FRIEND_SEARCH_LIMIT)
      .map((profile) => ({
        uid: profile.uid,
        displayName: cleanText(profile.displayName, 80),
        photoURL: safePhotoUrl(profile.photoURL)
      }));
  }

  return { people: candidates };
});

exports.sendFriendRequest = onCall(async (request) => {
  const fromUserId = requireUser(request);
  const toUserId = cleanText(request.data?.toUserId, 128);
  if (!toUserId || toUserId === fromUserId) {
    throw new HttpsError("invalid-argument", "Kies een andere gebruiker.");
  }
  await enforceSocialRateLimit(fromUserId, "request", 8);

  const [sender, recipient, userSnapshot] = await Promise.all([
    getDirectoryProfile(fromUserId),
    getDirectoryProfile(toUserId),
    db.doc(`publicProfiles/${toUserId}`).get()
  ]);
  if (userSnapshot.data()?.allowFriendRequests === false) {
    throw new HttpsError("permission-denied", "Deze gebruiker ontvangt geen vriendschapsverzoeken.");
  }

  const id = pairKey(fromUserId, toUserId);
  const requestRef = db.doc(`friendRequests/${id}`);
  const friendshipRef = db.doc(`friendships/${id}`);
  await db.runTransaction(async (transaction) => {
    const [existingRequest, friendship] = await Promise.all([
      transaction.get(requestRef),
      transaction.get(friendshipRef)
    ]);
    if (friendship.exists && friendship.data()?.status === "accepted") {
      throw new HttpsError("already-exists", "Jullie zijn al vrienden.");
    }
    if (existingRequest.exists && existingRequest.data()?.status === "pending") {
      throw new HttpsError("already-exists", "Er staat al een vriendschapsverzoek open.");
    }
    transaction.set(requestRef, {
      fromUserId,
      toUserId,
      fromProfile: sender,
      toProfile: recipient,
      status: "pending",
      createdAt: fieldValue.serverTimestamp(),
      respondedAt: null
    });
  });

  return { ok: true };
});

exports.respondToFriendRequest = onCall(async (request) => {
  const uid = requireUser(request);
  const requestId = cleanText(request.data?.requestId, 160);
  const accept = request.data?.accept === true;
  if (!requestId) throw new HttpsError("invalid-argument", "Verzoek ontbreekt.");

  const requestRef = db.doc(`friendRequests/${requestId}`);
  await db.runTransaction(async (transaction) => {
    const requestSnapshot = await transaction.get(requestRef);
    const friendRequest = requestSnapshot.data();
    if (!friendRequest || friendRequest.toUserId !== uid || friendRequest.status !== "pending") {
      throw new HttpsError("permission-denied", "Dit verzoek kan niet meer worden gewijzigd.");
    }

    const fromUserId = friendRequest.fromUserId;
    const friendshipRef = db.doc(`friendships/${pairKey(fromUserId, uid)}`);
    const fromFriendRef = db.doc(`users/${fromUserId}/friends/${uid}`);
    const toFriendRef = db.doc(`users/${uid}/friends/${fromUserId}`);
    const [fromProfile, toProfile] = await Promise.all([
      transaction.get(db.doc(`publicProfiles/${fromUserId}`)),
      transaction.get(db.doc(`publicProfiles/${uid}`))
    ]);

    transaction.update(requestRef, {
      status: accept ? "accepted" : "declined",
      respondedAt: fieldValue.serverTimestamp()
    });
    if (accept) {
      const since = admin.firestore.Timestamp.now();
      transaction.set(friendshipRef, {
        userIds: [fromUserId, uid],
        status: "accepted",
        since
      });
      transaction.set(fromFriendRef, {
        ...getCachedProfile(uid, toProfile.data(), friendRequest.toProfile),
        since,
        lastActivity: null,
        streakDays: 0
      });
      transaction.set(toFriendRef, {
        ...getCachedProfile(fromUserId, fromProfile.data(), friendRequest.fromProfile),
        since,
        lastActivity: null,
        streakDays: 0
      });
    }
  });
  return { ok: true, status: accept ? "accepted" : "declined" };
});

exports.cancelFriendRequest = onCall(async (request) => {
  const uid = requireUser(request);
  const requestId = cleanText(request.data?.requestId, 160);
  const ref = db.doc(`friendRequests/${requestId}`);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const friendRequest = snapshot.data();
    if (!friendRequest || friendRequest.fromUserId !== uid || friendRequest.status !== "pending") {
      throw new HttpsError("permission-denied", "Dit verzoek kan niet meer worden ingetrokken.");
    }
    transaction.delete(ref);
  });
  return { ok: true };
});

function getCachedProfile(uid, directory, requestSnapshot) {
  return {
    uid,
    displayName: cleanText(directory?.displayName || requestSnapshot?.displayName || "EMpulse gebruiker", 80),
    photoURL: safePhotoUrl(directory?.photoURL || requestSnapshot?.photoURL || "")
  };
}

exports.removeFriend = onCall(async (request) => {
  const uid = requireUser(request);
  const friendId = cleanText(request.data?.friendId, 128);
  if (!friendId || friendId === uid) throw new HttpsError("invalid-argument", "Ongeldige vriend.");

  const id = pairKey(uid, friendId);
  const friendshipRef = db.doc(`friendships/${id}`);
  const firstFriendRef = db.doc(`users/${uid}/friends/${friendId}`);
  const secondFriendRef = db.doc(`users/${friendId}/friends/${uid}`);
  await db.runTransaction(async (transaction) => {
    const friendship = await transaction.get(friendshipRef);
    if (!friendship.exists
      || !friendship.data()?.userIds?.includes(uid)
      || !friendship.data()?.userIds?.includes(friendId)) {
      throw new HttpsError("not-found", "Vriendschap niet gevonden.");
    }
    transaction.delete(friendshipRef);
    transaction.delete(firstFriendRef);
    transaction.delete(secondFriendRef);
  });
  return { ok: true };
});

exports.createChallenge = onCall(async (request) => {
  const uid = requireUser(request);
  const type = cleanText(request.data?.type, 40);
  const title = cleanText(request.data?.title, 80);
  const targetValue = Number(request.data?.targetValue);
  const startDate = challengeDate(request.data?.startDate);
  const endDate = challengeDate(request.data?.endDate);
  const invitedIds = Array.isArray(request.data?.friendIds)
    ? [...new Set(request.data.friendIds.map((friendId) => cleanText(friendId, 128)).filter(Boolean))]
    : [];

  if (!CHALLENGE_TYPES.has(type) || !title || !Number.isInteger(targetValue) || targetValue <= 0 || targetValue > 1_000_000 || invitedIds.length > 20 || invitedIds.includes(uid)) {
    throw new HttpsError("invalid-argument", "Controleer het type, doel en de uitgenodigde vrienden.");
  }
  const duration = Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`);
  const today = new Date().toISOString().slice(0, 10);
  if (endDate < today || duration < 0 || duration > 90 * 24 * 60 * 60 * 1000) {
    throw new HttpsError("invalid-argument", "Een challenge duurt maximaal 90 dagen.");
  }

  const challengeRef = db.collection("challenges").doc(randomUUID());
  const inviteStatuses = Object.fromEntries(invitedIds.map((friendId) => [friendId, "pending"]));
  const friendRefs = invitedIds.map((friendId) => db.doc(`friendships/${pairKey(uid, friendId)}`));
  await db.runTransaction(async (transaction) => {
    for (const friendRef of friendRefs) {
      const friendship = await transaction.get(friendRef);
      if (!friendship.exists || friendship.data()?.status !== "accepted" || !friendship.data()?.userIds?.includes(uid)) {
        throw new HttpsError("permission-denied", "Challenges kunnen alleen met vrienden worden gedeeld.");
      }
    }
    transaction.set(challengeRef, {
      ownerId: uid,
      title,
      type,
      targetValue,
      startDate,
      endDate,
      participantIds: [uid],
      invitedIds,
      inviteStatus: inviteStatuses,
      progressByUser: { [uid]: { value: 0, updatedAt: fieldValue.serverTimestamp() } },
      status: "active",
      createdAt: fieldValue.serverTimestamp()
    });
  });
  return { ok: true, challengeId: challengeRef.id };
});

exports.respondToChallenge = onCall(async (request) => {
  const uid = requireUser(request);
  const challengeId = cleanText(request.data?.challengeId, 160);
  const accept = request.data?.accept === true;
  const today = new Date().toISOString().slice(0, 10);
  const ref = db.doc(`challenges/${challengeId}`);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const challenge = snapshot.data();
    if (!challenge || !challenge.invitedIds?.includes(uid) || challenge.inviteStatus?.[uid] !== "pending") {
      throw new HttpsError("permission-denied", "Deze uitnodiging kan niet meer worden gewijzigd.");
    }
    if (accept && (challenge.status !== "active" || challenge.endDate < today)) {
      throw new HttpsError("failed-precondition", "Deze challenge is niet meer actief.");
    }
    transaction.update(ref, {
      [`inviteStatus.${uid}`]: accept ? "accepted" : "declined",
      ...(accept ? {
        participantIds: fieldValue.arrayUnion(uid),
        [`progressByUser.${uid}`]: { value: 0, updatedAt: fieldValue.serverTimestamp() }
      } : {})
    });
  });
  return { ok: true };
});

exports.updateChallengeProgress = onCall(async (request) => {
  const uid = requireUser(request);
  const challengeId = cleanText(request.data?.challengeId, 160);
  const value = Number(request.data?.value);
  if (!challengeId || !Number.isInteger(value) || value < 0 || value > 1_000_000) {
    throw new HttpsError("invalid-argument", "Ongeldige voortgang.");
  }
  const ref = db.doc(`challenges/${challengeId}`);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const challenge = snapshot.data();
    const today = new Date().toISOString().slice(0, 10);
    if (!challenge || challenge.status !== "active" || !challenge.participantIds?.includes(uid)
      || challenge.startDate > today || challenge.endDate < today) {
      throw new HttpsError("permission-denied", "Je neemt niet deel aan deze actieve challenge.");
    }
    transaction.update(ref, {
      [`progressByUser.${uid}`]: {
        value: Math.min(value, Number(challenge.targetValue)),
        updatedAt: fieldValue.serverTimestamp()
      }
    });
  });
  return { ok: true };
});

exports.updateFriendActivityCache = onDocumentCreated("feedItems/{itemId}", async (event) => {
  const item = event.data?.data();
  if (!item || item.visibility !== "friends" || !item.authorId) return;
  const friendships = await db.collection("friendships")
    .where("userIds", "array-contains", item.authorId)
    .get();
  const lastActivity = item.createdAt || fieldValue.serverTimestamp();
  for (let offset = 0; offset < friendships.docs.length; offset += 400) {
    const batch = db.batch();
    friendships.docs.slice(offset, offset + 400).forEach((friendship) => {
      const friendId = friendship.data().userIds.find((uid) => uid !== item.authorId);
      if (friendId) {
        batch.set(db.doc(`users/${friendId}/friends/${item.authorId}`), { lastActivity }, { merge: true });
      }
    });
    await batch.commit();
  }
});