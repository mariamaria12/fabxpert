'use client';

import {
  formatProjectDueDate,
  getProjectStatusBadgeClassName,
  getProjectStatusLabel,
  isProjectDueDateOverdue,
  listProjects,
  type ProjectDto,
  type ProjectListSortBy,
  type ProjectReportResponse,
  type ProjectStatus,
  type SortOrder,
} from '@fabxpert/shared';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { DataTable, type DataTableColumn } from '@/components/DataTable';
import {
  ProjectNameCell,
  projectClientTableColumnLayout,
  projectCodeTableColumnLayout,
  projectNameTableColumnLayout,
  TruncatedTableCell,
} from '@/components/ProjectNameCell';
import { FinisajBadge } from '@/components/FinisajBadge';
import { ProjectComplexityBadge } from '@/components/ProjectComplexityBadge';
import { Pagination } from '@/components/Pagination';
import {
  ProjectListFilters,
  projectSearchInputClassName,
} from '@/components/ProjectListFilters';
import { useSearchAutofillProps } from '@/components/inputAutofill';
import {
  TABLE_DETAILS_VIEW_IDS,
  TABLE_DETAILS_VIEWS,
  ViewToggle,
  type TableDetailsView,
} from '@/components/ViewToggle';
import { useViewPreference } from '@/hooks/useViewPreference';
import { useOpenReportParam } from '@/hooks/useOpenReportParam';
import { STATUS_FILTER_OPTIONS } from '@/utils/projectStatusFilter';
import { replaceById } from '@/utils/replaceById';
import { formatDurationMinutes } from '@/app/(app)/timesheets/timesheetFormat';
import { formatProjectEstimatedHours } from '@/utils/projectEstimatedHours';
import { formatProjectWeight } from '@/utils/projectWeight';
import { formatProjectWeldLength } from '@/utils/projectWeldLength';
import { apiErrorToastMessage } from '@/utils/apiToastMessage';
import { useRegisterPanouRefetch } from '../PanouRefreshContext';
import { ProjectFormPanel } from '../projects/ProjectFormPanel';
import { ProjectAssemblyCountCell } from '../projects/ProjectAssemblyCountCell';
import { ProjectProgressCell } from '../projects/ProjectProgressCell';
import { ProjectDetailsList } from '../projects/ProjectDetailsList';
import { projectActionsColumn, ProjectRowActions } from '../projects/projectActionsColumn';
import { ProjectReportPanel } from '../reports/ProjectReportPanel';
import {
  PanouPinnedProjectsSection,
  type PanouPinnedProjectsSectionHandle,
} from './PanouPinnedProjectsSection';
import { usePanouDashboard } from './PanouDashboardContext';
import { ProjectPinButton } from './ProjectPinButton';
import { ProjectBreakdownRow } from './ProjectBreakdownRow';
import { useScrollToReturnProject } from './panouReturnPoint';
import { ProjectRoleColorsProvider, ProjectVisibleForCell } from './panouProjectVisibility';

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 300;
// IN_PRODUCTIE first, then the rest of the workflow by start date, FINALIZAT last.
const DEFAULT_SORT_BY: ProjectListSortBy = 'statusPriority';
const DEFAULT_SORT_ORDER: SortOrder = 'asc';

type EditPanelState = { open: false } | { open: true; project: ProjectDto };
function nullableCell(value: string | null | undefined) {
  if (!value) {
    return <span className="text-text-muted">—</span>;
  }
  return value;
}

