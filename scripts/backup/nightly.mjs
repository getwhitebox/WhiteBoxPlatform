// =============================================================================
// Nightly backup of the live site (runs on GitHub, see backup.yml):
//   1. copies the database (records, signed contracts, logins)
//   2. practice-restores that copy and compares every table
//   3. copies photos that weren't copied before
//   4. locks the files with the PUBLIC key; only the owner's private key opens them
//   5. stores them in this repository's "backups" releases, and tidies old ones
// Any problem stops it with an error, and GitHub emails the owner.
//
// Needs: BACKUP_DATABASE_URL (read-only login), SUPABASE_URL, SUPABASE_BACKUP_KEY.
// =============================================================================
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { countRows, fileHash, lock, pgTool, practiceDatabase, run, sha256, sql } from "./lib.mjs";

const { BACKUP_DATABASE_URL: DB, SUPABASE_URL, SUPABASE_BACKUP_KEY } = process.env;
const CERT = process.env.BACKUP_CERT ?? "scripts/backup/backup-public.crt";
const LOCAL = process.env.BACKUP_LOCAL_DIR; // self-test: keep files in a folder instead of GitHub
const BUCKET = "container-photos";
const KEEP_DAYS = 35; // after that, only the first backup of each month is kept
if (!DB || !SUPABASE_URL || !SUPABASE_BACKUP_KEY) throw new Error("A backup setting is missing. See docs/BACKUPS.md.");

const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, "");
const work = "backup-work";
rmSync(work, { recursive: true, force: true });
mkdirSync(join(work, "photos"), { recursive: true });

// ---------------------------------------------------------------- storage ---
const gh = (...args) => run("gh", args, { quiet: true });
const store = LOCAL
  ? {
      list: (rel) => (existsSync(join(LOCAL, rel)) ? readdirSync(join(LOCAL, rel)) : []),
      get: (rel, name, dir) => writeFileSync(join(dir, name), readFileSync(join(LOCAL, rel, name))),
      put: (rel, path) => { mkdirSync(join(LOCAL, rel), { recursive: true }); writeFileSync(join(LOCAL, rel, path.split(/[\\/]/).pop()), readFileSync(path)); },
      remove: (rel, name) => rmSync(join(LOCAL, rel, name)),
    }
  : {
      list(rel) {
        const all = JSON.parse(gh("release", "list", "--limit", "200", "--json", "tagName").stdout);
        if (!all.some((r) => r.tagName === rel)) return [];
        return JSON.parse(gh("release", "view", rel, "--json", "assets").stdout).assets.map((a) => a.name);
      },
      get: (rel, name, dir) => gh("release", "download", rel, "--pattern", name, "--dir", dir, "--clobber"),
      put(rel, path) {
        const all = JSON.parse(gh("release", "list", "--limit", "200", "--json", "tagName").stdout);
        if (!all.some((r) => r.tagName === rel)) gh("release", "create", rel, "--latest=false", "--title", rel, "--notes", "Locked backup files. See docs/BACKUPS.md. Don't delete.");
        gh("release", "upload", rel, path, "--clobber");
      },
      remove: (rel, name) => gh("release", "delete-asset", rel, name, "--yes"),
    };

/** Stores a file, then reads it back to be sure it arrived whole. */
function putAndCheck(rel, path) {
  store.put(rel, path);
  const name = path.split(/[\\/]/).pop();
  const back = join(work, "check");
  mkdirSync(back, { recursive: true });
  store.get(rel, name, back);
  if (fileHash(join(back, name)) !== fileHash(path)) throw new Error(`${name} didn't arrive whole.`);
  rmSync(back, { recursive: true });
}

// --------------------------------------------------- 1. copy the database ---
const before = countRows(DB);
pgTool(DB, work, `pg_dump "$DB" -Fc --no-owner -n public -n app -n auth -n storage -f /work/database.dump`);
const after = countRows(DB);
console.log(`Database copied: ${Object.keys(before).length} tables, ${Math.round(statSync(join(work, "database.dump")).size / 1024)} KB`);

