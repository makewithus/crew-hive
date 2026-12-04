/** Regression tests for the cca422b audit fixes. */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { boot } from "./helpers.js";

let t;
before(async () => { t = await boot(); });
after(async () => { await t.close(); });

const signAndCall = (body) => {
  const raw = JSON.stringify(body);
  const sig = crypto.createHmac("sha256", "test-secret").update(raw).digest("hex");
  return t.call("POST", "/whatsapp/webhook", { body, headers: { "x-signature": sig } });
};
const metaMsg = (msgId, from, text) => ({
  entry: [{ id: "WABA_SAME_FOR_EVERY_MESSAGE", changes: [{ value: { messages: [{ id: msgId, from, text: { body: text } }] } }] }],
});

describe("WhatsApp webhook dedup (Meta format)", () => {
  it("dedups on the message id, not the constant business-account entry id", async () => {
    const a = await signAndCall(metaMsg("wamid.A1", "919847099001", "Hi"));
    assert.equal(a.status, 200);
    assert.notEqual(a.data.duplicate, true);
    const b = await signAndCall(metaMsg("wamid.B2", "919847099002", "Hi"));
    assert.equal(b.status, 200);
    assert.notEqual(b.data.duplicate, true, "a different message must not be treated as a duplicate");
    const replay = await signAndCall(metaMsg("wamid.B2", "919847099002", "Hi"));
    assert.equal(replay.data.duplicate, true, "a true replay is still caught");
  });
});

describe("WhatsApp Yes/No reply", () => {
  it("ignores expired requests instead of failing the webhook", async () => {
    const id = "919847099010";
    await t.db.collection("users").doc(id).set({ name: "Late Crew", role: "crew", phone: `+${id}` });
    const past = new Date(Date.now() - 3600_000).toISOString();
    const b = await t.db.collection("bookings").add({ crewId: id, status: "pending", responseDeadline: past, date: "2027-01-10", createdAt: past });
    const r = await signAndCall({ id: "msg_yes_expired", from: `+${id}`, body: "yes" });
    assert.equal(r.status, 200);
    assert.equal((await t.db.collection("bookings").doc(b.id).get()).data().status, "pending", "expired booking is not answered");
  });
});

describe("Account deletion (DPDP)", () => {
  it("removes the person from other recruiters' shortlists, show rosters and legacy delivery logs", async () => {
    const crew = await t.login("+919811100777", "10.9.9.1");
    const crewId = "919811100777";
    assert.equal((await t.call("POST", "/crew/onboard", { token: crew.token, body: { name: "Gone Soon", role: "sound", city: "Kochi", consent: t.consent } })).status, 201);

    const org = t.db.collection("organizers").doc("919811100888");
    await org.set({ name: "Other Recruiter" });
    await org.collection("shortlist").doc(crewId).set({ crewId });
    await org.collection("shortlist").doc("919811100999").set({ crewId: "919811100999" });
    const show = await org.collection("shows").add({ title: "Gig", crewSlots: [{ crewId, role: "sound" }, { crewId: "919811100999", role: "light" }] });
    await t.db.collection("whatsapp_deliveries").add({ kind: "text", to: crewId, status: "accepted" });

    assert.equal((await t.call("DELETE", "/account", { token: crew.token })).status, 200);

    assert.equal((await org.collection("shortlist").doc(crewId).get()).exists, false);
    assert.equal((await org.collection("shortlist").doc("919811100999").get()).exists, true, "other crew untouched");
    const slots = (await org.collection("shows").doc(show.id).get()).data().crewSlots;
    assert.deepEqual(slots.map((s) => s.crewId), ["919811100999"]);
    assert.equal((await t.db.collection("whatsapp_deliveries").where("to", "==", crewId).get()).size, 0);
  });
});
