# Backups

Supabase's free plan has no backups, so the app makes its own every night.

## What happens every night (2 or 3 am Utah time)

GitHub runs `.github/workflows/backup.yml`, which:
1. **Copies the database** (records, signed contracts, logins) with a login that can only read.
2. **Practice-restores the copy** into a temporary database and compares every table and the security rules.
3. **Copies new photos.** Each photo is copied once; the app never changes or deletes photos.
4. **Locks the files.** Only the owner's private key opens them. GitHub and this project only have the public half.
5. **Stores them** in this private repository under Releases (`backups`, `backups-photos-<year>`) and reads them back to check.

**Kept:** every night for 35 days, then the first one of each month. Photo files are kept for good.

**If it fails**, GitHub emails the person who set it up. Also look at GitHub → Actions → Nightly backup now and then: a green check means it worked. If the nightly run itself stops, there is no email.

**The most that can be lost** is what was entered since the last night's backup.

## The private key

`whitebox-backup-private-key.pem`, made on the owner's computer (2026-12-31). Keep two copies in safe places, never in this project or in email. **Without it, the backups can't be opened.**

## Setting it up (once)

In GitHub → the repository → Settings → Secrets and variables → Actions:

| Kind | Name | Value |
|---|---|---|
| Secret | `BACKUP_DATABASE_URL` | whitebox-prod, session pooler (port 5432), user `backup_reader.<project ref>` |
| Secret | `SUPABASE_BACKUP_KEY` | A separate secret key named "backup" (Supabase → Settings → API Keys). Used only to read photos. It is powerful, so it can be revoked on its own. |
| Variable | `SUPABASE_URL` | whitebox-prod's web address |

The read-only login: `create role backup_reader login bypassrls password '…'; grant pg_read_all_data to backup_reader;`

## Restoring after a disaster

1. Make a **new, empty** Supabase project in the same region. Never restore over the old one.
2. Download the newest `database-….locked` and **all** `photos-….locked` files from GitHub → Releases into one folder.
3. On a computer with Docker, in this project: set `RESTORE_DATABASE_URL` (session pooler), `RESTORE_SUPABASE_URL` and `RESTORE_SUPABASE_KEY` for the new project, then run
   `node scripts/backup/restore.mjs <folder> <private key file>`
4. Point the website's settings at the new project and redeploy. People sign in with their usual passwords.
5. The server settings (Stripe, Twilio, email keys and `BANK_TOKEN_KEY`) aren't in the backup. Without the same `BANK_TOKEN_KEY`, banks have to be connected again.

## Tests

`scripts/backup/self-test.mjs` makes a pretend live site, backs it up, restores it into a new one, and compares them. It also checks that failures raise the alarm. GitHub runs it when backup or database files change, and monthly.
