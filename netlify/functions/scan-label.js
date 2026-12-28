const FIREBASE_PROJECT_ID = "empulse-1c521";

async function verifyFirebaseToken(authHeader) {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const idToken = authHeader.slice(7).trim();
  if (!idToken) return null;

  const apiKey = process.env.FIREBASE_WEB_API_KEY;
  if (!apiKey) {
    throw new Error("FIREBASE_WEB_API_KEY ontbreekt in Netlify Environment Variables");
  }

  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken }),
    }
  );

  if (!res.ok) return null;
  const data = await res.json();
  return data.users?.[0] || null;
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: JSON.stringify({ error: "Method not allowed" }) };
  }

  try {
    const user = await verifyFirebaseToken(event.headers.authorization || event.headers.Authorization);
    if (!user) {
      return { statusCode: 401, body: JSON.stringify({ error: "Niet geautoriseerd. Log eerst in." }) };
    }

    const body = JSON.parse(event.body || "{}");
    const { imageBase64, mimeType = "image/jpeg", lang = "nl" } = body;

    if (!imageBase64 || typeof imageBase64 !== "string") {
      return { statusCode: 400, body: JSON.stringify({ error: "Geen afbeelding meegegeven." }) };
    }

    const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
    if (!allowedTypes.includes(mimeType)) {
      return { statusCode: 400, body: JSON.stringify({ error: "Ongeldig bestandstype." }) };
    }

    // Ruwe check: max ~4 MB base64
    if (imageBase64.length > 5_500_000) {
      return { statusCode: 413, body: JSON.stringify({ error: "Afbeelding is te groot (max 4 MB)." }) };
    }

    const geminiKey = process.env.GEMINI_API_KEY;
    if (!geminiKey) {
      return { statusCode: 500, body: JSON.stringify({ error: "GEMINI_API_KEY niet geconfigureerd." }) };
    }

    const prompt =
      lang === "en"
        ? "Read this nutrition label and return ONLY valid JSON with values per 100g/100ml: { name, kcal, protein, carbs, fat, fiber, salt }. Use null if unknown."
        : "Lees dit voedingsetiket en geef ALLEEN geldige JSON terug met waarden per 100g/100ml: { name, kcal, protein, carbs, fat, fiber, salt }. Gebruik null als iets ontbreekt.";

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                { inline_data: { mime_type: mimeType, data: imageBase64 } },
              ],
            },
          ],
          generationConfig: {
            response_mime_type: "application/json",
            temperature: 0.1,
          },
        }),
      }
    );

    if (!geminiRes.ok) {
      const errText = await geminiRes.text();
      console.error("Gemini API error:", errText);
      return { statusCode: 502, body: JSON.stringify({ error: "AI-analyse mislukt." }) };
    }

    const geminiData = await geminiRes.json();
    const rawText = geminiData.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const parsed = JSON.parse(rawText);

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ok: true, uid: user.localId, data: parsed }),
    };
  } catch (err) {
    console.error("scan-label error:", err);
    return { statusCode: 500, body: JSON.stringify({ error: "Interne serverfout." }) };
  }
};