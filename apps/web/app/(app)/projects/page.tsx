'use client';

import {
  formatProjectDueDate,
  getProject,
  getProjectStatusBadgeClassName,
  getProjectStatusLabel,
  isProjectDueDateOverdue,
  listProjects,
  type ProjectDto,
  type ProjectListSortBy,
  type ProjectStatus,
  type SortOrder,
} from '@fabxpert/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ProjectFormPanel } from './ProjectFormPanel';
import { ProjectDetailsList } from './ProjectDetailsList';
import { projectActionsColumn, ProjectRowActions } from './projectActionsColumn';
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
import { ProjectAssemblyCountCell } from './ProjectAssemblyCountCell';
import { ProjectProgressCell } from './ProjectProgressCell';
import { Pagination } from '@/components/Pagination';
import { countActiveFilters, FiltersToggle } from '@/components/FiltersToggle';
import { ProjectListFilters } from '@/components/ProjectListFilters';
import {
  TABLE_DETAILS_VIEW_IDS,
  TABLE_DETAILS_VIEWS,
  ViewToggle,
} from '@/components/ViewToggle';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useViewPreference } from '@/hooks/useViewPreference';
import { useOpenReportParam } from '@/hooks/useOpenReportParam';
import { apiErrorToastMessage } from '@/utils/apiToastMessage';
import { panouPathFromProjectEditReturn } from '@/utils/projectEditNavigation';
import { STATUS_FILTER_OPTIONS } from '@/utils/projectStatusFilter';
import { replaceById } from '@/utils/replaceById';
import { formatDurationMinutes } from '@/app/(app)/timesheets/timesheetFormat';
import { formatProjectEstimatedHours } from '@/utils/projectEstimatedHours';
import { formatProjectWeight } from '@/utils/projectWeight';
import { formatProjectWeldLength } from '@/utils/projectWeldLength';
import { ProjectTasksLink } from '@/components/ProjectTasksLink';
import {
  ProjectRoleColorsProvider,
  ProjectVisibleForCell,
} from '../panou/panouProjectVisibility';
import { ProjectBreakdownRow } from '../panou/ProjectBreakdownRow';
import { ProjectPinButton } from '../panou/ProjectPinButton';
import {
  clearPanouReturnPoint,
  readPanouReturnPoint,
  useScrollToReturnProject,
  type ProjectListReturnState,
} from '../panou/panouReturnPoint';
import { ProjectReportPanel } from '../reports/ProjectReportPanel';

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 300;
// IN_PRODUCTIE first, then the rest of the workflow by start date, then FINALIZAT
// newest-finished first — the order of the panou's completed table.
const DEFAULT_SORT_BY: ProjectListSortBy = 'statusPriority';
const DEFAULT_SORT_ORDER: SortOrder = 'asc';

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

type PanelState =
  | { open: false }
  | { open: true; mode: 'create'; project: null }
  | { open: true; mode: 'edit'; project: ProjectDto };

