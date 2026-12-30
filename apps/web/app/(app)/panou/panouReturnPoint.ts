import {
  PROJECT_LIST_SORT_BY_VALUES,
  PROJECT_STATUS_VALUES,
  SORT_ORDER_VALUES,
  type Period,
  type ProjectListSortBy,
  type ProjectStatus,
  type SortOrder,
} from '@fabxpert/shared';
import { useEffect, useRef } from 'react';

/** Where a project was opened from: a part of the panou, or the Proiecte list. */
export type PanouReturnSource = 'pinned' | 'in_progress' | 'completed' | 'hours' | 'projects';

/**
 * The project someone left the panou from, written into the address as a `#`
 * fragment right before the pontaje open. Back then lands on an address that
 * says which card or row to reopen and scroll to — the panou keeps none of
 * that once it is unmounted.
 */
export type PanouReturnPoint = {
  projectId: string;
  source: PanouReturnSource;
  /** Page of the table the row was on. */
  page?: number;
  /** The toolbar period of the hours view. */
  period?: Period;
  /** The Proiecte list's search, filters and sort, so Back finds the row again. */
  list?: ProjectListReturnState;
};

/** How the Proiecte list was narrowed and sorted when a row was left. */
export type ProjectListReturnState = {
  search?: string;
  statuses?: ProjectStatus[];
  /** Role ids, or `everyone`. */
  visibleFor?: string[];
  readyForExecution?: boolean;
  internalOnly?: boolean;
  onSiteOnly?: boolean;
  sortBy?: ProjectListSortBy;
  sortOrder?: SortOrder;
};

const SOURCES: readonly PanouReturnSource[] = [
  'pinned',
  'in_progress',
  'completed',
  'hours',
  'projects',
];
const NAMED_PERIOD_KINDS = ['today', 'yesterday', 'week', 'month'] as const;
const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Swaps the fragment of the current history entry; the page behind is not re-rendered. */
function replaceHash(hash: string) {
  const { pathname, search } = window.location;
  window.history.replaceState(null, '', `${pathname}${search}${hash}`);
}

export function writePanouReturnPoint(point: PanouReturnPoint) {
  const params = new URLSearchParams({ project: point.projectId, from: point.source });
  if (point.page && point.page > 1) {
    params.set('page', String(point.page));
  }
  if (point.period?.kind === 'custom') {
    params.set('start', point.period.from);
    params.set('end', point.period.to);
  } else if (point.period) {
    params.set('period', point.period.kind);
  }
  if (point.list) {
    writeListState(params, point.list);
  }
  replaceHash(`#${params.toString()}`);
}

function writeListState(params: URLSearchParams, list: ProjectListReturnState) {
  if (list.search) {
    params.set('q', list.search);
  }
  if (list.statuses?.length) {
    params.set('status', list.statuses.join(','));
  }
  if (list.visibleFor?.length) {
    params.set('visible', list.visibleFor.join(','));
  }
  if (list.readyForExecution !== undefined) {
    params.set('ready', list.readyForExecution ? '1' : '0');
  }
  if (list.internalOnly) {
    params.set('internal', '1');
  }
  if (list.onSiteOnly) {
    params.set('site', '1');
  }
  if (list.sortBy) {
    params.set('sort', list.sortBy);
  }
  if (list.sortOrder) {
    params.set('order', list.sortOrder);
  }
}

/** Only values the list knows survive: the address can be edited by hand. */
function readListState(params: URLSearchParams): ProjectListReturnState | undefined {
  const list: ProjectListReturnState = {};
  const search = params.get('q')?.trim();
  if (search) {
    list.search = search;
  }
  const statuses = (params.get('status') ?? '')
    .split(',')
    .filter((value): value is ProjectStatus =>
      (PROJECT_STATUS_VALUES as readonly string[]).includes(value),
    );
  if (statuses.length > 0) {
    list.statuses = statuses;
  }
  const visibleFor = (params.get('visible') ?? '').split(',').filter(Boolean);
  if (visibleFor.length > 0) {
    list.visibleFor = visibleFor;
  }
  const ready = params.get('ready');
  if (ready === '1' || ready === '0') {
    list.readyForExecution = ready === '1';
  }
  if (params.get('internal') === '1') {
    list.internalOnly = true;
  }
  if (params.get('site') === '1') {
    list.onSiteOnly = true;
  }
  const sortBy = PROJECT_LIST_SORT_BY_VALUES.find((value) => value === params.get('sort'));
  const sortOrder = SORT_ORDER_VALUES.find((value) => value === params.get('order'));
  if (sortBy && sortOrder) {
    list.sortBy = sortBy;
    list.sortOrder = sortOrder;
  }
  return Object.keys(list).length > 0 ? list : undefined;
}

/** Reads what `writePanouReturnPoint` wrote; null when the address carries none. */
export function readPanouReturnPoint(): PanouReturnPoint | null {
  if (typeof window === 'undefined') {
    return null;
  }

  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const projectId = params.get('project');
  const source = SOURCES.find((value) => value === params.get('from'));
  if (!projectId || !source) {
    return null;
  }

  const page = Number.parseInt(params.get('page') ?? '', 10);
  const start = params.get('start');
  const end = params.get('end');
  const namedKind = NAMED_PERIOD_KINDS.find((kind) => kind === params.get('period'));
  const period: Period | undefined =
    start && end && DAY_KEY_PATTERN.test(start) && DAY_KEY_PATTERN.test(end)
      ? { kind: 'custom', from: start, to: end }
      : namedKind
        ? { kind: namedKind }
        : undefined;

  return {
    projectId,
    source,
    page: page > 1 ? page : undefined,
    period,
    list: readListState(params),
  };
}

/** Used once: left in the address, a later Back would reopen a project long since closed. */
export function clearPanouReturnPoint() {
  if (window.location.hash) {
    replaceHash('');
  }
}

/** Scrolls to the reopened project the first time `find` has something to show. */
export function useScrollToReturnProject(find: () => Element | null, ready: boolean) {
  const done = useRef(false);
  const findRef = useRef(find);
  findRef.current = find;

  useEffect(() => {
    if (!ready || done.current) {
      return;
    }

    const target = findRef.current();
    if (target) {
      done.current = true;
      target.scrollIntoView({ block: 'center' });
    }
  }, [ready]);
}

/** DOM id of a project's card, so the panou can scroll back to it. */
export function panouProjectElementId(projectId: string): string {
  return `panou-project-${projectId}`;
}
