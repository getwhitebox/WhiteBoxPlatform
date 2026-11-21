// Schedule: one day's trips in route order, with everything the driver needs.
import Link from "next/link";
import { requireSession } from "@/lib/session";
import { formatAddress, formatPhone } from "@/lib/format";
import { DOOR_FACING_LABELS, JOB_STATUS_LABELS, JOB_TYPE_LABELS, WEEKDAY_LABELS, arrivalWindow } from "@/lib/labels";
import { countByDay, getDayHours, getScheduleSettings, listDay, listOverrides, type DayJob } from "@/server/jobs";
import { canManageSettings } from "@/server/permissions";
import { fitsInBlocks, formatBlocks, type Block } from "@/lib/hours";
import { getYards, todayIn } from "@/server/rentals";
import { canEditCustomers } from "@/server/permissions";
import { Badge, btn, EmptyState, PageHeader } from "@/components/ui";
import { cancelJobAction, completeJobAction, moveStopAction, onMyWayAction, rescheduleAction, sendDayBeforeAction, setDayHoursAction } from "./actions";
import { listNotificationsForJobs } from "@/server/reminders";
import { formatDateTime } from "@/lib/format";
import { DayHoursForm } from "./day-hours-form";
import { CompleteJobForm, RescheduleForm, SimpleActionButton } from "./job-forms";

const TYPE_TONE = { DELIVERY: "green", TO_STORAGE: "blue", FROM_STORAGE: "blue", PICKUP: "amber", RELOCATION: "gray", SWAP: "gray", SERVICE: "gray" } as const;

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const longDate = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** The address the driver goes to for this trip. */
function stopAddress(j: DayJob) {
  const p = j.project;
  const site = formatAddress({ line1: p?.siteAddressLine1, line2: p?.siteAddressLine2, city: p?.siteCity, state: p?.siteState, postalCode: p?.sitePostalCode });
  const fresh = formatAddress({ line1: p?.newAddressLine1, line2: p?.newAddressLine2, city: p?.newCity, state: p?.newState, postalCode: p?.newPostalCode });
  switch (j.type) {
    case "DELIVERY":
      return { label: "Deliver to", address: site };
    case "FROM_STORAGE":
      return j.deliverTo === "SITE" ? { label: "Deliver to", address: site } : { label: "Deliver to (new address)", address: fresh };
    case "TO_STORAGE":
    case "PICKUP":
      return j.rental?.location === "NEW_ADDRESS"
        ? { label: "Pick up at (new address)", address: fresh }
        : { label: "Pick up at", address: site };
    default:
      return { label: "Address", address: site };
  }
}
const yardAddress = (y: { addressLine1: string | null; city: string | null; state: string | null; postalCode: string | null } | null | undefined) =>
  y ? formatAddress({ line1: y.addressLine1, city: y.city, state: y.state, postalCode: y.postalCode }) : "";