export default function ProjectsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Back from the pontaje opened from a row: that row, open, on its page, with
  // the search, filters and sort the list had.
  const [returnPoint] = useState(() => {
    const point = readPanouReturnPoint();
    return point?.source === 'projects' ? point : null;
  });
  const returnProjectId = returnPoint?.projectId ?? null;
  const returnedList = returnPoint?.list;
  const [page, setPage] = useState(returnPoint?.page ?? 1);
  const [searchInput, setSearchInput] = useState(returnedList?.search ?? '');
  const [debouncedSearch, setDebouncedSearch] = useState(returnedList?.search ?? '');
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<PanelState>({ open: false });
  const [reportProjectId, setReportProjectId] = useOpenReportParam();
  const [sortBy, setSortBy] = useState<ProjectListSortBy>(
    returnedList?.sortBy ?? DEFAULT_SORT_BY,
  );
  const [sortOrder, setSortOrder] = useState<SortOrder>(
    returnedList?.sortOrder ?? DEFAULT_SORT_ORDER,
  );
  const [statusFilters, setStatusFilters] = useState<ProjectStatus[]>(
    returnedList?.statuses ?? [],
  );
  const [visibilityFilters, setVisibilityFilters] = useState<string[]>(
    returnedList?.visibleFor ?? [],
  );
  const [readyForExecution, setReadyForExecution] = useState<boolean | null>(
    returnedList?.readyForExecution ?? null,
  );
  // Internal projects are not jobs: the list shows them only on request.
  const [internalOnly, setInternalOnly] = useState(returnedList?.internalOnly ?? false);
  const [onSiteOnly, setOnSiteOnly] = useState(returnedList?.onSiteOnly ?? false);
  const [view, setView] = useViewPreference('projects-list', TABLE_DETAILS_VIEW_IDS, 'table');
  const isMobile = useIsMobile();
  // Phones show the toggle next to "Proiect nou", so the filter bar is controlled here.
  // Open when Back brought a search or filter along, so what narrows the list shows.
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(
    Boolean(
      returnedList?.search ||
        returnedList?.statuses ||
        returnedList?.visibleFor ||
        returnedList?.readyForExecution !== undefined ||
        returnedList?.internalOnly ||
        returnedList?.onSiteOnly,
    ),
  );
  const deepLinkEditId = searchParams.get('edit');
  const returnTarget = searchParams.get('return');

  useEffect(() => {
    if (!deepLinkEditId) {
      return;
    }

    let cancelled = false;

    getProject(deepLinkEditId)
      .then((project) => {
        if (!cancelled) {
          setPanel({ open: true, mode: 'edit', project });
        }
      })
      .catch((caught) => {
        if (!cancelled) {
          setError(apiErrorToastMessage(caught));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [deepLinkEditId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (returnPoint) {
      clearPanouReturnPoint();
    }
  }, [returnPoint]);

  // Only when a filter really changes: the page may have been restored from
  // where Back returned to, and a mount (twice, in dev) must not undo that.
  const filterKey = JSON.stringify([
    debouncedSearch,
    statusFilters,
    visibilityFilters,
    readyForExecution,
    internalOnly,
    onSiteOnly,
  ]);
  const lastFilterKey = useRef(filterKey);
  useEffect(() => {
    if (lastFilterKey.current === filterKey) {
      return;
    }
    lastFilterKey.current = filterKey;
    setPage(1);
  }, [filterKey]);

  const clearDeepLinkParams = useCallback(() => {
    if (!deepLinkEditId && !returnTarget) {
      return;
    }

    const params = new URLSearchParams(searchParams.toString());
    params.delete('edit');
    params.delete('return');
    const query = params.toString();
    router.replace(query ? `/projects?${query}` : '/projects');
  }, [deepLinkEditId, returnTarget, router, searchParams]);

  const openEdit = useCallback(
    (project: ProjectDto) => {
      clearDeepLinkParams();
      setPanel({ open: true, mode: 'edit', project });
    },
    [clearDeepLinkParams],
  );

  const handlePinToggled = useCallback((updated: ProjectDto) => {
    setProjects((current) => replaceById(current, updated));
  }, []);

  const projectColumns = useMemo((): DataTableColumn<ProjectDto>[] => {
    return [
      {
        // As on the panou, only unfinished projects can be pinned there, and an
        // internal project never is.
        key: 'pin',
        header: '',
        width: '44px',
        render: (row) =>
          row.status === 'FINALIZAT' || row.isInternal ? null : (
            <ProjectPinButton project={row} onToggled={handlePinToggled} />
          ),
      },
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
        key: 'status',
        header: 'Status',
        width: '150px',
        render: (row) => <ProjectStatusBadge status={row.status} />,
      },
      {
        key: 'startDate',
        header: 'Început',
        sortKey: 'startDate',
        width: '90px',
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
        key: 'readyForExecution',
        header: 'Gata exec.',
        width: '90px',
        className: 'text-center',
        render: (row) =>
          row.readyForExecution ? (
            <span className="inline-flex justify-center text-success" aria-label="Gata de execuție">
              <i className="ti ti-check text-base" aria-hidden="true" />
            </span>
          ) : (
            nullableCell(null)
          ),
      },
      {
        key: 'isOnSite',
        header: 'Șantier',
        width: '80px',
        className: 'text-center',
        render: (row) =>
          row.isOnSite ? (
            <span className="inline-flex justify-center text-success" aria-label="Pe șantier">
              <i className="ti ti-check text-base" aria-hidden="true" />
            </span>
          ) : (
            nullableCell(null)
          ),
      },
      {
        key: 'assemblyCount',
        header: 'Ansamble',
        width: '110px',
        className: 'text-center',
        render: (row) => <ProjectAssemblyCountCell project={row} />,
      },
      {
        key: 'tasks',
        header: 'Task-uri',
        width: '100px',
        className: 'text-center',
        render: (row) => <ProjectTasksLink projectId={row.id} variant="cell" />,
      },
      {
        key: 'visibleForRoles',
        header: 'Vizibil pentru',
        width: '200px',
        className: 'text-text-secondary overflow-visible',
        render: (row) => (
          <ProjectVisibleForCell
            // An internal project is open to everyone, whatever its ticks and roles say.
            roles={row.isInternal ? [] : row.visibleForRoles}
            readyForExecution={row.readyForExecution || row.isOnSite || row.isInternal}
          />
        ),
      },
      projectActionsColumn(openEdit, setReportProjectId),
    ];
  }, [handlePinToggled, openEdit, setReportProjectId]);

  // What a card writes into Back from the pontaje: the list as it is shown now.
  const listState = useMemo((): ProjectListReturnState => ({
    search: debouncedSearch || undefined,
    statuses: statusFilters.length > 0 ? statusFilters : undefined,
    visibleFor: visibilityFilters.length > 0 ? visibilityFilters : undefined,
    readyForExecution: readyForExecution ?? undefined,
    internalOnly: internalOnly || undefined,
    onSiteOnly: onSiteOnly || undefined,
    sortBy,
    sortOrder,
  }), [
    debouncedSearch,
    statusFilters,
    visibilityFilters,
    readyForExecution,
    internalOnly,
    onSiteOnly,
    sortBy,
    sortOrder,
  ]);

  const loadSeqRef = useRef(0);
  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError(null);
    // A filter change fires a load and then resets the page, which fires
    // another; only the latest may fill the table.
    const seq = ++loadSeqRef.current;
    let keepLoadingForPageClamp = false;

    try {
      const response = await listProjects({
        page,
        pageSize: PAGE_SIZE,
        search: debouncedSearch || undefined,
        status: statusFilters.length > 0 ? statusFilters : undefined,
        visibleFor:
          visibilityFilters.length > 0
            ? (visibilityFilters as Array<'everyone' | string>)
            : undefined,
        readyForExecution: readyForExecution ?? undefined,
        internal: internalOnly ? 'only' : undefined,
        onSite: onSiteOnly ? true : undefined,
        sortBy,
        sortOrder,
      });
      if (seq !== loadSeqRef.current) {
        return;
      }
      // The page Back restored can be past the end by now (projects finished or
      // deleted since); the first page is shown instead of an empty one.
      if (response.data.length === 0 && response.meta.total > 0 && page > 1) {
        keepLoadingForPageClamp = true;
        setPage(1);
        return;
      }
      setProjects(response.data);
      setTotal(response.meta.total);
    } catch (caught) {
      if (seq === loadSeqRef.current) {
        setError(apiErrorToastMessage(caught));
      }
    } finally {
      if (seq === loadSeqRef.current && !keepLoadingForPageClamp) {
        setLoading(false);
      }
    }
  }, [
    page,
    debouncedSearch,
    statusFilters,
    visibilityFilters,
    readyForExecution,
    internalOnly,
    onSiteOnly,
    sortBy,
    sortOrder,
  ]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  useScrollToReturnProject(
    () =>
      returnProjectId
        ? document.querySelector(
            view === 'details'
              ? `li[data-project-id="${CSS.escape(returnProjectId)}"]`
              : `tr[data-row-key="${CSS.escape(returnProjectId)}"]`,
          )
        : null,
    !loading && projects.length > 0,
  );

  function handleSortChange(nextSortBy: string, nextSortOrder: SortOrder) {
    setSortBy(nextSortBy as ProjectListSortBy);
    setSortOrder(nextSortOrder);
    setPage(1);
  }

  function navigateAfterPanelClose() {
    const panouPath = panouPathFromProjectEditReturn(returnTarget);
    if (panouPath) {
      router.push(panouPath);
      return;
    }

    clearDeepLinkParams();
  }

  function openCreate() {
    clearDeepLinkParams();
    setPanel({ open: true, mode: 'create', project: null });
  }

  function closePanel() {
    setPanel({ open: false });
    navigateAfterPanelClose();
  }

  function handleSaved(updated?: ProjectDto) {
    // A project whose "intern" tick no longer matches the list leaves it, and so
    // does one taken off the site while the list shows only those on it.
    if (updated && updated.isInternal === internalOnly && (!onSiteOnly || updated.isOnSite)) {
      setProjects((current) => replaceById(current, updated));
      return;
    }

    void loadProjects();
  }

  const hasActiveSearch = debouncedSearch.length > 0;
  const hasActiveFilters =
    statusFilters.length > 0 ||
    visibilityFilters.length > 0 ||
    readyForExecution !== null ||
    internalOnly ||
    onSiteOnly;
  const showEmptyState = !loading && !error && total === 0 && !hasActiveSearch && !hasActiveFilters;
  const showNoSearchResults =
    !loading && !error && total === 0 && (hasActiveSearch || hasActiveFilters);
  const showDataTable = loading || total > 0;

  return (
    <ProjectRoleColorsProvider>
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-4">
        <h1 className="hidden text-[22px] font-medium text-text-primary sm:block">Proiecte</h1>
        {isMobile && !showEmptyState && (
          <FiltersToggle
            open={mobileFiltersOpen}
            activeCount={countActiveFilters(
              searchInput.trim(),
              statusFilters.length,
              visibilityFilters.length,
              readyForExecution !== null,
              internalOnly,
              onSiteOnly,
            )}
            onToggle={() => setMobileFiltersOpen((current) => !current)}
          />
        )}
        {!showEmptyState && (
          <div className="flex shrink-0 items-center gap-2">
            <ViewToggle options={TABLE_DETAILS_VIEWS} value={view} onChange={setView} />
            <button
              type="button"
              onClick={openCreate}
              className="shrink-0 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-contrast sm:px-4 sm:py-2 sm:text-sm transition-opacity hover:opacity-90"
            >
              Proiect nou
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="mt-4 flex items-center justify-between gap-4 rounded-md border border-border-subtle bg-[var(--color-toast-error-bg)] px-4 py-3">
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

      {!showEmptyState && (
        <ProjectListFilters
          idPrefix="projects"
          className="mt-4"
          mobileOpen={mobileFiltersOpen}
          statusOptions={STATUS_FILTER_OPTIONS}
          statusValues={statusFilters}
          onStatusChange={setStatusFilters}
          visibilityValues={visibilityFilters}
          onVisibilityChange={setVisibilityFilters}
          readyForExecution={readyForExecution}
          onReadyForExecutionChange={setReadyForExecution}
          internalOnly={{ value: internalOnly, onChange: setInternalOnly }}
          onSiteOnly={{ value: onSiteOnly, onChange: setOnSiteOnly }}
          search={{
            value: searchInput,
            onChange: setSearchInput,
          }}
        />
      )}

      {showNoSearchResults && (
        <div className="mt-8 flex flex-col items-center justify-center gap-4 text-center">
          <p className="text-sm text-text-muted">
            {hasActiveFilters && !hasActiveSearch
              ? 'Niciun proiect pentru filtrele selectate.'
              : 'Nu există proiecte care să corespundă căutării.'}
          </p>
        </div>
      )}

      {showEmptyState && (
        <div className="flex flex-1 flex-col items-center justify-center gap-4">
          <p className="text-sm text-text-muted">Niciun proiect încă.</p>
          <button
            type="button"
            onClick={openCreate}
            className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-contrast sm:px-4 sm:py-2 sm:text-sm transition-opacity hover:opacity-90"
          >
            Proiect nou
          </button>
        </div>
      )}

      {showDataTable && (
        <div className="mt-3 sm:mt-6">
          {view === 'details' ? (
            <ProjectDetailsList
              projects={projects}
              loading={loading}
              defaultExpandedIds={returnProjectId ? [returnProjectId] : undefined}
              renderActions={(project) => (
                <>
                  {project.status !== 'FINALIZAT' && !project.isInternal && (
                    <ProjectPinButton project={project} onToggled={handlePinToggled} />
                  )}
                  <ProjectRowActions
                    project={project}
                    onEdit={openEdit}
                    onOpenReport={setReportProjectId}
                  />
                </>
              )}
              renderExpanded={(project) => (
                <ProjectBreakdownRow
                  projectId={project.id}
                  updatedAt={project.updatedAt}
                  source="projects"
                  page={page}
                  list={listState}
                  onEdit={() => openEdit(project)}
                  onOpenReport={() => setReportProjectId(project.id)}
                  activitiesOnly
                />
              )}
            />
          ) : (
            <DataTable
              storageKey="projects-list"
              columns={projectColumns}
              data={projects}
              rowKey={(row) => row.id}
              rowAccentColor={(row) => row.color ?? 'var(--color-border-subtle)'}
              loading={loading}
              sortBy={sortBy}
              sortOrder={sortOrder}
              onSortChange={handleSortChange}
              defaultExpandedKeys={returnProjectId ? [returnProjectId] : undefined}
              expandedRowFitsViewport
              renderExpandedRow={(row) => (
                <ProjectBreakdownRow
                  projectId={row.id}
                  updatedAt={row.updatedAt}
                  source="projects"
                  page={page}
                  list={listState}
                  onEdit={() => openEdit(row)}
                  onOpenReport={() => setReportProjectId(row.id)}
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

      {panel.open && (
        <ProjectFormPanel
          open
          mode={panel.mode}
          project={panel.project}
          onClose={closePanel}
          onSaved={handleSaved}
        />
      )}

      <ProjectReportPanel
        projectId={reportProjectId}
        onClose={() => setReportProjectId(null)}
      />
    </div>
    </ProjectRoleColorsProvider>
  );
}
