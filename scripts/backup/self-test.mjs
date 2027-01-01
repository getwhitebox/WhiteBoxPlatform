// =============================================================================
// Proves the backup and the restore work, with made-up data and no secrets.
// Runs on GitHub when these scripts change (backup-test.yml). Needs Docker.
// =============================================================================
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countRows, practiceDatabase, run, sql } from "./lib.mjs";

const ok = (label, cond, extra) => { console.log(`${cond ? "PASS" : "FAIL"}  ${label}${cond || extra === undefined ? "" : `  → ${JSON.stringify(extra)}`}`); if (!cond) process.exitCode = 1; };
// Not spawnSync: the pretend photo storage below must keep answering.
const script = (args, env) => new Promise((resolve) => {
  const p = spawn(process.execPath, args, { env: { ...process.env, ...env } });
  let out = "";
  for (const s of [p.stdout, p.stderr]) s.on("data", (d) => { out += d; });
  p.on("close", (code) => resolve({ code, out }));
});

// The parts of Supabase our database rules expect.
const SUPABASE = `
  create role anon; create role authenticated; create role service_role; create role supabase_auth_admin;
  create schema extensions; create extension "uuid-ossp" schema extensions; create extension pgcrypto schema extensions;
  create schema auth; create table auth.users (id uuid primary key, email text, encrypted_password text);
  create table auth.identities (id uuid primary key, user_id uuid references auth.users); create table auth.mfa_factors (id uuid primary key, user_id uuid references auth.users, secret text);
  create function auth.uid() returns uuid language sql as 'select null::uuid';
  create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, created_at timestamptz default now());
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;`;

const dir = mkdtempSync(join(tmpdir(), "backup-test-"));
const [a, b] = await Promise.all([practiceDatabase("test-live", 55441), practiceDatabase("test-new", 55442)]);
// Pretend photo storage: one map per project, chosen by the key.
const photos = { live: new Map(), new: new Map() };
const server = createServer((req, res) => {
  const box = photos[req.headers.apikey];
  const name = decodeURIComponent(req.url.replace("/storage/v1/object/container-photos/", ""));
  if (!box) return res.writeHead(401).end();
  if (req.method === "POST") {
    const parts = [];
    req.on("data", (d) => parts.push(d)).on("end", () => { box.set(name, Buffer.concat(parts)); res.end("{}"); });
  } else if (box.has(name)) res.writeHead(200, { "content-type": "image/png" }).end(box.get(name));
  else res.writeHead(404).end();
}).listen(55450);

