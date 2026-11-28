import { useEffect } from 'react';

let activeLocks = 0;
let lockedMain: HTMLElement | null = null;
let previousMainOverflow = '';
let previousBodyOverflow = '';
let previousOverscrollBehavior = '';

function acquireLock() {
  if (activeLocks === 0) {
    lockedMain = document.querySelector<HTMLElement>('main[role="main"]');
    previousMainOverflow = lockedMain?.style.overflow ?? '';
    previousBodyOverflow = document.body.style.overflow;
    previousOverscrollBehavior = document.body.style.overscrollBehavior;
    if (lockedMain) lockedMain.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    document.body.style.overscrollBehavior = 'none';
  }
  activeLocks += 1;

  return () => {
    activeLocks = Math.max(0, activeLocks - 1);
    if (activeLocks !== 0) return;
    if (lockedMain) lockedMain.style.overflow = previousMainOverflow;
    document.body.style.overflow = previousBodyOverflow;
    document.body.style.overscrollBehavior = previousOverscrollBehavior;
    lockedMain = null;
  };
}

export function useMobileScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    return acquireLock();
  }, [active]);
}
