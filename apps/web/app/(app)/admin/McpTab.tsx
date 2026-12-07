'use client';

import {
  ApiError,
  getMcpSetup,
  listMcpCalls,
  listMcpConnections,
  revokeMcpConnection,
  type McpCallLogDto,
  type McpCallOutcome,
  type McpConnectionDto,
  type McpSetupDto,
} from '@fabxpert/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { DataTable, type DataTableColumn } from '@/components/DataTable';
import { InfoDialogButton, InfoSection } from '@/components/InfoDialogButton';
import { Pagination } from '@/components/Pagination';
import { useToast } from '@/context/ToastContext';
import { apiErrorToastMessage } from '@/utils/apiToastMessage';

const CALLS_PAGE_SIZE = 50;

const OUTCOME_LABELS: Record<McpCallOutcome, string> = {
  OK: 'Reușit',
  INVALID_INPUT: 'Parametri greșiți',
  RATE_LIMITED: 'Limită depășită',
  ERROR: 'Eroare',
};

interface McpTabProps {
  active: boolean;
}

function formatDateTime(value: string | null): string {
  return value ? new Date(value).toLocaleString('ro-RO') : '—';
}

function sectionTitle(title: string, detail: string) {
  return (
    <span className="flex items-baseline gap-2">
      <h2 className="text-sm font-medium text-text-primary">{title}</h2>
      <span className="truncate text-xs text-text-muted">{detail}</span>
    </span>
  );
}

/** Who is connected to Claude, with a way to cut them off, and what was asked. */
export function McpTab({ active }: McpTabProps) {
  const { showToast } = useToast();
  const [setup, setSetup] = useState<McpSetupDto | null>(null);
  const [switchedOff, setSwitchedOff] = useState(false);
  const [connections, setConnections] = useState<McpConnectionDto[]>([]);
  const [calls, setCalls] = useState<McpCallLogDto[]>([]);
  const [callsTotal, setCallsTotal] = useState(0);
  const [callsPage, setCallsPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      setSetup(await getMcpSetup());
      setSwitchedOff(false);
    } catch (caught) {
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
      const [nextConnections, nextCalls] = await Promise.all([
        listMcpConnections(),
        listMcpCalls({ page: callsPage, pageSize: CALLS_PAGE_SIZE }),
      ]);
      setConnections(nextConnections);
      setCalls(nextCalls.data);
      setCallsTotal(nextCalls.meta.total);
    } catch (caught) {
      setError(apiErrorToastMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [callsPage]);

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

  const callColumns = useMemo((): DataTableColumn<McpCallLogDto>[] => {
    return [
      {
        key: 'createdAt',
        header: 'Când',
        width: '180px',
        className: 'text-text-secondary',
        render: (call) => formatDateTime(call.createdAt),
      },
      { key: 'personName', header: 'Utilizator', width: '200px' },
      { key: 'tool', header: 'Tool', width: '160px', className: 'font-mono text-xs' },
      {
        key: 'arguments',
        header: 'Parametri',
        width: '280px',
        render: (call) => (
          <span className="block truncate font-mono text-xs text-text-muted" title={call.arguments}>
            {call.arguments}
          </span>
        ),
      },
      {
        key: 'outcome',
        header: 'Rezultat',
        width: '150px',
        render: (call) => (
          <span className={call.outcome === 'OK' ? 'text-text-secondary' : 'text-danger'}>
            {OUTCOME_LABELS[call.outcome]}
          </span>
        ),
      },
      {
        key: 'rowCount',
        header: 'Rânduri',
        width: '100px',
        className: 'text-text-secondary',
        render: (call) => call.rowCount ?? '—',
      },
      {
        key: 'durationMs',
        header: 'Durată',
        width: '100px',
        className: 'text-text-secondary',
        render: (call) => `${call.durationMs} ms`,
      },
    ];
  }, []);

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
                  La „OAuth client” nu lăsa „Claude’s OAuth client (CIMD)”: alege varianta cu
                  client propriu și scrie Client ID-ul{' '}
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
                  'Fiecare cerere a lui Claude apare mai jos, în „Jurnal apeluri”.',
                  'Poți opri oricând o conexiune cu „Revocă”.',
                ]}
              />
            </InfoDialogButton>
          </div>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
            <dt className="text-text-muted">URL:</dt>
            <dd>
              <code className="select-all break-all font-mono text-xs text-text-primary">
                {setup.connectorUrl}
              </code>
            </dd>
            <dt className="text-text-muted">Client ID:</dt>
            <dd>
              <code className="select-all break-all font-mono text-xs text-text-primary">
                {setup.clientId}
              </code>
            </dd>
          </dl>
        </div>
      )}

      <section className="mt-8">
        <DataTable
          title={sectionTitle(
            'Conexiuni',
            loading ? 'se încarcă…' : `${connections.length} · conturi care pot citi prin Claude`,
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
            loading ? 'se încarcă…' : `${callsTotal} · ce a cerut Claude și cine`,
          )}
          storageKey="admin-mcp-calls"
          columns={callColumns}
          data={calls}
          rowKey={(call) => call.id}
          loading={loading && calls.length === 0}
          loadingRowCount={3}
          emptyMessage="Niciun apel încă."
        />
        {callsTotal > CALLS_PAGE_SIZE && (
          <div className="border-x border-b border-border-subtle px-2">
            <Pagination
              page={callsPage}
              pageSize={CALLS_PAGE_SIZE}
              total={callsTotal}
              onPageChange={setCallsPage}
            />
          </div>
        )}
      </section>
    </div>
  );
}
