/**
 * backend/services/auth.service.js
 * OTP → Firebase custom token → ID/refresh token session. One identity (digits-only phone id) for web, mobile and WhatsApp.
 * Roles are NEVER accepted from the client; they come from users/{id} or the SUPER_ADMIN env allow-list.
 */

import crypto from "node:crypto";
import { normalizeIndianPhone, isValidIndianPhone, phoneToDocId } from "@crew-hive/shared";
import env from "../config/env.js";
import { getDb, getAuthAdmin, isMock, testHooks } from "../config/firebase.js";
import { Errors } from "../middleware/error.middleware.js";
import { hit } from "../middleware/rate-limiter.middleware.js";
import { normalizeRole } from "../middleware/auth.middleware.js";
import { deliverOtp } from "../integrations/otp-delivery.js";

const OTP_TTL = 10 * 60 * 1000;
const COOLDOWN = 30 * 1000;
const MAX_ATTEMPTS = 5;

const hashOtp = (id, otp) => crypto.createHmac("sha256", env.otp.pepper || "dev-pepper").update(`${id}:${otp}`).digest("hex");
const safeEq = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function cleanPhone(raw) {
  const p = normalizeIndianPhone(raw);
  if (!p || !isValidIndianPhone(p)) throw Errors.badRequest("Please provide a valid 10-digit Indian mobile number");
  return { phone: p, id: phoneToDocId(p) };
}

export async function sendOtp(rawPhone, { ip, deviceId } = {}) {
  const { id } = cleanPhone(rawPhone);
  // Per-IP and per-device limits (cost control). Per-phone limits live in durable otpLimits so verify/expiry cannot reset them.
  if (ip && hit(`otp-ip:${ip}`, env.otp.perIpMax, env.otp.windowMs).limited) throw Errors.rateLimited("Too many OTP requests from this network");
  if (deviceId && hit(`otp-dev:${deviceId}`, env.otp.perDeviceMax || 5, env.otp.windowMs).limited) throw Errors.rateLimited("Too many OTP requests from this device");

  const db = getDb();
  const limitRef = db.collection("otpLimits").doc(id);
  const codeRef = db.collection("otpCodes").doc(id);
  const now = Date.now();

  const isDevTestNumber = Boolean(
    !env.isProduction &&
    env.APP_ENV === "development" &&
    env.otp.allowTestOtp &&
    env.otp.testOtp &&
    (!env.otp.testPhoneId || id === env.otp.testPhoneId)
  );
  const otp = isDevTestNumber ? env.otp.testOtp : String(crypto.randomInt(100000, 1000000));

  // Read + check + write in one transaction so concurrent sends cannot slip past the cooldown or per-phone cap.
  await db.runTransaction(async (tx) => {
    const [prevLimit, prevCode] = await Promise.all([tx.get(limitRef), tx.get(codeRef)]);
    if (prevCode.exists) {
      const c = prevCode.data();
      if (now - (c.createdAt || 0) < COOLDOWN) {
        throw Errors.rateLimited(`Please wait ${Math.ceil((COOLDOWN - (now - c.createdAt)) / 1000)}s before requesting another OTP.`);
      }
    }
    let windowStart = now, sentCount = 0;
    if (prevLimit.exists) {
      const d = prevLimit.data();
      if (now - (d.windowStart || 0) < env.otp.windowMs) { windowStart = d.windowStart; sentCount = d.sentCount || 0; }
    }
    if (sentCount >= env.otp.perPhoneMax) throw Errors.rateLimited("Too many OTP requests for this number. Try again later.");
    tx.set(limitRef, { windowStart, sentCount: sentCount + 1, lastSentAt: now });
    tx.set(codeRef, { hash: hashOtp(id, otp), createdAt: now, expiresAt: now + OTP_TTL, attempts: 0 });
  });
  let delivery = { delivered: true, channel: isDevTestNumber ? "test_bypass" : "sms" };
  if (!isDevTestNumber) {
    delivery = await deliverOtp(id, otp);
  }
  if (!env.isTest && !env.isProduction) {
    console.log(`[Auth] OTP generated for ***${id.slice(-4)} (channel: ${delivery.channel})`);
  }
  return { cooldownSeconds: 30, expiresInSeconds: 600, delivered: delivery.delivered, channel: delivery.channel, ...(isDevTestNumber || env.otp.devEcho || env.isTest ? { devOtp: otp } : {}) };
}

async function claimsFor(id) {
  const db = getDb();
  const isSuper = env.superAdminIds.has(id);
  if (isSuper) return { role: "super_admin", approved: true, exists: true };
  const [org, user] = await Promise.all([
    db.collection("organizers").doc(id).get(),
    db.collection("users").doc(id).get(),
  ]);
  if (user.exists) {
    const role = normalizeRole(user.data().role);
    if (role === "admin") return { role: "admin", approved: true, exists: true };
  }
  if (org.exists) return { role: "organizer", approved: true, exists: true };
  if (!user.exists) return { role: null, approved: false, exists: false };
  const role = normalizeRole(user.data().role);
  return { role: role === "super_admin" ? null : role, approved: user.data().approved === true, exists: true };
}

