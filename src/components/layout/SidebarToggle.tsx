import { useT } from '../../i18n/useT';

export function SidebarToggle({ open, onToggle, className = '' }: { open: boolean; onToggle: () => void; className?: string }) {
  const t = useT();
  return (
    <button
      type="button"
      className={`sliding-sidebar-mark ${className}`}
      onClick={event => { event.stopPropagation(); onToggle(); }}
      aria-label={open ? t.collapseSidebar : t.expandSidebar}
      aria-expanded={open}
      title={open ? t.collapseSidebar : t.expandSidebar}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3.5" y="4" width="17" height="16" rx="3" />
        <path d="M9 4v16" />
        <path className="sliding-sidebar-chevron" d={open ? 'm9 12 3 3 3-3' : 'm9 12 3-3 3 3'} />
      </svg>
      <span className="sliding-sidebar-direction" aria-hidden="true">{open ? '↓' : '↑'}</span>
    </button>
  );
}
