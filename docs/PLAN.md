# WhiteBoxPlatform – Foundation Plan

_Last revised: 2026-11-14_

A cloud-based business management platform for White Box Mobile Storage. It is designed from the start to serve several companies, brands and locations, and to be licensed to other mobile storage businesses later.

---

## 1. Guiding principles

1. **Build in small stages.** Each phase ends with something usable that you check before we move on.
2. **Company data is always separated.** Every business record belongs to exactly one company and is protected at two layers: the app and the database.
3. **History is never lost.** Records are archived, not deleted. Container history can be added to but never edited or erased.
4. **Run alongside Square, don't disrupt it.** Square stays in charge of billing and payments until we deliberately take that over.
5. **Development and production are kept apart from day one.** Experiments never touch real business data.

---

## 2. Technology stack

| Layer | Choice | Role |
|---|---|---|
| Language | TypeScript | One language for screens and server; catches mistakes early |
| App framework | Next.js (React) | Web app for desktop, tablet and phone; can be installed on a phone's home screen later |
| UI | Tailwind CSS + shadcn/ui | Professional components; per-brand logo and colors |
| Database | PostgreSQL on Supabase | Managed database, backups, row-level security |
| Login | Supabase Auth | Staff logins now; driver and customer logins later; two-factor for admins |
| Database toolkit | Prisma | Readable database design file plus safe, versioned changes (migrations) |
| Hosting | Render (moving from Vercel, decided 2026-12-31; see `render.yaml`) | Automatic deploys, HTTPS, separate preview and production sites |
| Code storage | GitHub (private) | Version history and off-site backup of the code |

---

## 3. Multi-company structure

```
Organization            parent group (your holding company, or a future licensee)
 └─ Company             an operating business with its own customers, inventory, employees, operations
     ├─ Brand           a customer-facing name and look (logo, colors, phone, website)
     └─ Location        a yard, depot or office
```

- **Centralized administration:** organization-level admins can see and manage every company in their organization and run combined reports.
- **Company-level users** see only the companies they are members of.
- **Acquisitions:** a new company is added under your organization and its data is imported. Containers can move between your companies, and each move is recorded in their history.
- **Licensing:** each licensee is its own Organization, completely walled off from yours. A licensee who needs full isolation can get its own separate deployment.
- **Unit numbers** are unique per company, using a company prefix (White Box = `WB001`…). An acquired company keeps its own numbering.

---

## 4. Database design

### Platform and tenancy
| Table | Purpose |
|---|---|
| `organizations` | Parent groups and licensees |
| `companies` | Operating companies: legal name, unit prefix, time zone, currency |
| `brands` | Customer-facing identities within a company |
| `locations` | Yards, depots and offices, with address and map coordinates |
| `users` | Login identities (managed by Supabase Auth) |
| `memberships` | Which user can access which organization or company, and in what **role** |
| `employees` | Staff and drivers. An employee may or may not have a login. |

**Roles (first version):** platform admin, organization owner, organization admin, company admin, office staff, driver, read-only. A *customer* role is added with the customer portal.

### Customers and projects
| Table | Purpose |
|---|---|
| `customers` | Residential or commercial customers, belonging to a company (and optionally a brand) |
| `customer_contacts` | Additional people for a customer (site contact, accounts payable…) |
| `projects` | A job or site for a customer: site address, access instructions, status, dates. A customer can have **many** projects. |

### Inventory and history
| Table | Purpose |
|---|---|
| `container_types` | Sizes and kinds, with default pricing |
| `containers` | Each physical unit: number, type, status, home yard, current yard or project, condition, acquisition details |
| `container_events` | **Permanent, add-only history:** added to fleet, delivered, picked up, relocated, swapped, transferred between yards or companies, status changed, inspected, damaged, maintenance started or completed, retired, notes. Each event records who, when, from/to, and the related project, rental or job. |
| `maintenance_records` | Repairs and servicing: description, vendor, cost, dates. Linked to history events. |

**Container statuses:** available · reserved · in transit · on rent · maintenance · retired.

### Rentals and operations
| Table | Purpose |
|---|---|
| `rentals` | **One row per container per project.** Each has its own on-rent and off-rent dates, rate and period (monthly/weekly/daily), and delivery and pickup fees. Adding a container to an existing project creates a new rental. Removing one ends that rental. |
| `jobs` | Deliveries, pickups, relocations, swaps and service visits: date, time window, addresses, status, assigned employee. **Completing a job automatically updates the container's status and location and writes a history event.** |

Relationship summary:
```
Customer ──< Project ──< Rental >── Container ──< ContainerEvent
                            │            └──< MaintenanceRecord
                            └──< Job
```

