'use client';

import {
  ApiError,
  checkOauthAuthorization,
  decideOauthAuthorization,
  formatPersonName,
  getMe,
  oauthAuthorizationRequestSchema,
  type OauthAuthorizationRequest,
} from '@fabxpert/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

type ScreenState =
  | { kind: 'loading' }
  | { kind: 'message'; text: string }
  | { kind: 'consent'; request: OauthAuthorizationRequest; signedInAs: string };

const INVALID_REQUEST = 'Cererea de conectare nu este validă.';
/** Keep in step with the entities in apps/api/src/mcp/mcp-catalog.ts. */
const READABLE_DATA = [
  'proiectele și clienții',
  'listele de ansamble și stadiul lor',
  'pontajele, cu notele lor',
  'activitățile, categoriile de ore și funcțiile',
  'angajații și conturile lor',
  'concediile, cu motivul cererii',
  'orele suplimentare: decontări și corecții',
  'exporturile și prezențele pentru contabilitate',
  'task-urile, cu comentarii și istoric',
  'sondajele și cine ce a votat',
  'notificările',
];
/** What the catalog leaves out on purpose. */
const UNREADABLE_DATA =
  'Nu poate citi: parolele, telefonul și e-mailul angajaților, persoanele de contact ale clienților și concediile medicale.';

function readAuthorizationRequest(): OauthAuthorizationRequest | null {
  const query = new URLSearchParams(window.location.search);
  const parsed = oauthAuthorizationRequestSchema.safeParse({
    responseType: query.get('response_type'),
    clientId: query.get('client_id'),
    redirectUri: query.get('redirect_uri'),
    codeChallenge: query.get('code_challenge'),
    codeChallengeMethod: query.get('code_challenge_method'),
    state: query.get('state') ?? undefined,
    scope: query.get('scope') ?? undefined,
    resource: query.get('resource') ?? undefined,
  });
  return parsed.success ? parsed.data : null;
}

/**
 * Where Claude sends an admin to approve the connection. It only ever leaves
 * for an address the API returned, never for one read from the query string.
 */
export default function OauthAuthorizePage() {
  const router = useRouter();
  const [screen, setScreen] = useState<ScreenState>({ kind: 'loading' });
  const [isDeciding, setIsDeciding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const request = readAuthorizationRequest();
      if (!request) {
        setScreen({ kind: 'message', text: INVALID_REQUEST });
        return;
      }

      let signedInAs: string;
      try {
        const me = await getMe();
        if (cancelled) {
          return;
        }
        if (me.role !== 'ADMIN') {
          setScreen({
            kind: 'message',
            text: 'Doar administratorii pot conecta Claude la FabXpert.',
          });
          return;
        }
        signedInAs = me.person ? formatPersonName(me.person) : me.email;
      } catch (caught) {
        if (cancelled) {
          return;
        }
        if (caught instanceof ApiError && caught.status === 401) {
          const here = window.location.pathname + window.location.search;
          router.replace(`/login?next=${encodeURIComponent(here)}`);
          return;
        }
        setScreen({ kind: 'message', text: 'Nu s-a putut contacta serverul.' });
        return;
      }

      try {
        await checkOauthAuthorization(request);
      } catch {
        if (!cancelled) {
          setScreen({ kind: 'message', text: INVALID_REQUEST });
        }
        return;
      }
      if (!cancelled) {
        setScreen({ kind: 'consent', request, signedInAs });
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function decide(request: OauthAuthorizationRequest, approve: boolean) {
    setError(null);
    setIsDeciding(true);
    try {
      const { redirectTo } = await decideOauthAuthorization({ ...request, approve });
      // The buttons stay disabled: the browser is on its way back to Claude.
      window.location.assign(redirectTo);
    } catch {
      setError('A apărut o eroare. Încearcă din nou.');
      setIsDeciding(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-bg px-4 py-8">
      <div className="w-full max-w-[360px]">
        <div className="flex flex-col items-center">
          <p className="flex items-baseline text-[22px] font-medium tracking-[0.06em] text-text-primary">
            <span>FAB</span>
            <span className="-mx-1 text-[52px] leading-none text-accent">X</span>
            <span>PERT</span>
          </p>
          <div className="mt-2 h-0.5 w-14 bg-accent" aria-hidden="true" />
        </div>

        {screen.kind === 'loading' && (
          <p className="mt-10 text-center text-sm text-text-muted">Se încarcă…</p>
        )}

        {screen.kind === 'message' && (
          <p role="alert" className="mt-10 text-center text-sm text-text-secondary">
            {screen.text}
          </p>
        )}

        {screen.kind === 'consent' && (
          <div className="mt-10">
            <h1 className="text-center text-lg font-medium text-text-primary">
              Claude cere acces la FabXpert
            </h1>
            <p className="mt-2 text-center text-xs text-text-muted">
              Conectat ca: {screen.signedInAs}
            </p>

            <div className="mt-6 rounded-md border border-border-subtle bg-surface-raised px-4 py-4 text-sm text-text-secondary">
              <p>Claude va putea citi:</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-text-primary">
                {READABLE_DATA.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              <p className="mt-4">{UNREADABLE_DATA}</p>
              <p className="mt-2">Claude nu poate modifica sau șterge nimic.</p>
              <p className="mt-2 text-xs text-text-muted">
                Poți opri accesul oricând din Administrare → Claude.
              </p>
            </div>

            <div className="mt-6 grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={isDeciding}
                onClick={() => void decide(screen.request, false)}
                className="rounded-md border border-border py-[11px] text-sm text-text-secondary disabled:cursor-not-allowed disabled:opacity-60"
              >
                Refuză
              </button>
              <button
                type="button"
                disabled={isDeciding}
                onClick={() => void decide(screen.request, true)}
                className="rounded-md bg-accent py-[11px] text-sm font-medium text-accent-contrast disabled:cursor-not-allowed disabled:opacity-60"
              >
                Permite
              </button>
            </div>

            {error && (
              <p role="alert" className="mt-4 text-center text-xs text-danger">
                {error}
              </p>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
