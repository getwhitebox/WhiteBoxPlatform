// =============================================================================
// Puts a backup into a NEW, EMPTY Supabase project. See docs/BACKUPS.md.
//   node scripts/backup/restore.mjs <folder with .locked files> <private key>
// Needs: RESTORE_DATABASE_URL, and for photos RESTORE_SUPABASE_URL and
// RESTORE_SUPABASE_KEY, all of the new project. Uses the newest database file.
// It refuses a database that already has a company in it.
// =============================================================================
import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { countRows, pgTool, run, sha256, sql, unlock } from "./lib.mjs";

const [folder, key] = process.argv.slice(2);
const { RESTORE_DATABASE_URL: DB, RESTORE_SUPABASE_URL: URL_, RESTORE_SUPABASE_KEY: KEY } = process.env;
if (!folder || !key || !DB) throw new Error("Usage: see docs/BACKUPS.md");

const work = "restore-work";
rmSync(work, { recursive: true, force: true });
mkdirSync(work);
const files = readdirSync(folder).sort();
const newest = files.filter((f) => /^database-.*\.locked$/.test(f)).pop();
if (!newest) throw new Error("No database backup in that folder.");

// 1. Empty tables and security rules, exactly as the app makes them.
run(process.platform === "win32" ? "npx.cmd" : "npx", ["prisma", "migrate", "deploy"], { env: { DATABASE_URL: DB } });
if (sql(DB, "select count(*) from public.companies;") !== "0") throw new Error("That database isn't empty. Nothing was changed.");

// 2. The records, all or nothing. "replica" keeps the add-only and login rules
//    from reacting while old records are put back.
unlock(join(folder, newest), join(work, "database.dump"), key);
pgTool(DB, work, `
  { echo "begin; set session_replication_role = replica;"
    pg_restore -f - --data-only --no-owner -n public /work/database.dump | sed '/^COPY public\\._prisma_migrations /,/^\\\\\\.$/d'
    pg_restore -f - --data-only --no-owner -n auth -t users -t identities -t mfa_factors /work/database.dump
    echo "commit;"
  } | psql "$DB" -X -q -v ON_ERROR_STOP=1 >/dev/null`);
const rows = countRows(DB);
console.log(`Restored ${newest}: ${rows["public.companies"]} companies, ${rows["public.customers"]} customers, ${rows["auth.users"]} logins`);

// 3. Photos, each checked against its fingerprint.
let photos = 0;
for (const f of files.filter((n) => /^photos-.*\.locked$/.test(n))) {
  if (!URL_ || !KEY) throw new Error("Photos need RESTORE_SUPABASE_URL and RESTORE_SUPABASE_KEY.");
  const dir = join(work, f.replace(".locked", ""));
  mkdirSync(dir);
  unlock(join(folder, f), join(dir, "photos.tar"), key);
  run("tar", ["-xf", join(dir, "photos.tar"), "-C", dir]);
  for (const p of JSON.parse(readFileSync(join(dir, "list.json"), "utf8"))) {
    const data = readFileSync(join(dir, p.file));
    if (sha256(data) !== p.sha256) throw new Error("A photo in the backup is damaged.");
    const res = await fetch(`${URL_}/storage/v1/object/container-photos/${p.name.split("/").map(encodeURIComponent).join("/")}`, { method: "POST", headers: { apikey: KEY, "content-type": p.type ?? "image/jpeg", "x-upsert": "true" }, body: data });
    if (!res.ok) throw new Error(`A photo couldn't be put back (${res.status}).`);
    photos++;
  }
}
console.log(`Photos put back: ${photos}`);
rmSync(work, { recursive: true });
