// Starts one of the site's daily tasks. Render runs this on a schedule (see
// render.yaml). Usage: node scripts/run-daily.mjs billing|reminders
// Needs APP_URL (the site's address) and CRON_SECRET (same as the site's).
const task = process.argv[2];
const { APP_URL, CRON_SECRET } = process.env;
if (!["billing", "reminders"].includes(task)) throw new Error("Say which task: billing or reminders");
if (!APP_URL || !CRON_SECRET) throw new Error("APP_URL and CRON_SECRET must be set");

const url = `${APP_URL.replace(/\/$/, "")}/api/cron/${task}`;
// A failed run exits with an error, so Render shows it as failed and can email.
const res = await fetch(url, { headers: { Authorization: `Bearer ${CRON_SECRET}` }, signal: AbortSignal.timeout(240_000) });
const body = await res.text();
console.log(task, res.status, body.slice(0, 2000)); // counts only, no customer details
if (!res.ok || /"error":true/.test(body)) process.exitCode = 1;
