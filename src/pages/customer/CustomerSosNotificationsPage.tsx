import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Icon } from '../../components/ui/Icon';
import { adminApi } from '../../utils/adminApi';
import { ROUTES } from '../../routes/paths';
import { emergencyNotificationKey, type EmergencyStatusNotification } from '../../utils/emergencyNotifications';
import { useT } from '../../i18n/useT';
import { useTheme } from '../../context/ThemeContext';
import { translateNotificationMessage, translateStatus } from '../../i18n/translations';

type EmergencyNotificationPage = { data?: EmergencyStatusNotification[]; Data?: EmergencyStatusNotification[] };
const formatDate = (value: string, lang: 'en' | 'ar') => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG' : undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
};

export default function CustomerSosNotificationsPage() {
  const navigate = useNavigate();
  const t = useT();
  const { lang } = useTheme();
  const [searchParams, setSearchParams] = useSearchParams();
  const [items, setItems] = useState<EmergencyStatusNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const liveItems = useRef(new Map<number, EmergencyStatusNotification>());

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await adminApi<EmergencyNotificationPage>('/notifications/emergency?page=1&pageSize=50');
      const merged = new Map<number, EmergencyStatusNotification>(liveItems.current);
      (result.data ?? result.Data ?? []).forEach(item => {
        merged.set(item.emergencyNotificationId, item);
        liveItems.current.set(item.emergencyNotificationId, item);
      });
      setItems([...merged.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load SOS notifications.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const onIncoming = (event: Event) => {
      const incoming = (event as CustomEvent<EmergencyStatusNotification>).detail;
      if (!incoming?.emergencyNotificationId || !incoming.emergencyRequestId || !incoming.message) return;
      liveItems.current.set(incoming.emergencyNotificationId, incoming);
      setItems(current => [incoming, ...current.filter(item => emergencyNotificationKey(item) !== emergencyNotificationKey(incoming))]);
    };
    const onRead = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string; all?: boolean }>).detail;
      setItems(current => {
        const updated = current.map(item => detail?.all || emergencyNotificationKey(item) === detail?.key ? { ...item, isRead: true } : item);
        updated.forEach(item => liveItems.current.set(item.emergencyNotificationId, item));
        return updated;
      });
    };
    const onResync = () => { void load(); };
    window.addEventListener('csms:emergency-status-notification', onIncoming);
    window.addEventListener('csms:emergency-notification-read', onRead);
    window.addEventListener('csms:notifications-resync', onResync);
    return () => {
      window.removeEventListener('csms:emergency-status-notification', onIncoming);
      window.removeEventListener('csms:emergency-notification-read', onRead);
      window.removeEventListener('csms:notifications-resync', onResync);
    };
  }, [load]);

  const selectedId = Number(searchParams.get('notificationId'));
  const selected = items.find(item => item.emergencyNotificationId === selectedId) ?? null;
  const openNotification = async (item: EmergencyStatusNotification) => {
    const params = new URLSearchParams(searchParams);
    params.set('notificationId', String(item.emergencyNotificationId));
    setSearchParams(params);
    if (item.isRead) return;

    const key = emergencyNotificationKey(item);
    const updated = { ...item, isRead: true };
    liveItems.current.set(item.emergencyNotificationId, updated);
    setItems(current => current.map(entry => emergencyNotificationKey(entry) === key ? updated : entry));
    window.dispatchEvent(new CustomEvent('csms:emergency-notification-read', { detail: { key } }));
    try {
      await adminApi(`/notifications/emergency/${item.emergencyNotificationId}/read`, { method: 'PUT' });
    } catch {
      // Keep the selected notification visible if marking it read fails.
    }
  };
  const clearSelection = () => {
    const params = new URLSearchParams(searchParams);
    params.delete('notificationId');
    setSearchParams(params, { replace: true });
  };

  return <div className="page-in p-4 sm:p-6 pb-6 max-w-4xl mx-auto">
    <header className="mb-6">
      <button type="button" className="btn btn-ghost btn-sm mb-3" onClick={() => navigate(ROUTES.customer.notifications)}><Icon name="arrowLeft" size={16} /> {t.allNotifications}</button>
      <h1 className="font-bold text-2xl" style={{ color: 'var(--text)' }}>{t.sosNotificationPage}</h1>
      <p className="text-sm mt-1" style={{ color: 'var(--text-3)' }}>{t.sosNotificationsDescription}</p>
    </header>
    {error && <div className="card mb-4 text-sm" role="alert" style={{ color: 'var(--sos)' }}>{error}</div>}
    {selected && <section className="card mb-4" aria-label={t.selectedSosNotification}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <span className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: 'var(--sos-light)', color: 'var(--sos)' }}><Icon name="alert" size={19} /></span>
          <div className="min-w-0">
            <div className="font-semibold" style={{ color: 'var(--text)' }}>{lang === 'ar' ? 'طلب الطوارئ' : 'Emergency request'} #{selected.emergencyRequestId} · {translateStatus(selected.status, lang)}</div>
            <p className="text-sm mt-1" style={{ color: 'var(--text-2)' }}>{translateNotificationMessage(selected.message, lang)}</p>
            <div className="text-xs mt-2" style={{ color: 'var(--text-3)' }}>{formatDate(selected.createdAt, lang)}</div>
          </div>
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate(`${ROUTES.customer.sos}?requestId=${encodeURIComponent(selected.emergencyRequestId)}`)}>{t.viewSosTracking}</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={clearSelection}>{t.cancel}</button>
        </div>
      </div>
    </section>}
    {loading && <div className="card text-sm" style={{ color: 'var(--text-3)' }}>{t.loadingSosNotifications}</div>}
    {!loading && items.length === 0 && <div className="card flex items-center gap-3 text-sm" style={{ color: 'var(--text-3)' }}><Icon name="alert" size={20} />{t.noSosNotifications}</div>}
    {!loading && items.length > 0 && <div className="card p-0 overflow-hidden">{items.map((item, index) => <button
      key={emergencyNotificationKey(item)}
      type="button"
      onClick={() => void openNotification(item)}
      aria-current={selectedId === item.emergencyNotificationId ? 'true' : undefined}
      className={`w-full text-left flex items-start gap-3 p-4 hover:bg-[var(--surface-2)] transition-colors ${index < items.length - 1 ? 'border-b' : ''}`}
      style={{ borderColor: 'var(--border)', background: selectedId === item.emergencyNotificationId ? 'var(--surface-2)' : undefined }}
    >
      <span className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: item.isRead ? 'var(--surface-2)' : 'var(--sos-light)', color: item.isRead ? 'var(--text-3)' : 'var(--sos)' }}><Icon name="alert" size={18} /></span>
      <span className="flex-1 min-w-0"><span className="flex flex-wrap items-center gap-2"><span className="font-semibold text-sm" style={{ color: 'var(--text)' }}>{translateNotificationMessage(item.message, lang)}</span><span className="rounded-full px-2 py-0.5 text-xs font-semibold" style={{ background: 'var(--sos-light)', color: 'var(--sos)' }}>{translateStatus(item.status, lang)}</span>{!item.isRead && <span className="w-2 h-2 rounded-full" style={{ background: 'var(--sos)' }} aria-label={t.unreadNotifications} />}</span><span className="block text-xs mt-1" style={{ color: 'var(--text-3)' }}>{t.request} #{item.emergencyRequestId} · {formatDate(item.createdAt, lang)}</span></span>
      <span className="text-xs font-semibold flex-shrink-0" style={{ color: 'var(--sos)' }}>{t.viewUpdate} →</span>
    </button>)}</div>}
  </div>;
}
