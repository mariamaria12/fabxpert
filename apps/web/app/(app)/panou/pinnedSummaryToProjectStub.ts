import type { PinnedProjectSummaryRow, ProjectDto } from '@fabxpert/shared';

/** Enough for ProjectFormPanel to open immediately; full data is fetched inside the panel. */
export function pinnedSummaryToProjectStub(row: PinnedProjectSummaryRow): ProjectDto {
  return {
    id: row.id,
    name: row.name,
    denumireLucrare: row.denumireLucrare,
    finisaj: row.finisaj,
    weight: row.weight,
    estimatedHours: row.estimatedHours,
    piecesPerTon: row.piecesPerTon,
    weldLengthMeters: row.weldLengthMeters,
    notes: null,
    code: row.code,
    status: row.status,
    startDate: row.startDate,
    dueDate: row.dueDate,
    readyForExecution: row.readyForExecution,
    // A pinned project is never internal.
    isInternal: false,
    isOnSite: row.isOnSite ?? false,
    isPinned: true,
    indexPanou: row.indexPanou,
    panouColumn: row.panouColumn,
    color: row.color,
    companyId: row.company.id,
    company: row.company,
    visibleForRoles: row.visibleForRoles ?? [],
    assemblyCount: 0,
    assembliesWithoutWeight: 0,
    progressPercent: row.progressPercent,
    loggedMinutes: row.totalMinutes,
    untrackedActivityIds: [],
    createdAt: '',
    updatedAt: '',
  };
}
