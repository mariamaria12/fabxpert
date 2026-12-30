/**
 * Marks a project the mobile app offers under "Pe șantier". The tick is set by
 * hand and nothing clears it, so it is shown wherever a project is listed:
 * a job that has left the site should not keep it unnoticed.
 */
export function OnSiteBadge({ className }: { className?: string }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded border border-border-subtle px-1.5 py-0.5 text-[11px] font-medium text-text-secondary ${className ?? ''}`}
      title="Apare pe telefon la „Pe șantier”"
    >
      <i className="ti ti-crane text-[12px]" aria-hidden="true" />
      Pe șantier
    </span>
  );
}
