import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { PALETTES, useTheme } from '../../context/ThemeContext';
import { useMobileScrollLock } from '../../hooks/useMobileScrollLock';
import { ROUTES } from '../../routes/paths';
import { UtilityOverlayScrim } from './UtilityOverlayScrim';
import { useT } from '../../i18n/useT';
import { Icon } from '../ui/Icon';

export function PalettePicker({ compact = false }: { compact?: boolean }) {
  const { palette, setPalette, lang } = useTheme();
  const t = useT();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef<number | undefined>(undefined);
  const openRef = useRef(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const isAuthPage = pathname.startsWith(ROUTES.login);
  const visible = open || closing;
  useMobileScrollLock(visible && !isAuthPage);
  const close = () => {
    if (!openRef.current) return;
    openRef.current = false;
    setOpen(false);
    setClosing(true);
    if (closeTimer.current !== undefined) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => { setClosing(false); closeTimer.current = undefined; }, 200);
  };

  const activePalette = PALETTES.find(p => p.id === palette) ?? PALETTES[0];

  useEffect(() => {
    const closeForOtherOverlay = (event: Event) => {
      if ((event as CustomEvent<{ source: string }>).detail?.source !== 'theme') close();
    };
    window.addEventListener('csms:exclusive-overlay-open', closeForOtherOverlay);
    return () => window.removeEventListener('csms:exclusive-overlay-open', closeForOtherOverlay);
  }, []);

  useEffect(() => { if (openRef.current) close(); }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !isAuthPage) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) close();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open, isAuthPage]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => {
          if (open) { close(); return; }
          if (closeTimer.current !== undefined) window.clearTimeout(closeTimer.current);
          closeTimer.current = undefined;
          setClosing(false);
          openRef.current = true;
          window.dispatchEvent(new CustomEvent('csms:exclusive-overlay-open', { detail: { source: 'theme' } }));
          setOpen(true);
        }}
        className="btn btn-ghost btn-sm"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${t.colorPalette}: ${lang === 'ar' ? activePalette.nameAr : activePalette.name}`}
        title={`${t.colorPalette}: ${lang === 'ar' ? activePalette.nameAr : activePalette.name}`}
      >
        <span className="inline-flex items-center -space-x-1" aria-hidden="true">
          <span
            className="w-3.5 h-3.5 rounded-full border border-white/80"
            style={{ background: activePalette.swatches[0] }}
          />
          <span
            className="w-3.5 h-3.5 rounded-full border border-white/80"
            style={{ background: activePalette.swatches[1] }}
          />
        </span>
        {!compact && (
          <span className="inline text-[11px] sm:text-xs font-medium" style={{ color: 'var(--text-2)' }}>
            {t.theme}
          </span>
        )}
      </button>

      {visible && !isAuthPage && <UtilityOverlayScrim label={t.closeThemeSettings} onClose={close} />}
      {visible && (
        <div className={`palette-popover ${closing ? 'utility-popover-exit' : 'utility-popover-enter'}`} role="menu" aria-label={t.chooseColorPalette}>
          <div className="palette-popover-heading">
            <span className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-4)' }}>
              {t.colorPalette}
            </span>
              <button type="button" role="menuitem" className="palette-close btn btn-ghost btn-sm" aria-label={t.closeThemeSettings} title={t.close} onClick={close}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
            </button>
          </div>
          <div className="space-y-0.5">
            {PALETTES.map(option => {
              const selected = option.id === palette;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  className={`palette-option ${selected ? 'active' : ''}`}
                  onClick={() => {
                    setPalette(option.id);
                    close();
                  }}
                >
                  <span className="flex items-center gap-1 flex-shrink-0" aria-hidden="true">
                    {option.swatches.map((hex, index) => (
                      <span
                        key={index}
                        className="palette-swatch w-4 h-4 rounded-full border"
                        style={{ background: hex, borderColor: 'var(--border-2)' }}
                      />
                    ))}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-semibold" style={{ color: 'var(--text)' }}>
                      {lang === 'ar' ? option.nameAr : option.name}
                    </span>
                    <span className="block text-[11px] truncate" style={{ color: 'var(--text-3)' }}>
                      {lang === 'ar' ? option.descriptionAr : option.description}
                    </span>
                  </span>
                  {selected && (
                    <span className="text-xs font-bold" style={{ color: 'var(--primary)' }} aria-hidden="true"><Icon name="check" size={14} /></span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
