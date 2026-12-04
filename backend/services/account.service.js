/**
 * Account deletion (DPDP). Policy:
 *  - ERASED: users, crew/organizers/employers profiles (+shortlist/shows), devices, notifications, otp, blocks, associations membership,
 *    the person's availability_requests/bookings (as recruiter or crew), reports they filed, their entries in other recruiters'
 *    shortlists/show rosters, legacy unmasked delivery logs; Firebase Auth user(s) (custom-token and phone-auth) are deleted and sessions revoked.
 *  - PRESERVED: audit_logs (ids only, for dispute handling) and reports filed AGAINST the person (anonymised) for moderation history.
 */
import { getDb, getAuthAdmin } from "../config/firebase.js";
import { audit } from "../lib/audit.js";

async function delWhere(col, field, val) { const s = await getDb().collection(col).where(field, "==", val).get(); for (const d of s.docs) await d.ref.delete(); return s.size; }
async function delSub(parent, id, sub) { const s = await getDb().collection(parent).doc(id).collection(sub).get(); for (const d of s.docs) await d.ref.delete(); }

export async function deleteAccount(user) {
  const db = getDb(), id = user.id;
  const counts = {};
  for (const sub of ["shortlist", "shows"]) await delSub("organizers", id, sub);
  for (const c of ["users", "crew", "organizers", "employers", "association_members", "otpCodes", "otpLimits", "whatsapp_sessions"]) await db.collection(c).doc(id).delete();
  counts.notifications = await delWhere("notifications", "userId", id);
  counts.devices = await delWhere("user_devices", "userId", id);
  counts.bookingsAsCrew = await delWhere("bookings", "crewId", id);
  counts.bookingsAsRecruiter = await delWhere("bookings", "organizerId", id);
  counts.requests = await delWhere("availability_requests", "recruiterId", id);
  counts.holdsAsCrew = await delWhere("date_holds", "crewId", id);
  counts.holdsAsRecruiter = await delWhere("date_holds", "recruiterId", id);
  counts.blocksMade = await delWhere("blocks", "blockerId", id);
  counts.blocksReceived = await delWhere("blocks", "blockedId", id);
  counts.reportsFiled = await delWhere("reports", "reporterId", id);
  // anonymise reports against the deleted profile; keep the moderation record
  const against = await db.collection("reports").where("reportedProfileId", "==", id).get();
  for (const d of against.docs) await d.ref.update({ reportedName: "Deleted user", reportedProfileId: "deleted_user" });
  // remove from other requests' pings
  const open = await db.collection("availability_requests").get();
  for (const d of open.docs) { const p = d.data().crewPings || []; if (p.some((x) => x.crewId === id)) await d.ref.update({ crewPings: p.filter((x) => x.crewId !== id) }); }
  // Other recruiters' shortlists (doc id = this phone id) and show rosters that list this person.
  // shortcut: scans every organizer, fine at launch scale; switch to a collectionGroup query once organizers number in the thousands.
  const orgs = await db.collection("organizers").get();
  counts.shortlistedBy = 0; counts.showSlots = 0;
  for (const o of orgs.docs) {
    if (o.id === id) continue;
    const sl = o.ref.collection("shortlist").doc(id);
    if ((await sl.get()).exists) { await sl.delete(); counts.shortlistedBy++; }
    const shows = await o.ref.collection("shows").get();
    for (const sh of shows.docs) {
      const slots = sh.data().crewSlots || [];
      if (slots.some((x) => x.crewId === id)) { await sh.ref.update({ crewSlots: slots.filter((x) => x.crewId !== id) }); counts.showSlots++; }
    }
  }
  // Legacy delivery logs written before phone masking stored full numbers.
  counts.deliveryLogs = 0;
  for (const [field, val] of [["to", id], ["to", `+${id}`], ["phone", id], ["phone", `+${id}`]]) counts.deliveryLogs += await delWhere("whatsapp_deliveries", field, val);
  try { await getAuthAdmin().revokeRefreshTokens(user.uid); await getAuthAdmin().deleteUser(user.uid); } catch (e) { if (e.code !== "auth/user-not-found") throw e; }
  // Mobile Firebase Phone Auth creates a separate Auth record (random uid) that also holds the phone number.
  const authAdmin = getAuthAdmin();
  if (typeof authAdmin.getUserByPhoneNumber === "function") {
    try {
      const phoneUser = await authAdmin.getUserByPhoneNumber(`+${id}`);
      if (phoneUser?.uid && phoneUser.uid !== user.uid) await authAdmin.deleteUser(phoneUser.uid);
    } catch (e) { if (e.code !== "auth/user-not-found") throw e; }
  }
  await audit("account_deleted", id, id, { counts });
  return { deleted: true };
}
