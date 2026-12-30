import { useEffect, useRef, type RefObject } from 'react';

/** Closes an open popover on Escape or on a press outside every one of `refs`. */
export function usePopoverDismiss(
  open: boolean,
  close: () => void,
  ...refs: RefObject<HTMLElement | null>[]
) {
  const latest = useRef({ close, refs });
  latest.current = { close, refs };

  useEffect(() => {
    if (!open) {
      return;
    }

    function handlePointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (!latest.current.refs.some((ref) => ref.current?.contains(target))) {
        latest.current.close();
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        latest.current.close();
      }
    }

    document.addEventListener('mousedown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);
}
