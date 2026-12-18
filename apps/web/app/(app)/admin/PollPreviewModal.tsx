'use client';

import { formatPersonName, listUsers, type PollDto, type UserDto } from '@fabxpert/shared';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { LeaveCalendarPollScreen } from './impersonation/screens/LeaveCalendarPollScreen';
import { DEFAULT_THEME } from './impersonation/utils/theme';
import './impersonation/impersonation.css';

interface PollPreviewModalProps {
  /** The poll as the form holds it — it need not be saved. */
  poll: PollDto;
  /** The saved poll's id, when there is one, so answers already given show as such. */
  savedPollId?: string;
  onClose: () => void;
}

/** Same people the poll is sent to: active employees, externals left out. */
function isInAudience(user: UserDto): boolean {
  return user.isActive && user.role === 'EMPLOYEE' && !user.angajatExtern;
}

/**
 * Shows a leave calendar poll in a phone frame, exactly as the employee gets
 * it, with a real employee's balance and leave. Nothing is sent or saved.
 */
export function PollPreviewModal({ poll, savedPollId, onClose }: PollPreviewModalProps) {
  const [people, setPeople] = useState<UserDto[]>([]);
  const [personId, setPersonId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [restartKey, setRestartKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    listUsers({ pageSize: 200, sortBy: 'name', sortOrder: 'asc' })
      .then((page) => {
        if (cancelled) {
          return;
        }
        const audience = page.data.filter(isInAudience);
        setPeople(audience);
        setPersonId(audience[0]?.personId ?? null);
        setLoaded(true);
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        // The form panel behind listens on window; one Escape must not close both.
        event.stopPropagation();
        onClose();
      }
    }
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [onClose]);

  const content = (
    <div
      className="imp-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Previzualizare sondaj"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="imp-modal">
        <div className="imp-topbar">
          <div className="imp-topbar-info">
            <span className="imp-topbar-eyebrow">Previzualizare · nu se trimite nimic</span>
            <select
              aria-label="Angajatul pentru care se arată soldul"
              value={personId ?? ''}
              disabled={people.length === 0}
              onChange={(event) => setPersonId(event.target.value)}
              className="imp-preview-person"
            >
              {people.map((user) => (
                <option key={user.personId} value={user.personId}>
                  {formatPersonName(user.person)}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="imp-topbar-close"
            aria-label="Închide previzualizarea"
            onClick={onClose}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M6 6l12 12M18 6L6 18"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        <div className="imp-phone-frame" data-theme={DEFAULT_THEME}>
          {loadError ? (
            <p className="imp-preview-empty">Nu s-au putut încărca angajații.</p>
          ) : personId ? (
            <LeaveCalendarPollScreen
              key={`${personId}-${restartKey}`}
              poll={poll}
              personId={personId}
              savedPollId={savedPollId}
              // Closing or sending in the preview starts it over, as a fresh open would.
              onAnswered={() => setRestartKey((key) => key + 1)}
              onDismiss={onClose}
            />
          ) : (
            <p className="imp-preview-empty">{loaded ? 'Niciun angajat activ.' : 'Se încarcă…'}</p>
          )}
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') {
    return null;
  }

  return createPortal(content, document.body);
}
