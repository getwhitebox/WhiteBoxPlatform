// One container: where it is, open issues, maintenance and full history.
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/session";
import { formatDate, formatDateTime } from "@/lib/format";
import {
  CLEANLINESS_LABELS,
  CONTAINER_CONDITION_LABELS,
  CONTAINER_STATUS_LABELS,
  EVENT_LABELS,
  ISSUE_SEVERITY_LABELS,
  ISSUE_STATUS_LABELS,
  ISSUE_TYPE_LABELS,
  issueLocation,
  rentalStage,
  type Cleanliness,
} from "@/lib/labels";
import { getContainer } from "@/server/containers";
import { getYards } from "@/server/rentals";
import { signedPhotoUrls } from "@/server/photo-urls";
import { canEditContainers, canReportIssues } from "@/server/permissions";
import { Badge, btn, Card, Details, EmptyState, PageHeader } from "@/components/ui";
import {
  addIssuePhotosAction,
  changeStatusAction,
  moveToYardAction,
  completeMaintenanceAction,
  containerNoteAction,
  inspectionAction,
  resolveIssueAction,
  startMaintenanceAction,
} from "../actions";
import {
  AddPhotosForm,
  CompleteMaintenanceForm,
  MoveYardForm,
  InspectionForm,
  NoteForm,
  ResolveIssueForm,
  StartMaintenanceForm,
  StatusForm,
} from "../container-forms";
import { STATUS_TONE } from "../status-tone";

const SEVERITY_TONE = { COSMETIC: "gray", NEEDS_CLEANING: "amber", NEEDS_REPAIR: "red", OUT_OF_SERVICE: "red" } as const;
const money = (cents: number | null) => (cents === null ? "" : `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`);
const who = (u: { fullName: string | null; email: string } | null) => u?.fullName ?? u?.email ?? "System";

export const metadata = { title: "Container" };