try {
  for (const d of [a, b]) sql(d.url, SUPABASE);
  run("npx", ["prisma", "migrate", "deploy"], { env: { DATABASE_URL: a.url } });
  const id = (n) => `00000000-0000-0000-0000-00000000000${n}`;
  const photo = (n) => { const name = `${id(2)}/jobs/photo ${n}.png`; photos.live.set(name, Buffer.from(`picture ${n} é\n`.repeat(500))); return `insert into storage.objects (bucket_id, name) values ('container-photos', '${name}');`; };
  sql(a.url, `
    insert into auth.users values ('${id(9)}', 'owner@example.test', 'scrambled-password'); insert into auth.mfa_factors values ('${id(8)}', '${id(9)}', 'secret');
    insert into organizations (id, name, slug, "updatedAt") values ('${id(1)}', 'Test', 'test', now());
    insert into companies (id, "organizationId", name, slug, "unitPrefix", "updatedAt") values ('${id(2)}', '${id(1)}', 'Test Co', 'test-co', 'TC', now());
    insert into audit_log (id, "organizationId", "companyId", action, "entityType") values (gen_random_uuid(), '${id(1)}', '${id(2)}', 'create', 'Test');
    insert into customers (id, "companyId", "displayName", "businessName", "updatedAt") select gen_random_uuid(), '${id(2)}', E'Tricky\\tname \\\\. "quoted" é '||n, 'x', now() from generate_series(1, 50) n;
    create role backup_reader login bypassrls password 'reader'; grant pg_read_all_data to backup_reader;
    ${photo(1)} ${photo(2)}`);

  // A key pair just for this test.
  const [key, cert] = [join(dir, "key.pem"), join(dir, "public.crt")];
  run("openssl", ["req", "-x509", "-newkey", "rsa:3072", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=test"]);
  const store = join(dir, "store");
  const env = { BACKUP_DATABASE_URL: a.url.replace("postgres:practice", "backup_reader:reader"), SUPABASE_URL: "http://127.0.0.1:55450", SUPABASE_BACKUP_KEY: "live", BACKUP_CERT: cert, BACKUP_LOCAL_DIR: store };
  const backup = (more = {}) => script(["scripts/backup/nightly.mjs"], { ...env, ...more });

  let r = await backup();
  console.log(r.out);
  ok("first backup runs with the read-only login", r.code === 0);
  ok("practice restore matched", /Practice restore matched/.test(r.out));
  const files = () => readdirSync(join(store, "backups"));
  const locked = join(store, "backups", files().find((f) => f.startsWith("database-")));
  ok("stored file is locked", !readFileSync(locked).includes("owner@example.test") && !readFileSync(locked).includes("PGDMP"));

  // Old backups: a daily one goes, the first of a month stays.
  for (const n of ["database-2025-01-01T090000.locked", "database-2025-01-02T090000.locked"]) writeFileSync(join(store, "backups", n), "old");
  sql(a.url, photo(3));
  await new Promise((x) => setTimeout(x, 1100));
  r = await backup();
  ok("second backup copies only the new photo", r.code === 0 && /3 in all, 1 new/.test(r.out), r.out.slice(-600));
  ok("tidying keeps the first of each month", files().includes("database-2025-01-01T090000.locked") && !files().includes("database-2025-01-02T090000.locked"), files());

  // Things that must raise the alarm.
  r = await backup({ SUPABASE_BACKUP_KEY: "wrong", BACKUP_LOCAL_DIR: join(dir, "other") });
  ok("fails loudly if photos can't be copied, and doesn't mark them as copied", r.code !== 0 && !existsSync(join(dir, "other", "backups", "photo-index.json")));
  r = await backup({ BACKUP_DATABASE_URL: env.BACKUP_DATABASE_URL.replace(":reader@", ":wrong-pass@") });
  ok("fails loudly if the database can't be reached, without showing the password", r.code !== 0 && !r.out.includes("wrong-pass"));
  let refused = false;
  try { sql(env.BACKUP_DATABASE_URL, `delete from customers;`); } catch { refused = true; }
  ok("the backup login can't change anything", refused);

  // Disaster: put it all into a brand-new project.
  const all = join(dir, "all");
  run("mkdir", [all]);
  for (const rel of readdirSync(store)) for (const f of readdirSync(join(store, rel))) if (!f.includes("2025-01")) writeFileSync(join(all, f), readFileSync(join(store, rel, f)));
  const renv = { RESTORE_DATABASE_URL: b.url, RESTORE_SUPABASE_URL: env.SUPABASE_URL, RESTORE_SUPABASE_KEY: "new" };
  r = await script(["scripts/backup/restore.mjs", all, key], renv);
  console.log(r.out);
  ok("restore runs", r.code === 0);
  const strip = (o) => Object.fromEntries(Object.entries(o).filter(([t]) => t !== "storage.objects")); // the photo upload makes those itself
  ok("every table has the same number of rows", JSON.stringify(strip(countRows(a.url))) === JSON.stringify(strip(countRows(b.url))));
  const print = `select md5(string_agg(c::text, '|' order by id)) from customers c; select encrypted_password from auth.users;`;
  ok("customers and logins are identical, odd characters included", sql(a.url, print) === sql(b.url, print));
  ok("photos are identical", photos.new.size === 3 && [...photos.live].every(([n, d]) => photos.new.get(n)?.equals(d)));
  let kept = false;
  try { sql(b.url, `delete from audit_log;`); } catch { kept = true; }
  ok("history still can't be deleted after a restore", kept);
  r = await script(["scripts/backup/restore.mjs", all, key], renv);
  ok("restore refuses a database that isn't empty", r.code !== 0 && /isn't empty/.test(r.out));
} finally {
  a.remove(); b.remove(); server.close();
}
