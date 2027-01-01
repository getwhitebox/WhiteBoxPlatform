// Shared by the backup scripts. PostgreSQL's own tools run from its official
// Docker image, so the version always matches the database (17).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const IMAGE = "postgres:17";
export const sha256 = (data) => createHash("sha256").update(data).digest("hex");
export const fileHash = (path) => sha256(readFileSync(path));

/** Runs a program. Secrets are passed as settings, never on the command line. */
export function run(cmd, args, { env = {}, input, quiet = false, allowFail = false } = {}) {
  const r = spawnSync(cmd, args, { env: { ...process.env, ...env }, input, encoding: "utf8", maxBuffer: 1 << 30 });
  if (r.error) throw r.error;
  if (r.status !== 0 && !allowFail) {
    // Never show an address with a password in it.
    const why = (r.stderr || r.stdout || "").replace(/postgres(ql)?:\/\/\S+/g, "[database address]").slice(-1500);
    throw new Error(`${cmd} ${args[0]} failed (${r.status}): ${why}`);
  }
  if (!quiet && r.stderr?.trim() && r.status !== 0) console.log(r.stderr.slice(-1500));
  return r;
}

/** Runs PostgreSQL tools against `url`, with `dir` available inside as /work. */
export const pgTool = (url, dir, script, opts = {}) =>
  run("docker", ["run", "--rm", "-i", "--network", "host", "-e", "DB", "-v", `${resolve(dir)}:/work`, IMAGE, "bash", "-o", "pipefail", "-ec", script], { ...opts, env: { DB: url } });

export const sql = (url, text, dir = ".") => pgTool(url, dir, `psql "$DB" -X -q -At -v ON_ERROR_STOP=1 -f -`, { input: text, quiet: true }).stdout.trim();

/** Number of rows in every table that matters. */
export function countRows(url) {
  const tables = sql(url, `select quote_ident(schemaname)||'.'||quote_ident(tablename) from pg_tables
    where schemaname = 'public' or (schemaname, tablename) in (('auth','users'),('auth','identities'),('auth','mfa_factors'),('storage','objects')) order by 1;`).split("\n").filter(Boolean);
  const rows = sql(url, tables.map((t) => `select '${t}|'||count(*) from ${t};`).join("\n"));
  return Object.fromEntries(rows.split("\n").map((l) => { const [t, n] = l.split("|"); return [t, Number(n)]; }));
}

/** Starts an empty practice database and returns its address and a way to remove it. */
export async function practiceDatabase(name, port) {
  run("docker", ["rm", "-f", name], { allowFail: true, quiet: true });
  run("docker", ["run", "-d", "--name", name, "-e", "POSTGRES_PASSWORD=practice", "-p", `127.0.0.1:${port}:5432`, IMAGE]);
  const url = `postgresql://postgres:practice@127.0.0.1:${port}/postgres`;
  for (let i = 0; ; i++) {
    try { sql(url, "select 1;"); break; } catch (e) { if (i > 30) throw e; await new Promise((r) => setTimeout(r, 1000)); }
  }
  return { url, remove: () => run("docker", ["rm", "-f", name], { allowFail: true, quiet: true }) };
}

/** Locks a file so that only the holder of the private key can open it. */
export const lock = (from, to, cert) => run("openssl", ["cms", "-encrypt", "-binary", "-stream", "-aes-256-gcm", "-outform", "DER", "-in", from, "-out", to, cert]);
export const unlock = (from, to, key) => run("openssl", ["cms", "-decrypt", "-binary", "-inform", "DER", "-in", from, "-out", to, "-inkey", key]);
