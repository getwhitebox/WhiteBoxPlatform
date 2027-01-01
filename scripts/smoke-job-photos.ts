// Smoke test for trip photos (no database needed):
//   npx tsx --conditions=react-server scripts/smoke-job-photos.ts
import "dotenv/config";
import assert from "node:assert/strict";
import { composePhotoMessage, parseJobPhotos, photosForText } from "@/server/job-photos";
import { toE164 } from "@/lib/sms";

const co = "11111111-1111-4111-8111-111111111111";
const job = "22222222-2222-4222-8222-222222222222";
const good = `${co}/jobs/${job}/33333333-3333-4333-8333-333333333333.jpg|250000`;
assert.equal(parseJobPhotos([good], co, job).length, 1);
assert.throws(() => parseJobPhotos([`${co}/other/${job}/x.jpg|10`], co, job), /photo/);
assert.throws(() => parseJobPhotos([good.replace(co, "99999999-9999-4999-8999-999999999999")], co, job), /photo/);

// A text holds at most 10 photos and stays under Twilio's 5 MB.
const sized = (...kb: number[]) => kb.map((k) => ({ sizeBytes: k * 1000 }));
assert.equal(photosForText(sized(...Array(12).fill(100))).length, 10);
assert.equal(photosForText(sized(...Array(10).fill(700))).length, 6);
assert.equal(photosForText(sized(4000, 2000, 500)).length, 2);
assert.equal(photosForText(sized(6000)).length, 0);

assert.equal(toE164("(503) 555-1234"), "+15035551234");
assert.equal(toE164("1-503-555-1234"), "+15035551234");
assert.equal(toE164("555-1234"), null);

const j = {
  type: "DELIVERY", deliverTo: null, rental: { location: "SITE" }, container: { unitNumber: "WB007" }, photos: [],
  project: { siteAddressLine1: "12 Oak St", siteAddressLine2: null, siteCity: "Salem", siteState: "OR", sitePostalCode: "97301",
    newAddressLine1: null, newAddressLine2: null, newCity: null, newState: null, newPostalCode: null,
    customer: { firstName: "Jane", displayName: "Jane Doe", email: "jane@example.com", phone: "5035551234" } },
  company: { name: "White Box", reminderReplyTo: null, reminderPhone: "5035550000", brands: [{ name: "White Box Mobile Storage", phone: null, email: null }] },
} as unknown as Parameters<typeof composePhotoMessage>[0];
const m = composePhotoMessage(j);
console.log(m.subject, "\n---\n", m.text, "\n---\n", m.sms, `\n(${m.sms.length} chars)`);
assert.match(m.sms, /Reply STOP/);
console.log("\nAll trip-photo checks passed.");