### Integration and audit
| Table | Purpose |
|---|---|
| `external_links` | Links our records to outside systems (e.g. a customer to its **Square customer ID**). Generic, so QuickBooks or others can be added later. |
| `integration_connections` | Each company's connection to Square, since each company may have its own Square account (later phase) |
| `activity_notes` | Timeline notes on customers, projects and containers |
| `audit_log` | Who changed what and when, with before and after values |

### Conventions
- Every operational table carries `company_id`.
- IDs are random UUIDs, so they can't be guessed and can be merged safely after acquisitions.
- Money is stored in whole cents. Times are stored in UTC and shown in local time.
- Records are archived (`archived_at`) instead of deleted.

---

## 5. Square: running alongside

| Area | Source of truth during coexistence |
|---|---|
| Invoices, recurring billing, payments | **Square** |
| Customer records | Imported from Square (CSV) and linked by Square ID; edited in both until sync exists |
| Containers, rentals, projects, history | **WhiteBoxPlatform** |
| Delivery and pickup schedule | Square Calendar until Phase 7, then WhiteBoxPlatform (one system at a time to avoid double-booking) |

Steps to independence (later stages): CSV import → read-only Square API sync → billing prepared in the platform and pushed to Square → optionally replace Square billing and scheduling.

---

## 6. Security

- **Details:** see [SECURITY.md](SECURITY.md). Implemented and tested in Phase 2.
- **Company data separation.** Two layers. (1) All data access goes through one server-side layer that always filters by the user's current company. (2) PostgreSQL **row-level security** rules in the database block cross-company access even if app code has a bug. Automated tests check that one company cannot read another's data.
- **Permissions.** Each action (e.g. "edit customers", "complete jobs") is checked on the server against the user's role.
- **Accounts.** Two-factor authentication on GitHub, Supabase and Vercel, and required for platform admins.
- **Secrets.** Database passwords and API keys live only in `.env.local` (on your computer) and in Vercel's encrypted settings, never in the code repository.
- **Backups.** Before real data goes in: Supabase paid plan with daily backups, plus a practice restore to confirm they work. Point-in-time recovery can be added later.
- **Audit trail.** Every change is recorded in `audit_log`, and container history is add-only.

### Environments
| Environment | Where | Database |
|---|---|---|
| Development | Your computer + Vercel preview links | Supabase project **whitebox-dev** (sample data only) |
| Production | Vercel production site | Supabase project **whitebox-prod** (real data) |

**Region:** both Supabase projects are in **West US (Oregon), `us-west-2`**. Vercel server functions use the matching region, **Portland (`pdx1`)**, so the app runs next to its database.

Database changes are applied to development first, checked, then promoted to production.

---

## 7. Future expansion (designed for, built later)

