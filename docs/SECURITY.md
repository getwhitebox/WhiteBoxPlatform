# Security Model

How WhiteBoxPlatform keeps each company's data separate and its history permanent. The rules live in the database itself, in `prisma/migrations/20261116005659_security_rules/migration.sql`, and are proven by `tests/security.test.ts`.

Run the tests any time with:
```
npm run test:security
```

## Layers of protection

| Layer | What it does |
|---|---|
| **No public database access** | Supabase's public web roles (`anon`, `authenticated`) have no access to any table. All access goes through the app's server. |
| **Restricted app role (`app_user`)** | Every request from the app runs as `app_user`. It can read, add and change records, but **cannot delete** anything (records are archived) and cannot bypass the company walls. |
| **Company walls (row-level security)** | Every table has row-level security switched on. The database shows and accepts only rows from companies the logged-in user belongs to. |
| **Permanent history** | `container_events` and `audit_log` can only be added to. A database trigger refuses edits and deletes from **every** role, including the owner. |
| **Role rules** | Only admins can grant roles. Company admins can't grant organization-wide roles. Nobody can make themselves a platform admin through the app. |

## Who sees what

| User | Can access |
|---|---|
| Platform admin (`users.isPlatformAdmin`) | Every organization and company |
| Org-wide membership (`companyId` empty) | Every company in that organization |
| Company membership | Only that company |
| No membership / not logged in | Nothing |

## How the app must query (Phase 3 onward)

Every request runs inside a transaction that first switches to the restricted role and states the user:

```sql
BEGIN;
SET LOCAL ROLE app_user;
SELECT set_config('app.user_id', '<logged-in user id>', true);
-- ...queries...
COMMIT;
```

If the user id isn't set, the database returns nothing ("fail closed").

The **database owner connection** (`postgres`, used by migrations and the seed script) bypasses the company walls. It must never be used to serve a user's request.

## Background tasks (no one signed in)

The daily reminder run (`/api/cron/reminders`) has no signed-in user, so it uses the **system connection** (`src/lib/system-db.ts`), which is not limited by company walls. Safeguards:
- The route only works with the secret `CRON_SECRET` that the daily schedule sends (Render, `scripts/run-daily.mjs`); everyone else gets "401 Unauthorized".
- It only reads trips and writes to the reminder log, and returns counts only, never customer details.
- The system connection must never be used to serve a page.

The daily billing run (`/api/cron/billing`) works the same way: same secret, counts only.

## Invoices and payments

| Piece | Protection |
|---|---|
| Invoices and charges (`invoices`, `invoice_lines`) | Company walls. Can be voided, never deleted. The same charge can't be billed twice (unique `billingKey` among non-voided charges). |
| Payments (`payments`) | Company walls. **Permanent**: a trigger refuses edits and deletes from every role, including the owner. Amounts must be above zero. Corrections are new records. |
| Customer pay page (`/pay/<token>`) | No login. Reachable only with the invoice's random 32-character link token (192 bits). It uses the system connection but only ever looks up that one invoice, shows only what the customer needs, and never shows other invoices or customers. |
| Sales tax areas and rates (`tax_areas`, `tax_rates`) | Company walls. A job site can only point to its own company's tax areas (checked in the app). Rates are dated, and each charge keeps the area and rate it was billed with. |
| Card and bank details | Never touch this app: customers pay on the payment provider's own hosted page (Stripe Checkout). |
| Payment messages (`/api/payments/<provider>/webhook`) | Every message's signature is checked with the provider's webhook secret (`STRIPE_WEBHOOK_SECRET`); unsigned or altered messages are refused. A payment is recorded only if the provider's invoice and company ids match one of our invoices, and the same provider payment is never recorded twice. |
| Returning from the payment page | The app asks the provider directly how the payment went (it doesn't trust the web address), and accepts the result only for that invoice. |

Secrets for payments (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`) are server-side settings only.

## Contracts and electronic signatures

- **Signing page** (`/sign/<token>`): no login; reachable only with the contract's random 32-character link (works 30 days). It shows only that contract.
- **Only the customer's page can sign.** The database refuses to let anyone signed in to the app mark a contract signed or add a signature.
- **Nothing can be altered:** the wording can't change once a contract is made, and a signed contract can't be changed or deleted by any role, including the owner (trigger `app.protect_contract`). The signing record (`contract_events`) is add-only.
- **What's kept:** the signer's own pen strokes, typed name, consent wording, time, IP address, device, a SHA-256 fingerprint of the exact wording, and the signed PDF with its own fingerprint.

## Texting (Twilio)

- **Permission:** automatic texts, invoice links and photos only go to customers marked "agreed to get texts". A person can also answer someone who texted first. After STOP nobody can text that number from the app, even by ticking the box again; only the customer's own START undoes it.
- **Incoming messages** (`/api/texts/incoming`, `/api/texts/status`): every message's signature is checked with `TWILIO_AUTH_TOKEN`; anything else is refused. The company is found from the number that was texted.
- **Records** (`text_messages`): company walls. The app can add texts and mark them read, never change or delete them.

## AI helper (call notes → new customer)

- Only users who can edit customers can use it. The notes they type are sent to Anthropic's API (Claude) to be read; the key `ANTHROPIC_API_KEY` is a server-side setting only.
- The AI has **no tools and no database access**: it only returns form fields (a fixed schema). Nothing is saved until a person checks the form and clicks Save, which goes through the normal checks.
- Text in the notes is treated as customer material, not instructions (prompt-injection can at worst put wrong text in the draft, which the person sees before saving).
- Notes are limited to 8,000 characters and are not stored by the app (only what the person saves).

## Bank connection (Plaid)

- **Read-only.** We only ask Plaid for "transactions" (and balances). Nothing in the app can move money.
- **Bank passwords never touch this app.** The owner signs in inside Plaid's own window; we get an access key back.
- **The access key** is encrypted (AES-256-GCM, `BANK_TOKEN_KEY`) and tied to its company before it is saved, never sent to a page, and thrown away on disconnect.
- **Owners and admins only.** The `bank_*` tables use their own database rule (`app.finance_company_ids()`): office staff and drivers get nothing, even if the app had a mistake.
- **Daily update** runs inside `/api/cron/billing` on the system connection; it returns counts only.
- The made-up practice bank is refused when `NODE_ENV` is production.
- Secrets: `PLAID_CLIENT_ID`, `PLAID_SECRET`, `BANK_TOKEN_KEY` are server-side settings only. No customer or user names are sent to Plaid, only a random company id.

## Rules for future changes

1. **Every new table** must switch on row-level security and get a policy. The test *"every table has row-level security switched on"* fails if one is forgotten.
2. Business tables must have a `companyId` column and a company-wall policy.
3. Grant `app_user` only `SELECT, INSERT, UPDATE` (new tables get this automatically). Never grant `DELETE`. For add-only tables (history, logs), explicitly `REVOKE UPDATE` too, because the automatic grant includes it.
4. Keep the Supabase **service role key** and the **database password** secret: server-side settings only, never in the browser or in GitHub.

## Known gaps (to handle in the app layer)

- **Links between records of different companies.** The database checks a record's own `companyId`, but not that every record it points to (e.g. a rental's container) belongs to the same company. The app's server code will check this when creating rentals, jobs and so on, and tests will be added with those screens.
- **Fine-grained permissions** (e.g. drivers can't edit customers) are enforced in the app's server code, on top of the company walls.
