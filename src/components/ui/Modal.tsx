import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export function Modal({ title, onClose, children, className = '' }: { title: ReactNode; onClose: () => void; children: React.ReactNode; className?: string }) {
  const modalClasses = className.split(/\s+/);
  const usesInnerScroll = modalClasses.includes('notification-visit-modal') || modalClasses.includes('visit-detail-modal');
  useEffect(() => {
    const main = document.querySelector<HTMLElement>('main[role="main"]');
    const previousMainOverflow = main?.style.overflow;
    const previousBodyOverflow = document.body.style.overflow;
    const previousBodyOverscroll = document.body.style.overscrollBehavior;

    if (main) main.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    document.body.style.overscrollBehavior = 'none';

    return () => {
      if (main && previousMainOverflow !== undefined) main.style.overflow = previousMainOverflow;
      document.body.style.overflow = previousBodyOverflow;
      document.body.style.overscrollBehavior = previousBodyOverscroll;
    };
  }, []);

  const modal = (
    <div className="modal-backdrop fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4"
      style={{ background: 'rgba(10, 14, 20, 0.54)' }}>
      <div className={`card modal-card modal-enter ${className} w-full max-w-lg max-h-[90vh] ${usesInnerScroll ? 'overflow-hidden' : 'overflow-y-auto'}`}
        style={{ borderRadius: 'var(--r-xl)', boxShadow: 'var(--sh-xl)', ...(usesInnerScroll ? { height: '90dvh', maxHeight: '90dvh', overflow: 'hidden', display: 'flex', flexDirection: 'column' as const, scrollbarWidth: 'none' as const } : {}) }}>
        <div className="flex items-center justify-between mb-5">
          <h3 className="font-bold text-lg" style={{ color: 'var(--text)' }}>{title}</h3>
          <button onClick={onClose} className="btn btn-ghost btn-sm text-xl">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
  return createPortal(modal, document.querySelector('.app-shell') ?? document.body);
}
