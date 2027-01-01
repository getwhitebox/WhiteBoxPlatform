// Container inventory: every unit with its status, location and open issues.
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { CONTAINER_STATUS_LABELS } from "@/lib/labels";
import { findContainerIdByUnit, listContainers } from "@/server/containers";
import { canEditContainers } from "@/server/permissions";
import { fieldClass } from "@/components/form-fields";
import { Badge, btn, EmptyState, PageHeader } from "@/components/ui";
import { STATUS_TONE } from "./status-tone";
import type { ContainerStatus } from "@/generated/prisma/client";

const FILTERS: { value: string; label: string }[] = [
  { value: "", label: "All in service" },
  ...(Object.keys(CONTAINER_STATUS_LABELS) as ContainerStatus[]).map((s) => ({
    value: s,
    label: CONTAINER_STATUS_LABELS[s],
  })),
];

export const metadata = { title: "Containers" };

export default async function ContainersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; attention?: string }>;
}) {
  const { q = "", status = "", attention } = await searchParams;
  const session = await requireSession();

  // Typing an exact unit number jumps straight to that box.
  if (q && /^[a-z]{1,4}\d{1,5}$/i.test(q.trim())) {
    const id = await findContainerIdByUnit(session, q);
    if (id) redirect(`/containers/${id}`);
  }

  const validStatus = FILTERS.some((f) => f.value === status) ? status : "";
  const containers = await listContainers(session, {
    q,
    status: validStatus || undefined,
    attention: attention === "1",
  });

  return (
    <div>
      <PageHeader
        title="Containers"
        subtitle={`${containers.length} ${containers.length === 1 ? "box" : "boxes"}${attention === "1" ? " with open issues" : ""}`}
        actions={
          canEditContainers(session) && (
            <Link href="/containers/new" className={btn.primary}>
              + Add container
            </Link>
          )
        }
      />

      <form className="mb-3 flex flex-wrap gap-2" role="search">
        <label htmlFor="q" className="sr-only">
          Search containers
        </label>
        <input
          id="q"
          name="q"
          defaultValue={q}
          placeholder="Unit number (e.g. WB017), customer or job site…"
          className={`${fieldClass} min-w-0 flex-1 basis-56`}
        />
        <label htmlFor="status" className="sr-only">
          Status
        </label>
        <select id="status" name="status" defaultValue={validStatus} className={`${fieldClass} w-auto!`}>
          {FILTERS.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
        <button type="submit" className={btn.secondary}>
          Search
        </button>
      </form>
      <p className="mb-4 text-sm">
        <Link href={attention === "1" ? "/containers" : "/containers?attention=1"} className={btn.link}>
          {attention === "1" ? "Show all boxes" : "Show only boxes with open issues"}
        </Link>
      </p>

      {containers.length === 0 ? (
        <EmptyState action={<Link href="/containers" className={btn.secondary}>Show all containers</Link>}>No containers match.</EmptyState>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {containers.map((c) => (
            <li key={c.id}>
              <Link
                href={`/containers/${c.id}`}
                className="block rounded-2xl bg-white p-4 ring-1 ring-zinc-200 hover:ring-zinc-400 dark:bg-zinc-900 dark:ring-zinc-800 dark:hover:ring-zinc-600"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-lg font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">{c.unitNumber}</span>
                  <Badge tone={STATUS_TONE[c.status]}>{CONTAINER_STATUS_LABELS[c.status]}</Badge>
                </div>
                <p className="mt-1 truncate text-sm text-zinc-600 dark:text-zinc-400">
                  {c.currentProject
                    ? `${c.currentProject.customer.displayName} · ${c.currentProject.name}`
                    : (c.currentLocation?.name ?? "Location not set")}
                </p>
                <div className="mt-2 flex flex-wrap gap-2 text-xs text-zinc-600 dark:text-zinc-400">
                  <span>{c.containerType.name}</span>
                  {c._count.issues > 0 && (
                    <Badge tone="amber">
                      {c._count.issues} open {c._count.issues === 1 ? "issue" : "issues"}
                    </Badge>
                  )}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
