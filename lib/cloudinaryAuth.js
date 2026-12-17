import crypto from "node:crypto";

const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || "accounts-b8f3d";
const FIREBASE_ISSUER = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
const FIREBASE_KEYS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

let signingKeys = null;
let signingKeysExpireAt = 0;

export const FINANCE_READ_ROLES = [
  "ceo_director", "accountant", "cfo", "monitor_1", "monitor_2", "business_development_manager",
];
export const FINANCE_EDIT_ROLES = [
  "ceo_director", "accountant", "cfo", "business_development_manager",
];

async function getSigningKey(kid) {
  if (!signingKeys || Date.now() >= signingKeysExpireAt) {
    const response = await fetch(FIREBASE_KEYS_URL);
    if (!response.ok) throw new Error("Firebase public keys could not be loaded.");
    const body = await response.json();
    signingKeys = body.keys || [];
    const maxAge = Number(/max-age=(\d+)/i.exec(response.headers.get("cache-control") || "")?.[1] || 3600);
    signingKeysExpireAt = Date.now() + maxAge * 1000;
  }
  return signingKeys.find((key) => key.kid === kid && key.kty === "RSA");
}

async function verifyFirebaseIdToken(token) {
  const parts = token.split(".");
  if (parts.length !== 3) throw Object.assign(new Error("Sign in is required."), { status: 401 });
  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  let header;
  let claims;
  try {
    header = JSON.parse(Buffer.from(encodedHeader, "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
  } catch {
    throw Object.assign(new Error("Invalid sign-in token."), { status: 401 });
  }
  if (header.alg !== "RS256" || !header.kid) {
    throw Object.assign(new Error("Invalid sign-in token."), { status: 401 });
  }
  const jwk = await getSigningKey(header.kid);
  if (!jwk) throw Object.assign(new Error("Invalid sign-in token."), { status: 401 });
  const publicKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
  const validSignature = crypto.verify(
    "RSA-SHA256",
    Buffer.from(`${encodedHeader}.${encodedPayload}`),
    publicKey,
    Buffer.from(encodedSignature, "base64url"),
  );
  const now = Math.floor(Date.now() / 1000);
  if (!validSignature || claims.aud !== FIREBASE_PROJECT_ID || claims.iss !== FIREBASE_ISSUER
      || typeof claims.sub !== "string" || !claims.sub || claims.exp <= now || claims.iat > now + 300) {
    throw Object.assign(new Error("Sign in is required."), { status: 401 });
  }
  return claims;
}

export async function getFirestoreDocument(documentPath, token) {
  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/${documentPath}`;
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (response.status === 404) return null;
  if (!response.ok) throw Object.assign(new Error("You do not have access to this invoice."), { status: 403 });
  return response.json();
}

export async function requireFirebaseUser(request, allowedRoles) {
  const token = /^Bearer\s+(.+)$/i.exec(request.headers.authorization || "")?.[1];
  if (!token) throw Object.assign(new Error("Sign in is required."), { status: 401 });
  const claims = await verifyFirebaseIdToken(token);
  const profile = await getFirestoreDocument(`users/${encodeURIComponent(claims.sub)}`, token);
  const fields = profile?.fields || {};
  const active = fields.active?.booleanValue !== false;
  const role = fields.role?.stringValue || "";
  if (!active || !allowedRoles.includes(role)) {
    throw Object.assign(new Error("Your account cannot upload or view invoices."), { status: 403 });
  }
  return { uid: claims.sub, email: claims.email || "", role, token };
}

export function sendApiError(response, error) {
  const status = Number(error?.status) || 500;
  response.status(status).json({ error: status === 500 ? "The invoice service is temporarily unavailable." : error.message });
}
