/**
 * "Export to Excel" for one role — downloads a .zip with the applicants workbook (every applicant's
 * profile, application-question answers, status and FIT) plus their résumé files, linked from the
 * sheet. Disabled when the role has no applications; failures show inline (never swallowed).
 */
import { useExportRoleApplications } from '../../hooks/useApplications.js';
import { I_Download } from '../../ui/index.js';

export function ExportApplicantsButton({
  roleId,
  roleTitle,
  applicationsCount,
}: {
  roleId: string;
  roleTitle: string;
  applicationsCount: number;
}) {
  const exportApps = useExportRoleApplications();
  const none = applicationsCount === 0;
  return (
    <span className="inline-flex flex-col items-end">
      <button
        type="button"
        className="btn btn-ghost btn-sm shrink-0"
        disabled={none || exportApps.isPending}
        title={
          none
            ? 'No applications to export yet'
            : 'Download an Excel sheet of every applicant, with their résumés (.zip)'
        }
        onClick={(e) => {
          e.stopPropagation();
          exportApps.mutate({ roleId, roleTitle });
        }}
      >
        <I_Download size={13} /> {exportApps.isPending ? 'Exporting…' : 'Export to Excel'}
      </button>
      {exportApps.isError && (
        <span role="alert" className="text-[11px] mt-1" style={{ color: 'var(--tone-red-text)' }}>
          {exportApps.error.message}
        </span>
      )}
    </span>
  );
}
