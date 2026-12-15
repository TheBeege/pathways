import { getUser } from "@/lib/auth";
import { isCurator, type ReportTarget } from "@/lib/domain";
import { listReports, targetPath } from "@/lib/reports";
import { ReportList } from "./report-list";
import { ReportProblem } from "./report-problem";
import { Section } from "./ui";

/** "Report a problem" plus any reports already made, for a reaction, metabolite or gene page. */
export async function ReportsSection({ targetKind, targetId }: { targetKind: ReportTarget; targetId: string }) {
  const [user, reports] = await Promise.all([getUser(), listReports({ targetKind, targetId, limit: 50 })]);
  const open = reports.filter((r) => r.status === "open").length;
  return (
    <Section title="Problems reported" count={open} id="reports">
      <p className="mb-3 text-sm text-muted">
        Something wrong here, such as the enzyme, the place in the cell or the equation? Tell a curator, even if you
        can&apos;t fix it yourself.
      </p>
      <div id="report" className="scroll-mt-44">
        <ReportProblem
          targetKind={targetKind}
          targetId={targetId}
          signedIn={!!user}
          next={`${targetPath(targetKind, targetId)}#report`}
        />
      </div>
      {reports.length > 0 && (
        <div className="mt-4">
          <ReportList reports={reports} curator={isCurator(user?.role)} />
        </div>
      )}
    </Section>
  );
}