async function exchange(customToken) {
  if (isMock()) return testHooks.auth().signInWithCustomToken(customToken);
  const host = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const base = host ? `http://${host}/identitytoolkit.googleapis.com` : "https://identitytoolkit.googleapis.com";
  const res = await fetch(`${base}/v1/accounts:signInWithCustomToken?key=${env.firebase.webApiKey || "emulator"}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: customToken, returnSecureToken: true }), signal: AbortSignal.timeout(10000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`session exchange failed: ${j?.error?.message || res.status}`);
  return { idToken: j.idToken, refreshToken: j.refreshToken, expiresIn: j.expiresIn };
}

export async function verifyOtp(rawPhone, otp) {
  const { id, phone } = cleanPhone(rawPhone);
  const db = getDb();
  const ref = db.collection("otpCodes").doc(id);
  const isDevTestNumber = Boolean(
    !env.isProduction &&
    env.APP_ENV === "development" &&
    env.otp.allowTestOtp &&
    env.otp.testOtp &&
    otp === env.otp.testOtp &&
    (!env.otp.testPhoneId || id === env.otp.testPhoneId)
  );

  const outcome = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) {
      if (isDevTestNumber) return { ok: true };
      return { ok: false, err: "missing" };
    }
    const d = snap.data();
    if (Date.now() > d.expiresAt && !isDevTestNumber) {
      tx.delete(ref);
      return { ok: false, err: "expired" };
    }
    if ((d.attempts || 0) >= MAX_ATTEMPTS && !isDevTestNumber) {
      tx.delete(ref);
      return { ok: false, err: "locked" };
    }
    if (!safeEq(hashOtp(id, String(otp || "")), d.hash) && !isDevTestNumber) {
      tx.update(ref, { attempts: (d.attempts || 0) + 1 });
      return { ok: false, err: "invalid" };
    }
    tx.delete(ref); // atomic single-use
    return { ok: true };
  });

  if (!outcome.ok) {
    if (outcome.err === "missing") throw Errors.unauthorized("OTP expired or not found. Please request a new one.");
    if (outcome.err === "expired") throw Errors.unauthorized("OTP has expired. Please request a new one.");
    if (outcome.err === "locked") throw Errors.rateLimited("Too many incorrect attempts. Request a new code.");
    throw Errors.unauthorized("Incorrect OTP. Please check and try again.");
  }

  const claims = await claimsFor(id);
  if (!env.isTest) {
    console.log(`[Auth] OTP verified for ***${id.slice(-4)} (role: ${claims.role || "none"}, approved: ${claims.approved}, isNewUser: ${!claims.exists})`);
  }
  const customToken = await getAuthAdmin().createCustomToken(id, { phone, ...(claims.role ? { role: claims.role } : {}), ...(claims.approved ? { approved: true } : {}) });
  const session = await exchange(customToken);
  return { customToken, ...session, user: { id, phone, ...claims }, isNewUser: !claims.exists };
}

export async function firebaseLogin(idToken) {
  let decoded;
  try {
    decoded = await getAuthAdmin().verifyIdToken(idToken, true);
  } catch {
    throw Errors.unauthorized("Invalid or expired Firebase authentication token.");
  }
  const rawPhone = decoded.phone_number;
  if (!rawPhone) throw Errors.badRequest("Firebase account does not have a verified phone number.");
  const { id, phone } = cleanPhone(rawPhone);
  const claims = await claimsFor(id);
  if (!env.isTest) {
    console.log(`[Auth] Firebase Phone Auth verified for ***${id.slice(-4)} (role: ${claims.role || "none"}, approved: ${claims.approved}, isNewUser: ${!claims.exists})`);
  }
  const customToken = await getAuthAdmin().createCustomToken(id, { phone, ...(claims.role ? { role: claims.role } : {}), ...(claims.approved ? { approved: true } : {}) });
  const session = await exchange(customToken);
  return { customToken, ...session, user: { id, phone, ...claims }, isNewUser: !claims.exists };
}

export async function refresh(refreshToken) {
  try {
    if (isMock()) return await testHooks.auth().refreshSession(refreshToken);
    const host = process.env.FIREBASE_AUTH_EMULATOR_HOST;
    const base = host ? `http://${host}/securetoken.googleapis.com` : "https://securetoken.googleapis.com";
    const res = await fetch(`${base}/v1/token?key=${env.firebase.webApiKey || "emulator"}`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(refreshToken)}`, signal: AbortSignal.timeout(10000),
    });
    const j = await res.json();
    if (!res.ok) throw new Error(j?.error?.message || "refresh failed");
    return { idToken: j.id_token, refreshToken: j.refresh_token, expiresIn: j.expires_in };
  } catch { throw Errors.unauthorized("Session expired. Please sign in again."); }
}

export async function logout(user) { await getAuthAdmin().revokeRefreshTokens(user.uid); }

export async function me(user) {
  const claims = await claimsFor(user.id);
  return { id: user.id, phone: user.phone, ...claims };
}

export default { sendOtp, verifyOtp, refresh, logout, me };