function ProjectStatusBadge({ status }: { status: ProjectDto['status'] }) {
  return (
    <span
      className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${getProjectStatusBadgeClassName(status)}`}
    >
      {getProjectStatusLabel(status)}
    </span>
  );
}

function DueDateCell({ project }: { project: ProjectDto }) {
  if (!project.dueDate) {
    return <span className="text-text-muted">—</span>;
  }

  const overdue = isProjectDueDateOverdue(project.dueDate, project.status);
  return (
    <span className={overdue ? 'text-danger' : 'text-text-secondary'}>
      {formatProjectDueDate(project.dueDate)}
    </span>
  );
}

function useProjectTableColumns(options?: {
  showPinColumn?: boolean;
  onPinToggled?: (updated: ProjectDto) => void;
  /** Adds the trailing report + pencil column. */
  rowActions?: {
    onEdit: (project: ProjectDto) => void;
    onOpenReport: (projectId: string) => void;
  };
}): DataTableColumn<ProjectDto>[] {
  const showPinColumn = options?.showPinColumn;
  const onPinToggled = options?.onPinToggled;
  const rowActions = options?.rowActions;

  return useMemo((): DataTableColumn<ProjectDto>[] => {
    const columns: DataTableColumn<ProjectDto>[] = [];

    if (showPinColumn) {
      columns.push({
        key: 'pin',
        header: '',
        width: '44px',
        render: (row) => (
          <ProjectPinButton
            project={row}
            onToggled={(updated) => onPinToggled?.(updated)}
          />
        ),
      });
    }

    columns.push(
      {
        key: 'code',
        header: 'Cod',
        sortKey: 'code',
        width: projectCodeTableColumnLayout.width,
        className: projectCodeTableColumnLayout.className,
        render: (row) => <TruncatedTableCell text={row.code} />,
      },
      {
        key: 'denumireLucrare',
        header: 'Nume',
        sortKey: 'denumireLucrare',
        width: projectNameTableColumnLayout.width,
        className: projectNameTableColumnLayout.className,
        render: (row) =>
          row.denumireLucrare ? (
            <ProjectNameCell name={row.denumireLucrare} />
          ) : (
            nullableCell(null)
          ),
      },
      {
        key: 'finisaj',
        header: 'Finisaj',
        sortKey: 'finisaj',
        width: '130px',
        className: 'overflow-hidden text-text-secondary',
        render: (row) =>
          row.finisaj ? <FinisajBadge value={row.finisaj} /> : nullableCell(null),
      },
      {
        key: 'progress',
        header: 'Progres',
        width: '130px',
        render: (row) => <ProjectProgressCell progressPercent={row.progressPercent} />,
      },
      {
        key: 'weight',
        header: 'Greutate',
        sortKey: 'weight',
        width: '110px',
        className: 'text-right tabular-nums text-text-secondary',
        render: (row) =>
          row.weight === null ? nullableCell(null) : formatProjectWeight(row.weight),
      },
      {
        key: 'piecesPerTon',
        header: 'Complexitate',
        sortKey: 'piecesPerTon',
        width: '160px',
        render: (row) =>
          row.piecesPerTon === null ? (
            nullableCell(null)
          ) : (
            <ProjectComplexityBadge piecesPerTon={row.piecesPerTon} showValue />
          ),
      },
      {
        key: 'weldLengthMeters',
        header: 'Sudură',
        sortKey: 'weldLengthMeters',
        width: '110px',
        className: 'text-right tabular-nums text-text-secondary',
        render: (row) =>
          row.weldLengthMeters === null
            ? nullableCell(null)
            : formatProjectWeldLength(row.weldLengthMeters),
      },
      {
        key: 'estimatedHours',
        header: 'Ore estimate',
        sortKey: 'estimatedHours',
        width: '110px',
        className: 'text-right tabular-nums text-text-secondary',
        render: (row) =>
          row.estimatedHours === null
            ? nullableCell(null)
            : formatProjectEstimatedHours(row.estimatedHours),
      },
      {
        // Summed on the server per page, so it has no sort.
        key: 'loggedMinutes',
        header: 'Ore logate',
        width: '110px',
        className: 'text-right tabular-nums text-text-secondary',
        render: (row) =>
          row.loggedMinutes === 0 ? nullableCell(null) : formatDurationMinutes(row.loggedMinutes),
      },
      {
        // Full template name — key differs from the DTO field so the stored
        // column preferences of existing users pick up the hidden-by-default.
        key: 'projectName',
        header: 'Proiect',
        sortKey: 'name',
        defaultVisible: false,
        width: projectNameTableColumnLayout.width,
        className: projectNameTableColumnLayout.className,
        render: (row) => <ProjectNameCell name={row.name} />,
      },
      {
        key: 'company',
        header: 'Client',
        sortKey: 'company',
        width: projectClientTableColumnLayout.width,
        className: projectClientTableColumnLayout.className,
        render: (row) => <TruncatedTableCell text={row.company.name} />,
      },
      {
        key: 'startDate',
        header: 'Dată începere',
        sortKey: 'startDate',
        width: '110px',
        render: (row) =>
          row.startDate ? (
            <span className="text-text-secondary">{formatProjectDueDate(row.startDate)}</span>
          ) : (
            nullableCell(null)
          ),
      },
      {
        key: 'dueDate',
        header: 'Termen',
        sortKey: 'dueDate',
        width: '90px',
        render: (row) => <DueDateCell project={row} />,
      },
      {
        key: 'status',
        header: 'Status',
        width: '150px',
        render: (row) => <ProjectStatusBadge status={row.status} />,
      },
      {
        key: 'assemblyCount',
        header: 'Ansamble',
        width: '110px',
        className: 'text-center',
        render: (row) => <ProjectAssemblyCountCell project={row} />,
      },
      {
        key: 'visibleForRoles',
        header: 'Vizibil pentru',
        width: '200px',
        className: 'text-text-secondary overflow-visible',
        render: (row) => (
          <ProjectVisibleForCell
            roles={row.visibleForRoles}
            readyForExecution={row.readyForExecution || row.isOnSite}
          />
        ),
      },
    );

    if (rowActions) {
      columns.push(
        projectActionsColumn(rowActions.onEdit, rowActions.onOpenReport),
      );
    }

    return columns;
  }, [onPinToggled, rowActions, showPinColumn]);
}

export type ProjectTableSectionHandle = {
  applyProjectUpdate: (updated: ProjectDto) => void;
  refetch: () => void;
};

const ProjectTableSection = forwardRef<
  ProjectTableSectionHandle,
  {
    title: string;
    statusGroup: 'in_progress' | 'completed';
    showPinColumn?: boolean;
    /** Given, each row ends in report + pencil buttons. */
    onOpenReport?: (projectId: string) => void;
    /** Comes from the panou toolbar; the completed table only has a search. */
    readyForExecution: boolean | null;
    onPinToggled?: (updated: ProjectDto) => void;
    onProjectUpdated?: (updated: ProjectDto) => void;
    view: TableDetailsView;
    /** Beside the title, e.g. the table / details switch. */
    titleAside?: ReactNode;
  }
>(function ProjectTableSection(
  {
    title,
    view,
    titleAside,
    statusGroup,
    showPinColumn = false,
    onOpenReport,
    readyForExecution,
    onPinToggled,
    onProjectUpdated,
  },
  ref,
) {
  const { returnPoint } = usePanouDashboard();
  const searchAutofill = useSearchAutofillProps();
  // Back from the pontaje: the row that was open, on the page it was on.
  const returnProjectId = returnPoint?.source === statusGroup ? returnPoint.projectId : null;
  const [page, setPage] = useState(returnProjectId ? (returnPoint?.page ?? 1) : 1);
  // Completed projects open on the most recently finished ones, the same order
  // they have at the end of the Proiecte list.
  const [sortBy, setSortBy] = useState<ProjectListSortBy>(
    statusGroup === 'completed' ? 'completedAt' : DEFAULT_SORT_BY,
  );
  const [sortOrder, setSortOrder] = useState<SortOrder>(
    statusGroup === 'completed' ? 'desc' : DEFAULT_SORT_ORDER,
  );
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editPanel, setEditPanel] = useState<EditPanelState>({ open: false });
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilters, setStatusFilters] = useState<ProjectStatus[]>([]);
  const [visibilityFilters, setVisibilityFilters] = useState<string[]>([]);
  // Seeded from the panou toolbar; the local filter takes over once changed.
  const [readyFilter, setReadyFilter] = useState<boolean | null>(readyForExecution);
  const fetchSeqRef = useRef(0);

  useEffect(() => {
    setReadyFilter(readyForExecution);
  }, [readyForExecution]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // A narrower filter can leave the current page empty. Not on mount: the
  // page may have been restored from where Back returned to.
  const filtersTouched = useRef(false);
  useEffect(() => {
    if (!filtersTouched.current) {
      filtersTouched.current = true;
      return;
    }
    setPage(1);
  }, [readyFilter, debouncedSearch, statusFilters, visibilityFilters]);

  const loadProjects = useCallback(async () => {
    const fetchSeq = ++fetchSeqRef.current;
    setLoading(true);
    setError(null);
    let keepLoadingForPageClamp = false;

    try {
      const response = await listProjects({
        page,
        pageSize: PAGE_SIZE,
        statusGroup,
        search: debouncedSearch || undefined,
        status: statusFilters.length > 0 ? statusFilters : undefined,
        visibleFor:
          visibilityFilters.length > 0
            ? (visibilityFilters as Array<'everyone' | string>)
            : undefined,
        readyForExecution: readyFilter ?? undefined,
        sortBy,
        sortOrder,
      });
      if (fetchSeq !== fetchSeqRef.current) {
        return;
      }

      // Filter/sort can shrink the result set below the current page.
      if (response.data.length === 0 && response.meta.total > 0 && page > 1) {
        keepLoadingForPageClamp = true;
        setPage(1);
        return;
      }

      setProjects(response.data);
      setTotal(response.meta.total);
    } catch (caught) {
      if (fetchSeq !== fetchSeqRef.current) {
        return;
      }
      setError(apiErrorToastMessage(caught));
    } finally {
      if (fetchSeq === fetchSeqRef.current && !keepLoadingForPageClamp) {
        setLoading(false);
      }
    }
  }, [
    page,
    statusGroup,
    debouncedSearch,
    statusFilters,
    visibilityFilters,
    readyFilter,
    sortBy,
    sortOrder,
  ]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  useRegisterPanouRefetch(`panou-projects-${statusGroup}`, loadProjects);

  useScrollToReturnProject(
    () =>
      returnProjectId
        ? document.querySelector(`tr[data-row-key="${CSS.escape(returnProjectId)}"]`)
        : null,
    !loading && projects.length > 0,
  );

  useImperativeHandle(
    ref,
    () => ({
      applyProjectUpdate: (updated: ProjectDto) => {
        const belongsToSection =
          statusGroup === 'completed'
            ? updated.status === 'FINALIZAT'
            : updated.status !== 'FINALIZAT';

        // A project that just moved into this section (reopened from the
        // completed table) is not on this page yet; the list is read again so
        // it lands where the sort puts it.
        if (belongsToSection && !projects.some((project) => project.id === updated.id)) {
          void loadProjects();
          return;
        }

        setProjects((current) => {
          const exists = current.some((project) => project.id === updated.id);

          if (!belongsToSection) {
            return current.filter((project) => project.id !== updated.id);
          }

          if (exists) {
            return replaceById(current, updated);
          }

          return current;
        });
      },
      refetch: () => {
        void loadProjects();
      },
    }),
    [loadProjects, projects, statusGroup],
  );

  function handleSortChange(nextSortBy: string, nextSortOrder: SortOrder) {
    setPage(1);
    setSortBy(nextSortBy as ProjectListSortBy);
    setSortOrder(nextSortOrder);
  }

  function handlePinToggled(updated: ProjectDto) {
    setProjects((current) => replaceById(current, updated));
    onPinToggled?.(updated);
  }

  function openEdit(project: ProjectDto) {
    setEditPanel({ open: true, project });
  }

  function closeEditPanel() {
    setEditPanel({ open: false });
  }

  function handleProjectSaved(updated?: ProjectDto) {
    if (updated) {
      onProjectUpdated?.(updated);
    }
    closeEditPanel();
    void loadProjects();
  }
  const columnsWithPin = useProjectTableColumns({
    showPinColumn,
    onPinToggled: handlePinToggled,
    rowActions: onOpenReport ? { onEdit: openEdit, onOpenReport } : undefined,
  });

  const titleRow = (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <h3 className="text-sm font-medium text-text-secondary">{title}</h3>
      {titleAside}
    </div>
  );

  const hasActiveFilters =
    readyFilter !== null ||
    statusFilters.length > 0 ||
    visibilityFilters.length > 0 ||
    debouncedSearch.length > 0;

  const emptyMessage = hasActiveFilters
    ? statusGroup === 'in_progress'
      ? 'Niciun proiect în curs pentru filtrele selectate.'
      : 'Niciun proiect finalizat pentru filtrele selectate.'
    : statusGroup === 'in_progress'
      ? 'Niciun proiect în curs.'
      : 'Niciun proiect finalizat.';

  return (
    <div>
      {/* Full filters on the in-progress table (collapsed on phones by the
          component itself); the completed table gets only the search field. */}
      {statusGroup === 'completed' && (
        <div className="mt-3 max-w-md">
          <input
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Caută după denumire, cod sau client..."
            aria-label="Caută în proiectele finalizate"
            className={projectSearchInputClassName}
            {...searchAutofill}
          />
        </div>
      )}
      {statusGroup === 'in_progress' && (
        <ProjectListFilters
          idPrefix={`panou-projects-${statusGroup}`}
          className="mt-3"
          statusOptions={STATUS_FILTER_OPTIONS}
          statusValues={statusFilters}
          onStatusChange={setStatusFilters}
          visibilityValues={visibilityFilters}
          onVisibilityChange={setVisibilityFilters}
          readyForExecution={readyFilter}
          onReadyForExecutionChange={setReadyFilter}
          search={{
            value: searchInput,
            onChange: setSearchInput,
          }}
        />
      )}

      {error && (
        <div className="mt-3 flex items-center justify-between gap-4 rounded-md border border-border-subtle bg-[var(--color-toast-error-bg)] px-4 py-3">
          <p className="text-sm text-danger">{error}</p>
          <button
            type="button"
            onClick={() => void loadProjects()}
            className="shrink-0 rounded-md border border-border px-3 py-1.5 text-sm text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary"
          >
            Reîncearcă
          </button>
        </div>
      )}

      {!loading && !error && total === 0 && (
        <>
          <div className="mt-3">{titleRow}</div>
          <div className="mt-2 mb-2 flex min-h-[7rem] flex-col items-center justify-center rounded-md border border-dashed border-border-subtle px-4 py-8 text-center">
            <p className="text-sm text-text-muted">{emptyMessage}</p>
          </div>
        </>
      )}

      {(loading || total > 0) && (
        <div className="mt-3">
          {view === 'details' ? (
            <>
              <div className="mb-2 min-h-8">{titleRow}</div>
              <ProjectDetailsList
                projects={projects}
                loading={loading}
                defaultExpandedIds={returnProjectId ? [returnProjectId] : undefined}
                renderActions={(row) => (
                  <>
                    {showPinColumn && (
                      <ProjectPinButton project={row} onToggled={handlePinToggled} />
                    )}
                    {onOpenReport && (
                      <ProjectRowActions
                        project={row}
                        onEdit={openEdit}
                        onOpenReport={onOpenReport}
                      />
                    )}
                  </>
                )}
                renderExpanded={(row) => (
                  <ProjectBreakdownRow
                    projectId={row.id}
                    updatedAt={row.updatedAt}
                    source={statusGroup}
                    page={page}
                    onEdit={() => openEdit(row)}
                    onOpenReport={() => onOpenReport?.(row.id)}
                    activitiesOnly
                  />
                )}
              />
            </>
          ) : (
            <DataTable
              title={titleRow}
              storageKey="panou-projects"
              columns={columnsWithPin}
              data={projects}
              rowKey={(row) => row.id}
              rowAccentColor={(row) => row.color ?? 'var(--color-border-subtle)'}
              loading={loading}
              emptyMessage={emptyMessage}
              sortBy={sortBy}
              sortOrder={sortOrder}
              onSortChange={handleSortChange}
              defaultExpandedKeys={returnProjectId ? [returnProjectId] : undefined}
              expandedRowFitsViewport
              renderExpandedRow={(row) => (
                <ProjectBreakdownRow
                  projectId={row.id}
                  updatedAt={row.updatedAt}
                  source={statusGroup}
                  page={page}
                  onEdit={() => openEdit(row)}
                  onOpenReport={() => onOpenReport?.(row.id)}
                />
              )}
            />
          )}
          {!loading && total > 0 && (
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              onPageChange={setPage}
            />
          )}
        </div>
      )}

      {editPanel.open ? (
        <ProjectFormPanel
          open
          mode="edit"
          project={editPanel.project}
          onClose={closeEditPanel}
          onSaved={handleProjectSaved}
        />
      ) : null}
    </div>
  );
});

export function PanouProjectsView() {
  const { readyForExecution, returnPoint } = usePanouDashboard();
  const pinnedSectionRef = useRef<PanouPinnedProjectsSectionHandle>(null);
  const inProgressTableRef = useRef<ProjectTableSectionHandle>(null);
  const completedTableRef = useRef<ProjectTableSectionHandle>(null);
  const [reportProjectId, setReportProjectId] = useOpenReportParam();
  // Collapsed by default: the completed table is the rarely-read one, and while
  // it's closed it isn't mounted, so it costs no fetch. Coming back to an open
  // report reopens it only when that project is a finished one — its status is
  // known once the fișa itself has loaded.
  const [completedOpen, setCompletedOpen] = useState(returnPoint?.source === 'completed');
  const [view, setView] = useViewPreference('panou-projects', TABLE_DETAILS_VIEW_IDS, 'table');
  const returnedToReportId = useRef(reportProjectId);

  const handleReportLoaded = useCallback((report: ProjectReportResponse) => {
    if (report.project.id === returnedToReportId.current && report.project.status === 'FINALIZAT') {
      setCompletedOpen(true);
    }
    returnedToReportId.current = null;
  }, []);

  const handlePinToggled = useCallback((updated: ProjectDto) => {
    if (updated.isPinned) {
      void pinnedSectionRef.current?.refetch();
      return;
    }

    pinnedSectionRef.current?.removeProject(updated.id);
  }, []);

  const handleProjectUnpinned = useCallback((updated: ProjectDto) => {
    inProgressTableRef.current?.applyProjectUpdate(updated);
    completedTableRef.current?.applyProjectUpdate(updated);

    if (updated.status === 'FINALIZAT') {
      completedTableRef.current?.refetch();
    }
  }, []);

  const handlePinnedProjectUpdated = useCallback((updated: ProjectDto) => {
    inProgressTableRef.current?.applyProjectUpdate(updated);
    completedTableRef.current?.applyProjectUpdate(updated);

    if (updated.status === 'FINALIZAT') {
      completedTableRef.current?.refetch();
    }
  }, []);

  const handleTableProjectUpdated = useCallback(
    (updated: ProjectDto) => {
      if (updated.isPinned) {
        void pinnedSectionRef.current?.refetch();
      } else {
        pinnedSectionRef.current?.removeProject(updated.id);
      }

      handlePinnedProjectUpdated(updated);
    },
    [handlePinnedProjectUpdated],
  );

  return (
    <ProjectRoleColorsProvider>
    <section className="mt-6 space-y-8">
      <PanouPinnedProjectsSection
        ref={pinnedSectionRef}
        onProjectUnpinned={handleProjectUnpinned}
        onProjectUpdated={handlePinnedProjectUpdated}
        onOpenReport={setReportProjectId}
      />
      <ProjectTableSection
        ref={inProgressTableRef}
        title="Proiecte în curs"
        view={view}
        titleAside={<ViewToggle options={TABLE_DETAILS_VIEWS} value={view} onChange={setView} />}
        statusGroup="in_progress"
        showPinColumn
        onOpenReport={setReportProjectId}
        readyForExecution={readyForExecution}
        onPinToggled={handlePinToggled}
        onProjectUpdated={handleTableProjectUpdated}
      />
      <div className="space-y-4">
        {/* Same look as FiltersToggle, but shown on desktop too. */}
        <button
          type="button"
          onClick={() => setCompletedOpen((open) => !open)}
          aria-expanded={completedOpen}
          className="inline-flex items-center gap-1 text-xs font-medium text-accent transition-opacity hover:opacity-80"
        >
          <i className="ti ti-checks text-sm" aria-hidden="true" />
          {completedOpen ? 'Ascunde proiecte finalizate' : 'Afișează proiecte finalizate'}
          <i
            className={`ti ${completedOpen ? 'ti-chevron-up' : 'ti-chevron-down'} text-sm`}
            aria-hidden="true"
          />
        </button>
        {completedOpen && (
          <ProjectTableSection
            ref={completedTableRef}
            title="Proiecte finalizate"
            view={view}
            titleAside={
              <ViewToggle options={TABLE_DETAILS_VIEWS} value={view} onChange={setView} />
            }
            statusGroup="completed"
            onOpenReport={setReportProjectId}
            readyForExecution={null}
            onProjectUpdated={handleTableProjectUpdated}
          />
        )}
      </div>

      <ProjectReportPanel
        projectId={reportProjectId}
        onClose={() => setReportProjectId(null)}
        onLoaded={handleReportLoaded}
      />
    </section>
    </ProjectRoleColorsProvider>
  );
}