export default async function SchedulePage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const session = await requireSession();
  const today = todayIn(session.company.timeZone);
  const { date: raw } = await searchParams;
  const date = raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : today;
  const monday = addDays(date, -((weekday(date) + 6) % 7));
  const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));

  const [jobs, counts, settings, yards, dayHours, overrides] = await Promise.all([
    listDay(session, date),
    countByDay(session, week[0], week[6]),
    getScheduleSettings(session),
    getYards(session),
    getDayHours(session, date),
    listOverrides(session, week[0], week[6]),
  ]);
  const notes = await listNotificationsForJobs(session, jobs.map((j) => j.id));
  const notesFor = (jobId: string) => notes.filter((n) => n.jobId === jobId);
  const hoursFor = (d: string): Block[] => overrides[d] ?? settings.hours[String(weekday(d))] ?? [];
  const canEdit = canEditCustomers(session);
  const isWorkDay = dayHours.blocks.length > 0;

  // Overlap check for a single truck: each timed trip vs the previous timed trip.
  const overlaps = new Set<string>();
  let lastEnd = -1;
  for (const j of jobs) {
    if (!j.plannedTime || j.status === "COMPLETED") continue;
    const start = toMinutes(j.plannedTime);
    if (start < lastEnd) overlaps.add(j.id);
    lastEnd = Math.max(lastEnd, start + j.durationMinutes);
  }

  // Google Maps route: yard → open stops in order → yard.
  const firstYard = jobs.find((j) => j.fromLocation)?.fromLocation ?? jobs.find((j) => j.toLocation)?.toLocation;
  const home = yardAddress(firstYard);
  const openStops = jobs.filter((j) => j.status !== "COMPLETED").map((j) => stopAddress(j).address).filter(Boolean);
  const routeUrl =
    openStops.length > 0
      ? `https://www.google.com/maps/dir/?api=1${home ? `&origin=${encodeURIComponent(home)}` : ""}&destination=${encodeURIComponent(home || openStops[openStops.length - 1])}&waypoints=${encodeURIComponent((home ? openStops : openStops.slice(0, -1)).slice(0, 9).join("|"))}&travelmode=driving`
      : null;

  return (
    <div>
      <PageHeader
        title="Schedule"
        subtitle={`${longDate(date)}${date === today ? " · Today" : ""}${!isWorkDay ? " · Not a working day" : ""}`}
        actions={
          <>
            <Link href={`/schedule?date=${addDays(date, -1)}`} className={btn.secondary} aria-label="Previous day">←</Link>
            <Link href="/schedule" className={btn.secondary}>Today</Link>
            <Link href={`/schedule?date=${addDays(date, 1)}`} className={btn.secondary} aria-label="Next day">→</Link>
          </>
        }
      />

      <nav aria-label="This week" className="mb-4 grid grid-cols-7 gap-1">
        {week.map((d) => {
          const n = counts[d] ?? 0;
          const work = hoursFor(d).length > 0;
          const changed = d in overrides;
          return (
            <Link
              key={d}
              href={`/schedule?date=${d}`}
              aria-current={d === date ? "date" : undefined}
              className={
                "rounded-xl px-1 py-2 text-center text-xs ring-1 " +
                (d === date
                  ? "bg-zinc-900 text-white ring-zinc-900 dark:bg-zinc-100 dark:text-zinc-900"
                  : work
                    ? "bg-white text-zinc-700 ring-zinc-200 hover:bg-zinc-50 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-800"
                    : "bg-zinc-100 text-zinc-400 ring-zinc-200 dark:bg-zinc-950 dark:ring-zinc-800")
              }
            >
              <span className="block">{WEEKDAY_LABELS[weekday(d)]}</span>
              <span className="block text-base font-semibold tabular-nums">{Number(d.slice(8))}</span>
              <span className="block">{n > 0 ? `${n} trip${n > 1 ? "s" : ""}` : "–"}</span>
              {changed && <span className="block text-[10px] font-semibold text-amber-600">changed hours</span>}
            </Link>
          );
        })}
      </nav>

      <div className="mb-4 rounded-2xl bg-white p-4 text-sm ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
        <p>
          <span className="text-zinc-500 dark:text-zinc-400">Working hours: </span>
          <strong>{formatBlocks(dayHours.blocks)}</strong>
          {dayHours.changed && <span className="ml-2 text-amber-700 dark:text-amber-300">(changed for this day{dayHours.note ? `: ${dayHours.note}` : ""})</span>}
        </p>
        {canManageSettings(session) && (
          <DayHoursForm action={setDayHoursAction} date={date} blocks={dayHours.blocks} changed={dayHours.changed} note={dayHours.note} />
        )}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {routeUrl && (
          <a href={routeUrl} target="_blank" rel="noreferrer" className={btn.primary}>
            🗺 Open route in Google Maps
          </a>
        )}
        {canEdit && date > today && jobs.some((j) => j.status === "SCHEDULED") && (
          <SimpleActionButton
            action={sendDayBeforeAction.bind(null, date)}
            label="✉ Send reminders for this day now"
            confirm="Email reminders to customers with trips on this day? (Anyone already reminded is skipped.)"
          />
        )}
        <span className="text-sm text-zinc-500 dark:text-zinc-400">
          To schedule a trip, open a rental (Rentals, or a job site&apos;s box list) and choose “Schedule trip”.
        </span>
      </div>

      {jobs.length === 0 ? (
        <EmptyState>No trips scheduled for this day.</EmptyState>
      ) : (
        <ol className="space-y-3">
          {jobs.map((j, i) => {
            const stop = stopAddress(j);
            const p = j.project;
            const door = j.rental?.doorFacing ?? p?.doorFacing;
            const done = j.status === "COMPLETED";
            const mapsLink = stop.address && `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(stop.address)}`;
            return (
              <li
                key={j.id}
                className={`rounded-2xl p-4 ring-1 ${done ? "bg-zinc-50 opacity-70 ring-zinc-200 dark:bg-zinc-950 dark:ring-zinc-800" : "bg-white ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800"}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-zinc-900 text-sm font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900">
                      {i + 1}
                    </span>
                    <Badge tone={TYPE_TONE[j.type]}>{JOB_TYPE_LABELS[j.type]}</Badge>
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100">{arrivalWindow(j.plannedTime, j.windowMinutes)}</span>
                    <span className="text-sm text-zinc-500 dark:text-zinc-400">· ~{j.durationMinutes} min</span>
                    {j.status !== "SCHEDULED" && <Badge tone={done ? "gray" : "amber"}>{JOB_STATUS_LABELS[j.status]}</Badge>}
                    {overlaps.has(j.id) && <Badge tone="red">Overlaps the previous trip</Badge>}
                    {!done && j.plannedTime && !fitsInBlocks(dayHours.blocks, j.plannedTime, j.durationMinutes) && <Badge tone="red">Outside working hours</Badge>}
                  </div>
                  {canEdit && !done && (
                    <div className="flex gap-1">
                      <form action={moveStopAction.bind(null, j.id, "up")}>
                        <button type="submit" disabled={i === 0} className={btn.secondary} aria-label="Move earlier">↑</button>
                      </form>
                      <form action={moveStopAction.bind(null, j.id, "down")}>
                        <button type="submit" disabled={i === jobs.length - 1} className={btn.secondary} aria-label="Move later">↓</button>
                      </form>
                    </div>
                  )}
                </div>

                <div className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                  <p>
                    <span className="text-zinc-500 dark:text-zinc-400">Box </span>
                    <Link href={`/containers/${j.container?.id}`} className="font-semibold underline">{j.container?.unitNumber}</Link>
                    {j.rental && (
                      <>
                        {" · "}
                        <Link href={`/rentals/${j.rental.id}`} className="underline">rental</Link>
                      </>
                    )}
                  </p>
                  <p>
                    <Link href={`/customers/${p?.customer.id}`} className="font-medium underline">{p?.customer.displayName}</Link>
                    {p?.customer.phone && (
                      <>
                        {" · "}
                        <a href={`tel:${p.customer.phone}`} className="underline">{formatPhone(p.customer.phone)}</a>
                      </>
                    )}
                  </p>
                  <p className="sm:col-span-2">
                    <span className="text-zinc-500 dark:text-zinc-400">{stop.label}: </span>
                    {mapsLink ? <a href={mapsLink} target="_blank" rel="noreferrer" className="underline">{stop.address}</a> : <em>No address on the job site</em>}
                  </p>
                  {(j.type === "TO_STORAGE" || j.type === "PICKUP") && j.toLocation && (
                    <p className="sm:col-span-2"><span className="text-zinc-500 dark:text-zinc-400">Then to: </span>{j.toLocation.name}</p>
                  )}
                  {(j.type === "DELIVERY" || j.type === "FROM_STORAGE") && (
                    <p><span className="text-zinc-500 dark:text-zinc-400">Doors: </span><strong>{door ? DOOR_FACING_LABELS[door] : "Not set – ask"}</strong></p>
                  )}
                  {p?.accessCode && <p><span className="text-zinc-500 dark:text-zinc-400">Gate code: </span><strong>{p.accessCode}</strong></p>}
                  {(p?.siteContactName || p?.siteContactPhone) && (
                    <p>
                      <span className="text-zinc-500 dark:text-zinc-400">Site contact: </span>
                      {p.siteContactName}
                      {p.siteContactPhone && <> · <a href={`tel:${p.siteContactPhone}`} className="underline">{p.siteContactPhone}</a></>}
                    </p>
                  )}
                  {(j.rental?.placementNotes || p?.placementInstructions) && (
                    <p className="sm:col-span-2"><span className="text-zinc-500 dark:text-zinc-400">Placement: </span>{j.rental?.placementNotes || p?.placementInstructions}</p>
                  )}
                  {j.notes && <p className="sm:col-span-2"><span className="text-zinc-500 dark:text-zinc-400">Trip notes: </span>{j.notes}</p>}
                </div>

                {notesFor(j.id).length > 0 && (
                  <ul className="mt-2 space-y-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                    {notesFor(j.id).slice(0, 3).map((n, k) => (
                      <li key={k}>
                        ✉ {n.kind === "DAY_BEFORE" ? "Day-before reminder" : "“On our way” email"}{" "}
                        {n.status === "SENT" ? (
                          <span className="text-emerald-700 dark:text-emerald-300">sent{n.recipient ? ` to ${n.recipient}` : ""}</span>
                        ) : (
                          <span className="text-amber-700 dark:text-amber-300">not sent – {n.reason}</span>
                        )}{" "}
                        · {formatDateTime(n.createdAt, session.company.timeZone)}
                      </li>
                    ))}
                  </ul>
                )}

                {!done && (
                  <div className="mt-3 space-y-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
                    <div className="flex flex-wrap gap-2">
                      {j.status === "SCHEDULED" && <SimpleActionButton action={onMyWayAction.bind(null, j.id)} label="🚚 On my way" />}
                    </div>
                    <CompleteJobForm
                      action={completeJobAction.bind(null, j.id)}
                      withCleanliness={j.type === "DELIVERY" || j.type === "PICKUP"}
                      label={`✓ ${JOB_TYPE_LABELS[j.type]} done`}
                    />
                    {canEdit && (
                      <div className="flex flex-wrap items-start gap-4">
                        <RescheduleForm
                          action={rescheduleAction.bind(null, j.id, j.rental?.id ?? null)}
                          initial={{ date, plannedTime: j.plannedTime ?? "", durationMinutes: String(j.durationMinutes), notes: j.notes ?? "" }}
                        />
                        <SimpleActionButton action={cancelJobAction.bind(null, j.id)} label="Cancel trip" className={btn.link} confirm="Cancel this trip? The box stays where it is." />
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {yards.length === 0 && <p className="mt-4 text-sm text-red-700">Add a yard to plan routes.</p>}
    </div>
  );
}