- **More locations and acquisitions:** add Locations and Companies; transfer containers with full history.
- **Employee and driver mobile access:** phone-friendly job list, photos, and completing deliveries on site. Delivered as an installable web app (no app store needed). **Started 2026-12-18:** installable, with the getwhitebox.com icon (`src/app/manifest.ts`, `brand-mark.tsx`); step-by-step driver screens still to do.
- **Customer portal:** customers log in to see their rentals, invoices and payments, limited to their own records.
- **Billing and payments** inside the platform, route optimization, maps, GPS.
- **Licensing:** onboarding other storage companies as separate Organizations.
- **AI phone assistant (3 stages):**
  1. **Built (2026-11-24, dev):** "Fill in from call notes" on Add customer – Claude reads typed/pasted notes and fills the customer + first job site form, lists what's still to ask; a person checks and saves. Needs `ANTHROPIC_API_KEY`.
  2. Calls recorded and transcribed → draft leads in a "To review" list. Depends on the phone system (FreedomVoice may not expose call audio; alternatives: OpenPhone/Quo, Dialpad, Twilio). Announce recording (some callers' states need all-party consent). After going live with backups.
  3. AI receptionist for after-hours/overflow calls: intake questions, prices, availability, pencil-in bookings for staff to confirm.

---

## 8. Development phases

| Phase | Goal | Done when |
|---|---|---|
| **0. Environment & accounts** ✅ | Install Git, Node.js, VS Code. Create GitHub, Supabase (dev + prod) and Vercel accounts with two-factor. | Tools verified; accounts secured |
| **1. Project skeleton** ✅ | Create the Next.js app, push it to private GitHub, deploy | A "Hello White Box" page opens on your phone |
| **2. Database foundation** ✅ | Tenancy tables, roles, row-level security, seed data (White Box org/company/brand/yard, container types, WB001–WB040) | Separation tests pass; containers visible in dev database |
| **3. Login & permissions** ✅ | Sign-in, admin two-factor, company switcher for central admins, branded app shell | You can log in from any device |
| **4. Customers & job sites** ✅ | Customers, categories, contacts, notes, job sites (incl. moving address), Square CSV import | Customers usable day-to-day |
| **5. Container inventory, history & condition** | Inventory list, status board, container detail with full history and maintenance; **condition reports** (stains, damage, cleanliness, location on box, size, photos) | Every unit's status, history and condition visible |
| **6. Rentals** | Assign containers to job sites; add/remove containers; per-container dates and pricing; storage-yard stays (IN_STORAGE) | Know what's out, where, and at what rate |
| **6b. Rental agreements (e-contracts)** | Agreement template; auto-filled contract sent by email link; customer signs electronically; signed PDF stored with audit trail | Contracts signed without paper |
| **7. Jobs & scheduling** | Deliveries, to-storage, from-storage, pickups; calendar/day view; driver phone view; basic routing (order stops, map, Google Maps multi-stop link); completing jobs updates containers + condition check | Schedule moves off Square Calendar |
| **8. Invoicing & payments** | Invoices from rentals (first month, recurring monthly, fees, deposits, proration, sales tax setting); email invoices with a pay link; card + ACH autopay; reminders; payment status in the app | Invoices sent from the platform; Square billing retired gradually |
| **9. Production readiness** | Paid backups and restore test, audit review | Real data in production |

Later stages: route optimization (usage-metered) → customer portal → second company → licensing & platform billing.

---

## 9a. Scheduling (Phase 7): per-company settings

Everything business-specific is a **company setting** (licensees configure their own); White Box's answers are its defaults.

| Setting | White Box default (2026-11-21) |
|---|---|
| Appointment style | Planned time with an arrival window of **±30 minutes** (e.g. planned 10:00 → "between 9:30 and 10:30") |
| Job duration | Delivery **45–75 min** → default 60 min; pickups and storage moves default 60 min (editable per type) |
| Working days | **Monday–Saturday** (hours: to confirm; default 8am–5pm, editable) |
| Trucks / drivers | **1 truck, 1 driver** |
| Customer reminders | **Day before** (time + window) and **~30 minutes before** ("on our way") |

Notes:
- The 30-minute "on our way" message is best sent when the driver taps **"On my way"** for the next stop, since real timing shifts during the day; a clock-based fallback is possible.
- Reminders by **email** are free (Resend free tier, from getwhitebox.com). Reminders by **text (SMS)** need an SMS provider (e.g. Twilio): roughly a cent or two per text plus about $1–2/month for a number, and US carrier registration for business texting (one-time and small monthly fees). Confirm current pricing when building.
- The office can override the window or set an exact time for any job ("after 2pm only").
- **Trip photos (built 2026-12-17, dev):** the driver can add up to 10 photos when tapping "done" (or later) – e.g. the placed box. Finished trips show **Email photos** (Resend, photos attached) and **Text photos** (Twilio picture message from the White Box business number, up to 10 photos). Every send is logged on the trip. Photos are private, add-only, under `<companyId>/jobs/<jobId>/` in the existing photo storage; the email/text service gets 24-hour links. Photo texts follow the texting rules below.
- **Texting (built 2026-12-18, dev; Twilio):** reminders also go by text, invoices have **Text pay link**, and customer pages show the two-way conversation; a **Texts** page lists all conversations with a "new" count. Only customers marked "agreed to get texts"; STOP/START honored per number. Setup: `TWILIO_ACCOUNT_SID` + `TWILIO_AUTH_TOKEN`, the number in Settings → Reminders, and in Twilio the number's incoming-message webhook = `https://<site>/api/texts/incoming` (POST). Replies only arrive on the live site.
- Actual times are recorded when the driver completes a job.

---

## 9. Invoicing, contracts & payments

### Rental agreements (Phase 6b)
- **Template per company/brand** (licensees get their own), with placeholders filled from the rental: customer, job site, container numbers, rates, fees, start date, damage and cleaning terms (linked to condition reports).
- **Sent by email link** (no login needed; secure, expiring link). Customer reviews, agrees to sign electronically, types/draws their signature.
- **Audit trail** for each signature: who, when, IP address, device, exact document version, consent to e-sign (US ESIGN Act / UETA basics).
- **Signed PDF** stored with the rental and emailed to both parties. Signed contracts can't be edited.
- **Built (2026-12-29; database part not tested yet):** wording in Settings → Contract wording (plain text with details the app fills in and spots for initials, signature, name and date); **+ New contract** on the customer page; emailed or copied link, or signing in person; the customer draws their own signature and initials (typing is the fallback) and taps each spot; signed PDF with a signing record, stored and emailed to both. The owner's contract wording is still being reviewed, and a lawyer should review it and the e-sign consent.
- Can include **autopay authorization** (ACH or card) so the contract and payment setup happen together.
- The agreement **text** should be reviewed by an attorney; the app handles delivery and signing.
- Built in (no per-envelope fees), which also makes it part of the product for licensees.

### Invoicing (Phase 8)
- Invoices generated from rentals: first month + delivery fee, monthly recurring, pickup fee, damage/cleaning charges.
- **Decisions (2026-11-22, White Box):** rent is due on the delivery date each month (anniversary billing; proration only at the end, see below); billed in advance; no sales tax today (per-company tax setting, off); online pay links from the start.
- **First order is one service:** initial delivery + first month's storage go on the **first invoice as a single service line** (not itemized as a rental), because White Box bills it as a service and does not collect sales tax on it. Each line on an invoice gets a tax category (service vs rental) so a company can tax rentals later without taxing that first service. The wording of that line is a company setting.
- **Redelivery fee** when a box is moved: a default amount per container type, added as its own **service** (untaxed) invoice line. Charged on the trip **from our yard to the customer's new address** (FROM_STORAGE); the trip from the old address to the yard (TO_STORAGE) is **not** charged by default. Which trip types carry a fee is a company setting.
- **End-of-rental proration (2026-11-23, White Box):** only the LAST period, in thirds by days from the period's first day to the pickup day: 1–10 days → 1/3, 11–20 → 2/3, 21+ → full; pickup on the first day → no charge. Unpaid → the rent charge is lowered. Already paid → a **credit line** for the unused part comes off the pickup invoice (never below $0); anything left over shows on the rental as a refund due. Re-priced when the pickup is scheduled, moved, cancelled or done. (Should become a per-company setting when another company needs different rules.)
- **Sales tax by location (2026-11-24):** tax areas (Utah location codes, e.g. 27-020 St. George) with dated combined rates (Settings → Sales tax; check quarterly at tax.utah.gov/sales/rates). Each charge stores where the box was and the rate that day: site → job site's area, new address → new address's area, storage → yard's city; redelivery → destination; job sites pick the area from the city unless chosen by hand (unincorporated addresses). Prices can **include** tax (worked out backwards; White Box's historical practice) or add it on top (Settings → Billing). Monthly **Sales tax report** by area (Invoices → Sales tax report), by invoice date. Starting rates loaded from Utah's table labelled 2026-04 – **to verify**. Taxability of each charge type (first month as a service, rentals) to confirm with the accountant.
- Deposits, refunds; sales-tax setting per company (confirm with an accountant whether container rental is taxable in Utah).
- Email with a pay link; reminders for overdue invoices; payment status visible on the customer and rental.
- Runs alongside Square at first (export or mark-as-paid), then replaces Square billing.
- **Built (8a, 2026-11-22, dev only):** first invoice on scheduling a delivery; monthly invoices by a daily run (`/api/cron/billing`, 7 days ahead); redelivery and pickup fees on scheduling those trips; charges removed when trips/reservations are cancelled; manual invoices (cleaning, damage); record check/cash/Square payments; void; invoice email with "View and pay" link; public pay page; Stripe Checkout (card + ACH) through a provider-neutral plug (`src/lib/payments/`); webhook + confirm-on-return; Settings → Billing; Billing card on rentals; Invoices on customers. Existing rentals start with billing off (still billed in Square) until switched on per rental.
- **Reports (2026-12-31):** Reports → Revenue (received / invoiced, without sales tax; month, quarter, year to date, Jan 1–Dec 31, any dates), Cash flow & profit, Bank transactions. Bank data comes from Plaid (Settings → Bank); profit = payments recorded in the app + other income − bank expenses. Loans, owner money, sales tax paid and equipment bought change cash, not profit.
- **Still to do (8b):** overdue reminder emails, saved payment methods / autopay, refunds, deposits, customer statements, PDF invoices, Square payment import.

### Payments & fees (researched 2026-11-20)
- Today: ~$45k/yr, almost all online card payments on Square Free (3.3% + 30¢) ≈ **$1,550/yr** in fees.
- Biggest saving is moving customers to **ACH**, which works even inside Square (~1%): 50% on ACH saves ≈ $550/yr; 100% ≈ $1,100/yr.
- ACH options when the platform does billing: Stripe 0.8% capped $5; Helcim 0.5% + 25¢ capped $6; QuickBooks 1%. Switching processor only for ACH saves ~$130–200/yr at current volume. Worth it once the platform runs billing, volume grows (~$150k+/yr), or for licensing (Stripe Connect platform fees).
- Card surcharging has state/card-network rules; a discount for paying by bank is the simpler incentive.

### Licensing & platform billing (later)
- Each licensee is an Organization; bill per organization: base subscription tier + included usage + metered overage (e.g. route optimizations), via a billing service (e.g. Stripe Billing).
- Track usage of costly features per organization from day one; per-organization plans, limits and safety caps; usage page for licensees.
- Optional platform fee on licensees' customer payments (Stripe Connect).
