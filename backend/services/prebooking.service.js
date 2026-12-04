/**
 * backend/services/prebooking.service.js — Pre-bookings with date holds (F7 [P2]).
 * Feature-flagged behind PRE_BOOKINGS_ENABLED (disabled by default).
 */
import { getDb } from "../config/firebase.js";
import { Errors } from "../middleware/error.middleware.js";
import { gate } from "./feature.service.js";
import { audit } from "../lib/audit.js";
import { notify } from "./notification.service.js";

const now = () => new Date().toISOString();
const HOLD_HOURS = 48;

export function isPrebookingEnabled() {
  return process.env.PRE_BOOKINGS_ENABLED === "true";
}

function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  const s1 = String(aStart || ""), e1 = String(aEnd || aStart || "");
  const s2 = String(bStart || ""), e2 = String(bEnd || bStart || "");
  return Boolean(s1 && s2 && s1 <= e2 && s2 <= e1);
}

export async function createDateHold(user, { crewId, date, endDate, eventName, location, notes, offeredRate }) {
  if (!isPrebookingEnabled()) {
    throw Errors.badRequest("Pre-bookings feature is currently disabled.");
  }
  await gate(user, "pre_bookings");
  const db = getDb();
  const cId = String(crewId || "").replace(/\D/g, "");
  if (!cId) throw Errors.badRequest("crewId is required");
  if (!date || !/^\d{4}-\d{2}-\d{2}/.test(String(date).trim())) throw Errors.badRequest("date (YYYY-MM-DD) is required");
  const startStr = String(date).trim().slice(0, 10);
  const endStr = endDate ? String(endDate).trim().slice(0, 10) : startStr;
  if (endStr < startStr) throw Errors.badRequest("endDate must not be before start date");

  let parsedRate = null;
  if (offeredRate !== undefined && offeredRate !== null && offeredRate !== "") {
    const n = Number(offeredRate);
    if (!Number.isFinite(n) || n < 0) throw Errors.badRequest("offeredRate must be a positive number");
    parsedRate = n;
  }

  const [crewSnap, userSnap, blockAB, blockBA] = await Promise.all([
    db.collection("crew").doc(cId).get(),
    db.collection("users").doc(cId).get(),
    db.collection("blocks").doc(`${user.id}_${cId}`).get(),
    db.collection("blocks").doc(`${cId}_${user.id}`).get(),
  ]);
  const isApprovedCrew =
    crewSnap.data()?.approved === true ||
    crewSnap.data()?.status === "approved" ||
    userSnap.data()?.approved === true;
  if (!crewSnap.exists || crewSnap.data().hidden || crewSnap.data().status === "rejected" || !isApprovedCrew) {
    throw Errors.notFound("Crew profile not found");
  }
  if (blockAB.exists || blockBA.exists) {
    throw Errors.forbidden("Cannot create date hold for a blocked profile.");
  }

  const expiresAt = new Date(Date.now() + HOLD_HOURS * 3600_000).toISOString();
  const ts = now();
  const holdData = {
    recruiterId: user.id,
    crewId: cId,
    date: startStr,
    endDate: endStr,
    eventName: String(eventName || "").slice(0, 120),
    location: String(location || "").slice(0, 120),
    notes: String(notes || "").slice(0, 500),
    offeredRate: parsedRate,
    status: "pending",
    holdExpiresAt: expiresAt,
    createdAt: ts,
    updatedAt: ts,
  };

  const holdRef = db.collection("date_holds").doc();
  await db.runTransaction(async (tx) => {
    const [existingHolds, existingBookings] = await Promise.all([
      tx.get(db.collection("date_holds").where("crewId", "==", cId)),
      tx.get(db.collection("bookings").where("crewId", "==", cId)),
    ]);

    for (const doc of existingHolds.docs) {
      const h = doc.data();
      const activePending = ["pending", "held"].includes(h.status) && (h.holdExpiresAt || "") > ts;
      if ((h.status === "accepted" || activePending) && rangesOverlap(startStr, endStr, h.date, h.endDate)) {
        throw Errors.conflict("Crew already has an active hold or confirmed booking on this date.");
      }
    }
    for (const doc of existingBookings.docs) {
      const b = doc.data();
      if (["accepted", "confirmed_match"].includes(b.status) && rangesOverlap(startStr, endStr, b.date, b.date)) {
        throw Errors.conflict("Crew already has a confirmed booking on this date.");
      }
    }

    tx.set(holdRef, holdData);
  });

  await notify(cId, {
    type: "date_hold",
    title: "New 48h Date Hold Request",
    body: `${holdData.eventName || "Event"} on ${startStr}. Please accept or decline within 48 hours.`,
    data: { holdId: holdRef.id },
  });
  await audit("date_hold_created", user.id, holdRef.id, { crewId: cId, date: startStr });
  return { id: holdRef.id, ...holdData };
}

export async function listDateHolds(user) {
  if (!isPrebookingEnabled()) {
    throw Errors.badRequest("Pre-bookings feature is currently disabled.");
  }
  const db = getDb();
  const isRecruiter = user.role === "organizer" || user.role === "recruiter";
  if (isRecruiter) await gate(user, "pre_bookings");
  const field = isRecruiter ? "recruiterId" : "crewId";
  const snap = await db.collection("date_holds").where(field, "==", user.id).get();
  const holds = [];
  for (const d of snap.docs) {
    const data = d.data();
    let status = data.status;
    if (status === "pending" && data.holdExpiresAt && data.holdExpiresAt < now()) {
      status = "expired";
      d.ref.update({ status: "expired", updatedAt: now() }).catch(() => {});
    }
    holds.push({ id: d.id, ...data, status });
  }
  return holds;
}

export async function updateDateHoldStatus(user, holdId, newStatus) {
  if (!isPrebookingEnabled()) {
    throw Errors.badRequest("Pre-bookings feature is currently disabled.");
  }
  if (!holdId) throw Errors.badRequest("holdId is required");
  const db = getDb();
  const ref = db.collection("date_holds").doc(holdId);
  const snap = await ref.get();
  if (!snap.exists) throw Errors.notFound("Date hold not found");
  const hold = snap.data();

  if (hold.status === "pending" && hold.holdExpiresAt && hold.holdExpiresAt < now()) {
    await ref.update({ status: "expired", updatedAt: now() });
    throw Errors.gone("Date hold has expired and cannot be updated");
  }

  if (!["accepted", "declined", "cancelled"].includes(newStatus)) {
    throw Errors.badRequest("Invalid status transition");
  }

  // Only crew can accept/decline; only recruiter can cancel
  if (["accepted", "declined"].includes(newStatus) && user.id !== hold.crewId) {
    throw Errors.forbidden("Only the invited crew can accept or decline this hold");
  }
  if (newStatus === "cancelled" && user.id !== hold.recruiterId) {
    throw Errors.forbidden("Only the booking recruiter can cancel this hold");
  }

  await ref.update({ status: newStatus, updatedAt: now() });
  const recipientId = newStatus === "cancelled" ? hold.crewId : hold.recruiterId;
  await notify(recipientId, {
    type: "date_hold_update",
    title: `Date Hold ${newStatus}`,
    body: `Date hold for ${hold.eventName || hold.date} was ${newStatus}.`,
    data: { holdId, status: newStatus },
  });
  await audit(`date_hold_${newStatus}`, user.id, holdId, {});
  return { id: holdId, status: newStatus };
}

