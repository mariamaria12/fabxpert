'use client';

import {
  ApiError,
  deleteMcpCall,
  getMcpSetup,
  listMcpCallSessions,
  listMcpCalls,
  listMcpConnections,
  revokeMcpConnection,
  type McpCallSessionDto,
  type McpCallLogDto,
  type McpCallOutcome,
  type McpConnectionDto,
  type McpSetupDto,
} from '@fabxpert/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DataTable, type DataTableColumn } from '@/components/DataTable';
import { InfoDialogButton, InfoSection } from '@/components/InfoDialogButton';
import { Pagination } from '@/components/Pagination';
import { useToast } from '@/context/ToastContext';
import { apiErrorToastMessage } from '@/utils/apiToastMessage';

const CALL_SESSIONS_PAGE_SIZE = 30;
/** How many of a session's calls one opening (or one "show more") brings. */
const SESSION_CALLS_PAGE_SIZE = 100;

const OUTCOME_LABELS: Record<McpCallOutcome, string> = {
  OK: 'Reușit',
  INVALID_INPUT: 'Parametri greșiți',
  RATE_LIMITED: 'Limită depășită',
  ERROR: 'Eroare',
};

/** The calls of an opened session, as far as they have been loaded. */
type OpenCallSession = {
  calls: McpCallLogDto[];
  total: number;
  loading: boolean;
  error: string | null;
};

/**
 * A line of the call log: a call, or a note closing an opened session (still
 * loading, failed to load, or more calls to bring).
 */
type CallLogRow =
  | { kind: 'call'; key: string; session: McpCallSessionDto; call: McpCallLogDto; latest: boolean }
  | { kind: 'note'; key: string; session: McpCallSessionDto; open: OpenCallSession };

interface McpTabProps {
  active: boolean;
}

function formatDateTime(value: string | null): string {
  return value ? new Date(value).toLocaleString('ro-RO') : '—';
}

/** A session keeps this key while calls are added to it, so it stays open on a reload. */
function callSessionKey(session: McpCallSessionDto): string {
  return `${session.userId}|${session.startedAt}`;
}

/** A table's heading: its name, a count, and an info button explaining the table. */
function sectionTitle(title: string, detail: string, info: string[]) {
  return (
    <span className="flex items-center gap-2">
      <h2 className="text-sm font-medium text-text-primary">{title}</h2>
      <span className="truncate text-xs text-text-muted">{detail}</span>
      <InfoDialogButton title={title}>
        <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-text-secondary">
          {info.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </InfoDialogButton>
    </span>
  );
}

const CONNECTIONS_INFO = [
  'Conturile care pot citi din FabXpert prin Claude.',
  'O conexiune apare aici după ce un administrator a apăsat „Permite” la conectare.',
  'Cu „Revocă” oprești accesul acelui cont pe loc. Ca să revină, se conectează din nou din Claude.',
  'Conexiunea se oprește singură dacă utilizatorul este dezactivat, șters sau nu mai este administrator.',
  'O conexiune nefolosită 30 de zile expiră.',
];

const CALLS_INFO = [
  'Ce a cerut Claude și cine: fiecare cerere apare aici, inclusiv cele refuzate.',
  'Fiecare rând este o sesiune: apelurile făcute la rând de aceeași persoană. Vezi ultimul apel al sesiunii; apasă săgeata din stânga lui ca să apară dedesubt și celelalte.',
  'O sesiune nouă începe când face un apel alt utilizator sau după o pauză mai lungă de 30 de minute.',
  '„Parametri” arată ce a trimis Claude, iar „Rânduri” câte rânduri a primit înapoi.',
  'Poți șterge un apel: afișează coloana „Acțiuni” din butonul de coloane din dreapta. Apelul șters dispare din listă, dar rămâne păstrat în baza de date.',
];

/** Copies through a temporary selected field; false when the browser refuses. */
function copyWithSelection(value: string): boolean {
  const field = document.createElement('textarea');
  field.value = value;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.appendChild(field);
  field.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
  }
}

