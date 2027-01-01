import { notFound, redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { getContainer } from "@/server/containers";
import { canReportIssues } from "@/server/permissions";
import { PageHeader } from "@/components/ui";
import { reportIssueAction } from "../../actions";
import { IssueForm } from "../../container-forms";

export const metadata = { title: "Report an issue" };

export default async function ReportIssuePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession();
  if (!canReportIssues(session)) redirect(`/containers/${id}`);
  const result = await getContainer(session, id);
  if (!result) notFound();

  return (
    <div>
      <PageHeader
        title={`Report an issue on ${result.container.unitNumber}`}
        back={{ href: `/containers/${id}`, label: result.container.unitNumber }}
      />
      <IssueForm
        action={reportIssueAction.bind(null, id)}
        cancelHref={`/containers/${id}`}
        companyId={session.company.id}
        containerId={id}
      />
    </div>
  );
}
