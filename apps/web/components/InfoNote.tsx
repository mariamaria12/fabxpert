'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const VIEWPORT_MARGIN = 8;
const GAP = 6;

/**
 * Small ⓘ beside a label, with a short explanation of that one field. Shows on
 * hover; a click or tap keeps it open. For how a whole page works, use
 * `InfoDialogButton`. Keep it outside the field's `<label>`.
 */
export function InfoNote({ label, children }: { label: string; children: ReactNode }) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const noteId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  const open = hovered || pinned;

  // Under the button, or above it when there is no room, and always on screen.
  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !noteRef.current) {
      setPosition(null);
      return;
    }
    const trigger = triggerRef.current.getBoundingClientRect();
    const note = noteRef.current.getBoundingClientRect();
    const below = trigger.bottom + GAP;
    const fitsBelow = below + note.height <= window.innerHeight - VIEWPORT_MARGIN;
    const maxLeft = window.innerWidth - note.width - VIEWPORT_MARGIN;
    setPosition({
      top: fitsBelow ? below : Math.max(VIEWPORT_MARGIN, trigger.top - GAP - note.height),
      left: Math.max(VIEWPORT_MARGIN, Math.min(trigger.left - 12, maxLeft)),
    });
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    function close() {
      setHovered(false);
      setPinned(false);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        // Marked handled, so the panel around the field stays open.
        event.preventDefault();
        close();
      }
    }
    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (!triggerRef.current?.contains(target) && !noteRef.current?.contains(target)) {
        close();
      }
    }

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={`Informații: ${label}`}
        aria-expanded={open}
        aria-describedby={open ? noteId : undefined}
        onClick={() => {
          setPinned(!pinned);
          setHovered(false);
        }}
        onPointerEnter={(event) => {
          if (event.pointerType === 'mouse') {
            setHovered(true);
          }
        }}
        onPointerLeave={() => setHovered(false)}
        onBlur={() => setPinned(false)}
        // The invisible edge makes the small icon easier to hit.
        className="relative inline-flex size-4 shrink-0 items-center justify-center rounded-full text-text-muted transition-colors before:absolute before:-inset-1.5 before:content-[''] hover:text-text-primary focus-visible:text-accent"
      >
        <i className="ti ti-info-circle text-[15px] leading-none" aria-hidden="true" />
      </button>
      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={noteRef}
              id={noteId}
              role="note"
              style={{
                top: position?.top ?? 0,
                left: position?.left ?? 0,
                visibility: position ? 'visible' : 'hidden',
              }}
              className="fixed z-[80] w-max max-w-[min(18rem,calc(100vw-1rem))] rounded-md border border-border bg-surface-raised px-3 py-2 text-xs font-normal normal-case leading-relaxed tracking-normal text-text-secondary shadow-modal"
            >
              {children}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