// --------------------------------------------------- 2. practice restore ---
const practice = await practiceDatabase("backup-practice", 55432);
try {
  const roles = sql(DB, `select quote_ident(rolname) from pg_roles where rolname !~ '^pg_' and rolname <> 'postgres';`).split("\n").filter(Boolean);
  sql(practice.url, [...roles.map((r) => `create role ${r};`), `create schema extensions; create extension "uuid-ossp" schema extensions; create extension pgcrypto schema extensions;`].join("\n"));
  const r = pgTool(practice.url, work, `pg_restore --no-owner -d "$DB" /work/database.dump`, { allowFail: true, quiet: true });
  const restored = countRows(practice.url);
  // Someone may be working while the copy is made, so allow for rows added meanwhile.
  const wrong = Object.keys(before).filter((t) => !(restored[t] >= Math.min(before[t], after[t] ?? 0) && restored[t] <= Math.max(before[t], after[t] ?? 0)));
  if (wrong.length) throw new Error(`Practice restore doesn't match for: ${wrong.join(", ")}\n${(r.stderr ?? "").slice(0, 1500)}`);
  if (!restored["public.users"] || !restored["public.companies"]) throw new Error("The copy has no users or companies in it.");
  // The rules that protect the data must come back too, not just the rows.
  const rules = `select count(*) from pg_policies where schemaname='public'; select count(*) from pg_trigger t join pg_class c on c.oid=tgrelid join pg_namespace n on n.oid=relnamespace where nspname='public' and not tgisinternal;`;
  if (sql(DB, rules) !== sql(practice.url, rules)) throw new Error("Practice restore is missing some security rules.");
  console.log(`Practice restore matched: ${Object.keys(restored).length} tables, ${Object.values(restored).reduce((a, b) => a + b, 0)} rows`);
} finally {
  practice.remove();
}

// ---------------------------------------------------------------- 3. photos ---
// Photos never change or get deleted, so each one is copied once. The index
// holds only scrambled names.
const INDEX = "photo-index.json";
let index = [];
if (store.list("backups").includes(INDEX)) {
  store.get("backups", INDEX, work);
  index = JSON.parse(readFileSync(join(work, INDEX), "utf8"));
}
const have = new Set(index);
const names = sql(DB, `select name from storage.objects where bucket_id = '${BUCKET}' order by created_at;`).split("\n").filter(Boolean);
const fresh = names.filter((n) => !have.has(sha256(n)));
// A release file must stay under 2 GB, so a very large first copy takes a few nights.
const LIMIT = 1_500_000_000;
const list = [];
let bytes = 0;
for (const name of fresh) {
  if (bytes > LIMIT) break;
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${name.split("/").map(encodeURIComponent).join("/")}`, { headers: { apikey: SUPABASE_BACKUP_KEY }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`A photo couldn't be copied (${res.status}).`);
  const data = Buffer.from(await res.arrayBuffer());
  const file = sha256(name);
  writeFileSync(join(work, "photos", file), data);
  list.push({ name, file, type: res.headers.get("content-type"), sha256: sha256(data) });
  bytes += data.length;
}
console.log(`Photos: ${names.length} in all, ${list.length} new${list.length < fresh.length ? `, ${fresh.length - list.length} left for tomorrow` : ""}`);

// ------------------------------------------------------- 4 and 5. lock, store ---
const dbFile = join(work, `database-${stamp}.locked`);
lock(join(work, "database.dump"), dbFile, CERT);
putAndCheck("backups", dbFile);
if (list.length) {
  writeFileSync(join(work, "photos", "list.json"), JSON.stringify(list));
  run("tar", ["-cf", join(work, "photos.tar"), "-C", join(work, "photos"), "."]);
  const photoFile = join(work, `photos-${stamp}.locked`);
  lock(join(work, "photos.tar"), photoFile, CERT);
  putAndCheck(`backups-photos-${stamp.slice(0, 4)}`, photoFile);
  // Only after the photos are safely stored.
  writeFileSync(join(work, INDEX), JSON.stringify([...index, ...list.map((p) => p.file)]));
  putAndCheck("backups", join(work, INDEX));
}

const files = store.list("backups").filter((n) => /^database-\d{4}-\d\d-\d\dT\d{6}\.locked$/.test(n)).sort();
const firstOfMonth = new Set(Object.values(files.reduce((m, n) => ({ [n.slice(9, 16)]: n, ...m }), {})));
const cutoff = new Date(Date.now() - KEEP_DAYS * 86400000).toISOString().slice(0, 10);
const old = files.filter((n) => n.slice(9, 19) < cutoff && !firstOfMonth.has(n));
for (const n of old) store.remove("backups", n);
console.log(`Stored. Backups kept: ${files.length - old.length}, old ones removed: ${old.length}`);
rmSync(work, { recursive: true });