export default async function ContainerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession();
  const result = await getContainer(session, id);
  if (!result) notFound();
  const { container: c, issues, maintenance, events } = result;
  const canEdit = canEditContainers(session);
  const yards = await getYards(session);
  const atYard = ["AVAILABLE", "RESERVED", "MAINTENANCE", "IN_STORAGE", "RETIRED"].includes(result.container.status);
  const canReport = canReportIssues(session);
  const tz = session.company.timeZone;
  const openIssues = issues.filter((i) => i.status === "OPEN");
  const closedIssues = issues.filter((i) => i.status !== "OPEN");
  const openMaintenance = maintenance.filter((m) => m.status === "OPEN");
  const photoUrls = await signedPhotoUrls(issues.flatMap((i) => i.photos.map((p) => p.storagePath)));
  const Photos = ({ photos }: { photos: { id: string; storagePath: string }[] }) =>
    photos.length === 0 ? null : (
      <ul className="mt-2 flex flex-wrap gap-2">
        {photos.map((p) => {
          const url = photoUrls.get(p.storagePath);
          return (
            <li key={p.id}>
              {url ? (
                <a href={url} target="_blank" rel="noreferrer" title="Open full size">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt="Condition photo" className="h-24 w-24 rounded-lg object-cover ring-1 ring-zinc-300 dark:ring-zinc-700" />
                </a>
              ) : (
                <span className="flex h-24 w-24 items-center justify-center rounded-lg bg-zinc-100 text-xs text-zinc-600 dark:text-zinc-400 dark:bg-zinc-800">
                  Photo unavailable
                </span>
              )}
            </li>
          );
        })}
      </ul>
    );
  const onRental = ["RESERVED", "IN_TRANSIT", "ON_RENT", "IN_STORAGE"].includes(c.status);

  return (
    <div className="space-y-4">
      <PageHeader
        back={{ href: "/containers", label: "Containers" }}
        title={c.unitNumber}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={STATUS_TONE[c.status]}>{CONTAINER_STATUS_LABELS[c.status]}</Badge>
            <span>{c.containerType.name}</span>
            <span>· Condition: {CONTAINER_CONDITION_LABELS[c.condition]}</span>
            {openIssues.length > 0 && <Badge tone="amber">{openIssues.length} open {openIssues.length === 1 ? "issue" : "issues"}</Badge>}
          </span>
        }
        actions={
          <>
            {canReport && (
              <Link href={`/containers/${id}/report-issue`} className={btn.primary}>
                Report an issue
              </Link>
            )}
            {canEdit && (
              <Link href={`/containers/${id}/edit`} className={btn.secondary}>
                Edit details
              </Link>
            )}
          </>
        }
      />

      <Card title="Where it is">
        <Details
          items={[
            [
              "Location",
              c.status === "IN_STORAGE" && c.currentLocation ? (
                `${c.currentLocation.name} (stored, full)`
              ) : c.currentProject ? (
                <Link href={`/sites/${c.currentProject.id}`} className="underline">
                  {c.currentProject.customer.displayName} · {c.currentProject.name}
                </Link>
              ) : (
                (c.currentLocation?.name ?? "Not set")
              ),
            ],
            ["Home yard", c.homeLocation?.name],
            [
              "Current rental",
              c.rentals[0] && (
                <Link href={`/rentals/${c.rentals[0].id}`} className="underline">
                  {rentalStage(c.rentals[0])} · {c.rentals[0].project.customer.displayName} ({c.rentals[0].project.name})
                </Link>
              ),
            ],
          ]}
        />
        {canEdit && atYard && (
          <MoveYardForm action={moveToYardAction.bind(null, id)} yards={yards} currentId={c.currentLocation?.id ?? null} />
        )}
      </Card>

      <Card title={`Open issues (${openIssues.length})`}>
        {openIssues.length === 0 ? (
          <EmptyState>No open issues. 👍</EmptyState>
        ) : (
          <ul className="space-y-3">
            {openIssues.map((i) => (
              <li key={i.id} className="rounded-xl bg-zinc-50 p-3 dark:bg-zinc-950">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">{ISSUE_TYPE_LABELS[i.type]}</span>
                  <Badge tone={SEVERITY_TONE[i.severity]}>{ISSUE_SEVERITY_LABELS[i.severity]}</Badge>
                  {issueLocation(i) && <span className="text-sm text-zinc-600 dark:text-zinc-400">{issueLocation(i)}</span>}
                  {i.approxSize && <span className="text-sm text-zinc-600 dark:text-zinc-400">· {i.approxSize}</span>}
                </div>
                {i.description && <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-800 dark:text-zinc-200">{i.description}</p>}
                <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
                  Reported by {who(i.reportedBy)} · {formatDateTime(i.reportedAt, tz)}
                  {i.project && ` · at ${i.project.customer.displayName} (${i.project.name})`}
                </p>
                <Photos photos={i.photos} />
                {canReport && (
                  <div className="flex flex-wrap gap-x-4">
                    <ResolveIssueForm action={resolveIssueAction.bind(null, i.id, id)} />
                    <AddPhotosForm
                      action={addIssuePhotosAction.bind(null, i.id, id)}
                      companyId={session.company.id}
                      containerId={id}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {closedIssues.length > 0 && (
          <details className="mt-3">
            <summary className={`${btn.link} cursor-pointer`}>Closed issues ({closedIssues.length})</summary>
            <ul className="mt-2 space-y-2">
              {closedIssues.map((i) => (
                <li key={i.id} className="text-sm text-zinc-600 dark:text-zinc-400">
                  <span className="text-zinc-900 dark:text-zinc-100">{ISSUE_TYPE_LABELS[i.type]}</span>
                  {issueLocation(i) && ` · ${issueLocation(i)}`} · {ISSUE_STATUS_LABELS[i.status]} {formatDate(i.resolvedAt)}
                  {i.resolutionNote && ` – ${i.resolutionNote}`}
                  <Photos photos={i.photos} />
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>

      {canReport && (
        <Card title="Quick condition check">
          <InspectionForm action={inspectionAction.bind(null, id)} />
        </Card>
      )}

      <Card title="Maintenance">
        {openMaintenance.length === 0 && maintenance.length === 0 && (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">No maintenance recorded.</p>
        )}
        <ul className="space-y-3">
          {openMaintenance.map((m) => (
            <li key={m.id} className="rounded-xl bg-amber-50 p-3 dark:bg-amber-950/40">
              <p className="font-medium text-zinc-900 dark:text-zinc-100">{m.description}</p>
              <p className="text-xs text-zinc-600 dark:text-zinc-400">
                In progress since {formatDate(m.startedOn)}
                {m.vendor && ` · ${m.vendor}`}
              </p>
              {canEdit && <CompleteMaintenanceForm action={completeMaintenanceAction.bind(null, m.id, id)} />}
            </li>
          ))}
          {maintenance
            .filter((m) => m.status !== "OPEN")
            .map((m) => (
              <li key={m.id} className="text-sm text-zinc-600 dark:text-zinc-400">
                <span className="text-zinc-900 dark:text-zinc-100">{m.description}</span> · {formatDate(m.startedOn)}
                {m.completedOn && ` – ${formatDate(m.completedOn)}`}
                {m.costCents !== null && ` · ${money(m.costCents)}`}
                {m.vendor && ` · ${m.vendor}`}
              </li>
            ))}
        </ul>
        {canEdit && !onRental && c.status !== "RETIRED" && (
          <StartMaintenanceForm action={startMaintenanceAction.bind(null, id)} />
        )}
      </Card>

      <Card title="History">
        {canReport && (
          <div className="mb-4">
            <NoteForm action={containerNoteAction.bind(null, id)} />
          </div>
        )}
        {events.length === 0 ? (
          <EmptyState>No history yet.</EmptyState>
        ) : (
          <ol className="relative space-y-4 border-l border-zinc-200 pl-5 dark:border-zinc-800">
            {events.map((e) => {
              const details = (e.details ?? {}) as { cleanliness?: Cleanliness; outcome?: string; from?: string; to?: string; costCents?: number };
              return (
                <li key={e.id} className="relative">
                  <span className="absolute -left-[26px] top-1.5 h-2.5 w-2.5 rounded-full bg-zinc-400 ring-4 ring-white dark:ring-zinc-900" />
                  <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    {EVENT_LABELS[e.type]}
                    {e.toStatus && e.fromStatus !== e.toStatus && (
                      <span className="font-normal text-zinc-600 dark:text-zinc-400">
                        {" "}
                        → {CONTAINER_STATUS_LABELS[e.toStatus]}
                      </span>
                    )}
                    {details.cleanliness && (
                      <span className="font-normal text-zinc-600 dark:text-zinc-400"> · {CLEANLINESS_LABELS[details.cleanliness]}</span>
                    )}
                    {details.outcome && (
                      <span className="font-normal text-zinc-600 dark:text-zinc-400">
                        {" "}
                        · {details.outcome === "ACCEPTED" ? "accepted as wear" : "cleaned / repaired"}
                      </span>
                    )}
                    {e.type === "CONDITION_CHANGED" && details.to && (
                      <span className="font-normal text-zinc-600 dark:text-zinc-400">
                        {" "}
                        · {CONTAINER_CONDITION_LABELS[details.from as keyof typeof CONTAINER_CONDITION_LABELS]} →{" "}
                        {CONTAINER_CONDITION_LABELS[details.to as keyof typeof CONTAINER_CONDITION_LABELS]}
                      </span>
                    )}
                    {typeof details.costCents === "number" && (
                      <span className="font-normal text-zinc-600 dark:text-zinc-400"> · {money(details.costCents)}</span>
                    )}
                  </p>
                  {e.notes && <p className="whitespace-pre-wrap text-sm text-zinc-700 dark:text-zinc-300">{e.notes}</p>}
                  <p className="text-xs text-zinc-600 dark:text-zinc-400">
                    {formatDateTime(e.occurredAt, tz)} · {who(e.recordedBy)}
                    {e.toLocation && ` · ${e.toLocation.name}`}
                    {e.project && (
                      <>
                        {" · "}
                        <Link href={`/sites/${e.project.id}`} className="underline">
                          {e.project.name}
                        </Link>
                      </>
                    )}
                  </p>
                </li>
              );
            })}
          </ol>
        )}
      </Card>

      {canEdit && (
        <Card title="Change status">
          {onRental ? (
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              This box is on a rental. Its status changes automatically through rentals and scheduled jobs.
            </p>
          ) : (
            <StatusForm action={changeStatusAction.bind(null, id)} current={c.status} />
          )}
        </Card>
      )}
    </div>
  );
}
