import { useTheme } from '../../context/ThemeContext';
import { Icon } from '../ui/Icon';
import { PalettePicker } from './PalettePicker';
import { closeUtilityOverlays } from '../../utils/closeUtilityOverlays';
import { useT } from '../../i18n/useT';

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function TopBarControls({ onLogout, onProfile, userName }: { onLogout: () => void; onProfile: () => void; userName: string }) {
  const { dark, toggleDark, lang, toggleLang } = useTheme();
  const t = useT();
  const initials = getInitials(userName);

  return (
    <>
      <PalettePicker />
      <button onClick={() => { closeUtilityOverlays(); toggleLang(); }} className="utility-dismiss-action btn btn-ghost btn-sm font-mono text-xs" style={{ color: 'var(--text-3)' }}>
        {lang === 'en' ? 'العربية' : 'EN'}
      </button>
      <button onClick={() => { closeUtilityOverlays(); toggleDark(); }} className="utility-dismiss-action btn btn-ghost btn-sm" aria-label={dark ? t.lightMode : t.darkMode} title={dark ? t.lightMode : t.darkMode}>
        <Icon name={dark ? 'sun' : 'moon'} size={18} />
      </button>
      <button
        onClick={() => { closeUtilityOverlays(); onProfile(); }}
        className="utility-dismiss-action w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs text-white"
        style={{ background: 'var(--primary)' }}
        aria-label={userName ? `${t.profile} (${userName})` : t.profile}
        title={userName || t.profile}
      >
        {initials || <Icon name="user" size={15} />}
      </button>
      <button onClick={() => { closeUtilityOverlays(); onLogout(); }} className="utility-dismiss-action btn btn-ghost btn-sm" title={t.signOut}>
        <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
      </button>
    </>
  );
}
