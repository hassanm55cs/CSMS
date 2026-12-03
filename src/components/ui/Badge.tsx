import { useTheme } from '../../context/ThemeContext';
import { translateStatus } from '../../i18n/translations';
import { useLocation } from 'react-router-dom';

export function Badge({ status }: { status: string }) {
  const { lang } = useTheme();
  const { pathname } = useLocation();
  const cls = status.replace(/\s+/g, '-').toLowerCase();
  const displayStatus = pathname.startsWith('/admin') ? status.replace(/-/g, ' ') : translateStatus(status, lang);
  return <span className={`badge badge-${cls}`}>{displayStatus}</span>;
}
