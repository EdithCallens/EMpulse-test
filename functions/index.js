const { onCall, HttpsError } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");

if (!admin.apps.length) {
  admin.initializeApp();
}

const VALID_ROLES = new Set(["admin", "basic", "licensed", "testers"]);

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