/** A value to paste into Claude, with a button that copies it. */
function CopyableValue({ label, value }: { label: string; value: string }) {
  const { showToast } = useToast();

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      showToast('Copiat', 'success');
    } catch {
      // Some browsers refuse the clipboard API; the older way still works there.
      if (copyWithSelection(value)) {
        showToast('Copiat', 'success');
      } else {
        showToast('Nu s-a putut copia. Selectează textul și copiază-l manual.', 'error');
      }
    }
  }

  return (
    <span className="flex items-center gap-2">
      <code className="select-all break-all font-mono text-xs text-text-primary">{value}</code>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={`Copiază ${label}`}
        title={`Copiază ${label}`}
        className="shrink-0 rounded p-1 text-text-muted transition-colors hover:bg-surface hover:text-text-primary"
      >
        <i className="ti ti-copy text-sm" aria-hidden="true" />
      </button>
    </span>
  );
}

/** Who is connected to Claude, with a way to cut them off, and what was asked. */
export function McpTab({ active }: McpTabProps) {
  const { showToast } = useToast();
  const [setup, setSetup] = useState<McpSetupDto | null>(null);
  const [switchedOff, setSwitchedOff] = useState(false);
  const [connections, setConnections] = useState<McpConnectionDto[]>([]);
  const [callSessions, setCallSessions] = useState<McpCallSessionDto[]>([]);
  const [callSessionsTotal, setCallSessionsTotal] = useState(0);
  const [callSessionsPage, setCallSessionsPage] = useState(1);
  const [openSessions, setOpenSessions] = useState<Record<string, OpenCallSession>>({});
  const [confirmingCallId, setConfirmingCallId] = useState<string | null>(null);
  const [deletingCallId, setDeletingCallId] = useState<string | null>(null);
  // The open sessions as the last render saw them, for code that runs after an await.
  const openSessionsRef = useRef(openSessions);
  // Per session, the number of its newest request: an older, slower answer is dropped.
  const sessionRequests = useRef(new Map<string, number>());

  useEffect(() => {
    openSessionsRef.current = openSessions;
  }, [openSessions]);

  /** Loads a page of a session's calls; page 1 replaces what is shown, later pages add to it. */
  const loadSessionCalls = useCallback(async (session: McpCallSessionDto, page = 1) => {
    const key = callSessionKey(session);
    const request = (sessionRequests.current.get(key) ?? 0) + 1;
    sessionRequests.current.set(key, request);
    setOpenSessions((current) => ({
      ...current,
      [key]: {
        calls: current[key]?.calls ?? [],
        total: current[key]?.total ?? session.callCount,
        loading: true,
        error: null,
      },
    }));

    let update: Partial<OpenCallSession> & { added?: McpCallLogDto[] };
    try {
      const response = await listMcpCalls({
        page,
        pageSize: SESSION_CALLS_PAGE_SIZE,
        userId: session.userId,
        from: session.startedAt,
        to: session.endedAt,
      });
      update =
        page === 1
          ? { calls: response.data, total: response.meta.total }
          : { added: response.data, total: response.meta.total };
    } catch (caught) {
      update = { error: apiErrorToastMessage(caught) };
    }
    if (sessionRequests.current.get(key) !== request) {
      return;
    }
    setOpenSessions((current) => {
      const open = current[key];
      if (!open) {
        return current;
      }
      const { added, ...rest } = update;
      return {
        ...current,
        [key]: {
          ...open,
          ...rest,
          calls: added ? [...open.calls, ...added] : (rest.calls ?? open.calls),
          loading: false,
        },
      };
    });
  }, []);

  const toggleSession = useCallback(
    (session: McpCallSessionDto) => {
      const key = callSessionKey(session);
      if (openSessionsRef.current[key]) {
        // Whatever is still on its way for this session no longer has a place.
        sessionRequests.current.set(key, (sessionRequests.current.get(key) ?? 0) + 1);
        setOpenSessions((current) =>
          Object.fromEntries(Object.entries(current).filter(([openKey]) => openKey !== key)),
        );
      } else {
        void loadSessionCalls(session);
      }
    },
    [loadSessionCalls],
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const loadSeqRef = useRef(0);

  const load = useCallback(async () => {
    // Paging quickly keeps several loads in flight; only the newest is shown.
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);

    try {
      const nextSetup = await getMcpSetup();
      if (seq !== loadSeqRef.current) {
        return;
      }
      setSetup(nextSetup);
      setSwitchedOff(false);
    } catch (caught) {
      if (seq !== loadSeqRef.current) {
        return;
      }
      // The API answers 404 while the feature is not configured on the server.
      if (caught instanceof ApiError && caught.status === 404) {
        setSwitchedOff(true);
      } else {
        setError(apiErrorToastMessage(caught));
      }
      setLoading(false);
      return;
    }

    try {
      const [nextConnections, nextSessions] = await Promise.all([
        listMcpConnections(),
        listMcpCallSessions({ page: callSessionsPage, pageSize: CALL_SESSIONS_PAGE_SIZE }),
      ]);
      if (seq !== loadSeqRef.current) {
        return;
      }
      setConnections(nextConnections);
      setCallSessions(nextSessions.data);
      setCallSessionsTotal(nextSessions.meta.total);
      // Deleting the last call of a later page leaves that page empty: step back one.
      if (nextSessions.data.length === 0 && callSessionsPage > 1) {
        setCallSessionsPage(callSessionsPage - 1);
      }
      // Sessions that are open stay open and are read again; the rest are forgotten.
      const stillOpen = nextSessions.data.filter(
        (session) => callSessionKey(session) in openSessionsRef.current,
      );
      const stillOpenKeys = new Set(stillOpen.map(callSessionKey));
      setOpenSessions((current) =>
        Object.fromEntries(Object.entries(current).filter(([key]) => stillOpenKeys.has(key))),
      );
      stillOpen.forEach((session) => void loadSessionCalls(session));
    } catch (caught) {
      if (seq === loadSeqRef.current) {
        setError(apiErrorToastMessage(caught));
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [callSessionsPage, loadSessionCalls]);

  useEffect(() => {
    if (active) {
      void load();
    }
  }, [active, load]);

  const revoke = useCallback(
    async (connection: McpConnectionDto) => {
      setRevokingId(connection.id);
      try {
        await revokeMcpConnection(connection.id);
        showToast('Acces revocat', 'success');
        setConfirmingId(null);
        await load();
      } catch (caught) {
        showToast(apiErrorToastMessage(caught), 'error');
      } finally {
        setRevokingId(null);
      }
    },
    [load, showToast],
  );

  const deleteCall = useCallback(
    async (call: McpCallLogDto) => {
      setDeletingCallId(call.id);
      try {
        await deleteMcpCall(call.id);
        showToast('Apel șters din jurnal', 'success');
        setConfirmingCallId(null);
        await load();
      } catch (caught) {
        showToast(apiErrorToastMessage(caught), 'error');
      } finally {
        setDeletingCallId(null);
      }
    },
    [load, showToast],
  );

  const connectionColumns = useMemo((): DataTableColumn<McpConnectionDto>[] => {
    return [
      {
        key: 'personName',
        header: 'Utilizator',
        width: '240px',
        className: 'font-medium text-text-primary',
      },
      {
        key: 'createdAt',
        header: 'Conectat din',
        width: '200px',
        className: 'text-text-secondary',
        render: (connection) => formatDateTime(connection.createdAt),
      },
      {
        key: 'lastUsedAt',
        header: 'Ultima folosire',
        width: '200px',
        className: 'text-text-secondary',
        render: (connection) => formatDateTime(connection.lastUsedAt),
      },
      {
        key: 'actions',
        header: '',
        width: '220px',
        className: 'overflow-visible',
        hideable: false,
        render: (connection) =>
          confirmingId === connection.id ? (
            <div className="flex items-center justify-end gap-2 text-xs">
              <span className="truncate text-text-secondary">
                Revoci accesul lui {connection.personName}?
              </span>
              <button
                type="button"
                disabled={revokingId === connection.id}
                onClick={() => void revoke(connection)}
                className="rounded-md border border-border px-2 py-1 text-danger transition-colors hover:bg-surface disabled:cursor-not-allowed disabled:opacity-60"
              >
                Da
              </button>
              <button
                type="button"
                disabled={revokingId === connection.id}
                onClick={() => setConfirmingId(null)}
                className="rounded-md border border-border px-2 py-1 text-text-secondary transition-colors hover:bg-surface disabled:cursor-not-allowed disabled:opacity-60"
              >
                Nu
              </button>
            </div>
          ) : (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setConfirmingId(connection.id)}
                className="rounded-md border border-border px-3 py-1 text-xs text-text-secondary transition-colors hover:bg-surface hover:text-danger"
              >
                Revocă
              </button>
            </div>
          ),
      },
    ];
  }, [confirmingId, revokingId, revoke]);

  // One table for everything: a session's latest call, then, when the session
  // is open, its earlier calls as ordinary rows under the same columns.
  const callRows = useMemo((): CallLogRow[] => {
    return callSessions.flatMap((session) => {
      const key = callSessionKey(session);
      const open = openSessions[key];
      const rows: CallLogRow[] = [
        { kind: 'call', key: session.lastCall.id, session, call: session.lastCall, latest: true },
      ];
      if (!open) {
        return rows;
      }
      for (const call of open.calls) {
        if (call.id !== session.lastCall.id) {
          rows.push({ kind: 'call', key: call.id, session, call, latest: false });
        }
      }
      if (open.error || open.loading || open.calls.length < open.total) {
        rows.push({ kind: 'note', key: `${key}|note`, session, open });
      }
      return rows;
    });
  }, [callSessions, openSessions]);

  const callColumns = useMemo((): DataTableColumn<CallLogRow>[] => {
    /** A cell of a call; the closing note of an opened session leaves it empty. */
    const ofCall = (render: (call: McpCallLogDto, row: CallLogRow) => React.ReactNode) => {
      return (row: CallLogRow) => (row.kind === 'call' ? render(row.call, row) : null);
    };
    const noteButton =
      'rounded-md border border-border px-2 py-1 text-xs text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary';

    return [
      {
        key: 'createdAt',
        header: 'Când',
        width: '240px',
        // Holds the arrow that opens a session, so it cannot be hidden.
        hideable: false,
        render: (row) => {
          if (row.kind === 'note') {
            const { open, session } = row;
            const left = open.total - open.calls.length;
            return (
              <span className="block pl-8 text-xs text-text-muted">
                {open.error ? (
                  <button
                    type="button"
                    title={open.error}
                    onClick={() => void loadSessionCalls(session)}
                    className={noteButton}
                  >
                    Nu s-au încărcat · Reîncearcă
                  </button>
                ) : open.loading ? (
                  'Se încarcă…'
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      void loadSessionCalls(
                        session,
                        Math.floor(open.calls.length / SESSION_CALLS_PAGE_SIZE) + 1,
                      )
                    }
                    className={noteButton}
                  >
                    Încă {Math.min(left, SESSION_CALLS_PAGE_SIZE)} din {left}
                  </button>
                )}
              </span>
            );
          }

          const { session, call, latest } = row;
          const open = openSessions[callSessionKey(session)];
          const isOpen = open !== undefined;
          // Once a session has been read, its own count wins: the list's count
          // may be older, and a session left with one call gets no arrow.
          const loaded = open && !open.loading && !open.error;
          const others = (loaded ? open.total : session.callCount) - 1;
          return (
            <span className="flex items-center gap-2">
              {latest && others > 0 ? (
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-label={
                    isOpen
                      ? 'Ascunde celelalte apeluri din sesiune'
                      : `Arată celelalte apeluri din sesiune (${others})`
                  }
                  title={
                    isOpen
                      ? 'Ascunde celelalte apeluri din sesiune'
                      : `Arată celelalte apeluri din sesiune (${others})`
                  }
                  onClick={() => toggleSession(session)}
                  className="flex size-6 shrink-0 items-center justify-center rounded text-text-muted transition-colors hover:bg-surface-raised hover:text-text-primary"
                >
                  <i
                    className={`ti ${isOpen ? 'ti-chevron-up' : 'ti-chevron-down'} text-base`}
                    aria-hidden="true"
                  />
                </button>
              ) : (
                <span className="size-6 shrink-0" aria-hidden="true" />
              )}
              <span
                className={`whitespace-nowrap ${latest ? 'text-text-secondary' : 'text-text-muted'}`}
              >
                {formatDateTime(call.createdAt)}
              </span>
            </span>
          );
        },
      },
      {
        key: 'personName',
        header: 'Utilizator',
        width: '200px',
        render: ofCall((call, row) => (
          <span className={row.kind === 'call' && row.latest ? '' : 'text-text-muted'}>
            {call.personName}
          </span>
        )),
      },
      {
        key: 'tool',
        header: 'Tool',
        width: '160px',
        className: 'font-mono text-xs',
        render: ofCall((call) => call.tool),
      },
      {
        key: 'arguments',
        header: 'Parametri',
        width: '280px',
        render: ofCall((call) => (
          <span className="block truncate font-mono text-xs text-text-muted" title={call.arguments}>
            {call.arguments}
          </span>
        )),
      },
      {
        key: 'outcome',
        header: 'Rezultat',
        width: '150px',
        render: ofCall((call) => (
          <span className={call.outcome === 'OK' ? 'text-text-secondary' : 'text-danger'}>
            {OUTCOME_LABELS[call.outcome]}
          </span>
        )),
      },
      {
        key: 'rowCount',
        header: 'Rânduri',
        width: '100px',
        className: 'text-text-secondary',
        render: ofCall((call) => call.rowCount ?? '—'),
      },
      {
        key: 'durationMs',
        header: 'Durată',
        width: '100px',
        className: 'text-text-secondary',
        render: ofCall((call) => `${call.durationMs} ms`),
      },
      {
        // Hidden until someone turns it on from the column menu, so a row is
        // not deleted by a stray click.
        key: 'actions',
        header: 'Acțiuni',
        width: '150px',
        className: 'overflow-visible',
        defaultVisible: false,
        render: ofCall((call) =>
          confirmingCallId === call.id ? (
            <div className="flex items-center justify-end gap-2 text-xs">
              <span className="text-text-secondary">Ștergi?</span>
              <button
                type="button"
                disabled={deletingCallId === call.id}
                onClick={() => void deleteCall(call)}
                className="rounded-md border border-border px-2 py-1 text-danger transition-colors hover:bg-surface disabled:cursor-not-allowed disabled:opacity-60"
              >
                Da
              </button>
              <button
                type="button"
                disabled={deletingCallId === call.id}
                onClick={() => setConfirmingCallId(null)}
                className="rounded-md border border-border px-2 py-1 text-text-secondary transition-colors hover:bg-surface disabled:cursor-not-allowed disabled:opacity-60"
              >
                Nu
              </button>
            </div>
          ) : (
            <div className="flex justify-end">
              <button
                type="button"
                aria-label="Șterge din jurnal"
                title="Șterge din jurnal"
                onClick={() => setConfirmingCallId(call.id)}
                className="rounded p-1 text-text-muted transition-colors hover:bg-surface-raised hover:text-danger"
              >
                <i className="ti ti-trash text-sm" aria-hidden="true" />
              </button>
            </div>
          ),
        ),
      },
    ];
  }, [confirmingCallId, deleteCall, deletingCallId, loadSessionCalls, openSessions, toggleSession]);

  if (!active) {
    return null;
  }

  if (switchedOff) {
    return (
      <p className="text-sm text-text-muted">
        Conexiunea cu Claude nu este activată pe acest server.
      </p>
    );
  }

  return (
    <div>
      {error && (
        <div className="mb-4 flex items-center justify-between gap-4 rounded-md border border-border-subtle bg-[var(--color-toast-error-bg)] px-4 py-3">
          <p className="text-sm text-danger">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="shrink-0 rounded-md border border-border px-3 py-1.5 text-sm text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary"
          >
            Reîncearcă
          </button>
        </div>
      )}

      {setup && (
        <div className="max-w-2xl rounded-md border border-border-subtle bg-surface-raised px-4 py-3 text-sm text-text-secondary">
          <div className="flex items-center justify-between gap-3">
            <p>Pentru conectare, adaugă în Claude un conector personalizat cu:</p>
            <InfoDialogButton title="Cum adaugi conectorul în Claude">
              <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-text-secondary">
                <li>
                  În Claude, deschide lista de conectori (Settings → Connectors) și alege „Add
                  custom connector”.
                </li>
                <li>
                  La „Server URL” scrie{' '}
                  <code className="select-all break-all font-mono text-xs text-text-primary">
                    {setup.connectorUrl}
                  </code>
                  . La „Name” poți pune orice, de exemplu FabXpert.
                </li>
                <li>La „Sign-in method” alege „OAuth”.</li>
                <li>
                  La „OAuth client” nu lăsa „Claude’s OAuth client (CIMD)”: alege varianta cu client
                  propriu și scrie Client ID-ul{' '}
                  <code className="select-all break-all font-mono text-xs text-text-primary">
                    {setup.clientId}
                  </code>
                  . Câmpul pentru secret rămâne gol.
                </li>
                <li>
                  Apasă „Add”, apoi conectează-te: se deschide FabXpert, intri cu contul tău de
                  administrator și apeși „Permite”.
                </li>
              </ol>
              <InfoSection
                title="De știut"
                items={[
                  'Doar administratorii se pot conecta.',
                  'Claude poate doar citi; nu modifică și nu șterge nimic.',
                ]}
              />
            </InfoDialogButton>
          </div>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
            <dt className="self-center text-text-muted">URL:</dt>
            <dd>
              <CopyableValue label="URL-ul" value={setup.connectorUrl} />
            </dd>
            <dt className="self-center text-text-muted">Client ID:</dt>
            <dd>
              <CopyableValue label="Client ID-ul" value={setup.clientId} />
            </dd>
          </dl>
        </div>
      )}

      <section className="mt-8">
        <DataTable
          title={sectionTitle(
            'Conexiuni',
            loading ? 'se încarcă…' : String(connections.length),
            CONNECTIONS_INFO,
          )}
          storageKey="admin-mcp-connections"
          columns={connectionColumns}
          data={connections}
          rowKey={(connection) => connection.id}
          loading={loading && connections.length === 0}
          loadingRowCount={2}
          emptyMessage="Nicio conexiune activă."
        />
      </section>

      <section className="mt-8">
        <DataTable
          title={sectionTitle(
            'Jurnal apeluri',
            loading
              ? 'se încarcă…'
              : callSessionsTotal === 1
                ? '1 sesiune'
                : `${callSessionsTotal} sesiuni`,
            CALLS_INFO,
          )}
          storageKey="admin-mcp-call-log"
          columns={callColumns}
          data={callRows}
          rowKey={(row) => row.key}
          loading={loading && callSessions.length === 0}
          loadingRowCount={3}
          emptyMessage="Niciun apel încă."
        />
        {callSessionsTotal > CALL_SESSIONS_PAGE_SIZE && (
          <div className="border-x border-b border-border-subtle px-2">
            <Pagination
              page={callSessionsPage}
              pageSize={CALL_SESSIONS_PAGE_SIZE}
              total={callSessionsTotal}
              onPageChange={setCallSessionsPage}
            />
          </div>
        )}
      </section>
    </div>
  );
}
