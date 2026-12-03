import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Icon } from '../ui/Icon';
import { adminApi, unwrapList } from '../../utils/adminApi';
import { reconcileNotificationStatuses } from '../../utils/notificationStatus';
import { ROUTES } from '../../routes/paths';
import { useMobileScrollLock } from '../../hooks/useMobileScrollLock';
import { UtilityOverlayScrim } from './UtilityOverlayScrim';
import { emergencyNotificationKey, type EmergencyStatusNotification } from '../../utils/emergencyNotifications';
import { useT } from '../../i18n/useT';
import { useTheme } from '../../context/ThemeContext';
import { translateNotificationMessage } from '../../i18n/translations';

type Notification = { notificationId: number; message: string; visitId: number; isRead: boolean; createdAt: string; confirmationPending?: boolean; ConfirmationPending?: boolean; visitStatus?: string; VisitStatus?: string };
type EmergencyNotificationPage = { data?: EmergencyStatusNotification[]; Data?: EmergencyStatusNotification[]; totalCount?: number; TotalCount?: number };
const formatDate = (value: string, lang: 'en' | 'ar') => { const date = new Date(value); return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG' : undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date); };
const confirmationPending = (item: Notification) => item.confirmationPending ?? item.ConfirmationPending ?? true;
const visitCompleted = (item: Notification) => (item.visitStatus ?? item.VisitStatus ?? '').toLowerCase().replace(/[^a-z]/g, '') === 'completed';

export function CustomerNotificationWidget({ unreadCount, emergencyUnreadCount, onBellClick }: { unreadCount: number; emergencyUnreadCount: number; onBellClick: () => Promise<void> }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const t = useT(); const { lang } = useTheme();
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef<number | undefined>(undefined);
  const openRef = useRef(false);
  const [loading, setLoading] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [emergencyNotifications, setEmergencyNotifications] = useState<EmergencyStatusNotification[]>([]);
  const [bellAnimationVersion, setBellAnimationVersion] = useState(0);
  const [error, setError] = useState('');
  const liveNotifications = useRef(new Map<number, Notification>());
  const liveEmergencyNotifications = useRef(new Map<number, EmergencyStatusNotification>());
  const [refreshVersion, setRefreshVersion] = useState(0);
  const visible = open || closing;
  useMobileScrollLock(visible);
  const close = () => {
    if (!openRef.current) return;
    openRef.current = false;
    setOpen(false);
    setClosing(true);
    if (closeTimer.current !== undefined) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => { setClosing(false); closeTimer.current = undefined; }, 200);
  };

  useEffect(() => {
    const closeForOtherOverlay = (event: Event) => {
      if ((event as CustomEvent<{ source: string }>).detail?.source !== 'notifications') close();
    };
    window.addEventListener('csms:exclusive-overlay-open', closeForOtherOverlay);
    return () => window.removeEventListener('csms:exclusive-overlay-open', closeForOtherOverlay);
  }, []);

  useEffect(() => {
    const onEmergencyNotification = (event: Event) => {
      const incoming = (event as CustomEvent<EmergencyStatusNotification>).detail;
      if (!incoming?.emergencyNotificationId || !incoming.emergencyRequestId || !incoming.message) return;
      setBellAnimationVersion(version => version + 1);
      liveEmergencyNotifications.current.set(incoming.emergencyNotificationId, incoming);
      setEmergencyNotifications(current => [incoming, ...current.filter(item => emergencyNotificationKey(item) !== emergencyNotificationKey(incoming))].slice(0, 3));
    };
    const onEmergencyRead = (event: Event) => {
      const key = (event as CustomEvent<{ key?: string; all?: boolean }>).detail;
      setEmergencyNotifications(current => {
        const next = current.map(item => key?.all || emergencyNotificationKey(item) === key?.key ? { ...item, isRead: true } : item);
        next.forEach(item => liveEmergencyNotifications.current.set(item.emergencyNotificationId, item));
        return next;
      });
    };
    window.addEventListener('csms:emergency-status-notification', onEmergencyNotification);
    window.addEventListener('csms:emergency-notification-read', onEmergencyRead);
    return () => {
      window.removeEventListener('csms:emergency-status-notification', onEmergencyNotification);
      window.removeEventListener('csms:emergency-notification-read', onEmergencyRead);
    };
  }, []);

  useEffect(() => { if (openRef.current) close(); }, [pathname]);

  useEffect(() => {
    const onNotification = (event: Event) => {
      const incoming = (event as CustomEvent<Notification>).detail;
      if (!incoming?.notificationId) return;
      setBellAnimationVersion(version => version + 1);
      liveNotifications.current.set(incoming.notificationId, incoming);
      setNotifications(current => [incoming, ...current.filter(item => item.notificationId !== incoming.notificationId)].slice(0, 3));
    };
    window.addEventListener('csms:notification-received', onNotification);
    return () => window.removeEventListener('csms:notification-received', onNotification);
  }, []);

  const loadRecent = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [result, emergencyResult] = await Promise.allSettled([
        adminApi<any>('/notifications?page=1&pageSize=3'),
        adminApi<EmergencyNotificationPage>('/notifications/emergency?page=1&pageSize=3'),
      ]);
      if (result.status === 'fulfilled') {
        const fetched = await reconcileNotificationStatuses(unwrapList<Notification>(result.value));
        const merged = new Map(liveNotifications.current);
        fetched.forEach(item => merged.set(item.notificationId, item));
        setNotifications([...merged.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 3));
      }
      const emergencyMerged = new Map(liveEmergencyNotifications.current);
      if (emergencyResult.status === 'fulfilled') {
        (emergencyResult.value.data ?? emergencyResult.value.Data ?? []).forEach(item => emergencyMerged.set(item.emergencyNotificationId, item));
        setEmergencyNotifications([...emergencyMerged.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 3));
      }
      if (result.status === 'rejected') throw result.reason;
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load recent notifications.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => { void loadRecent(); }, 280);
    return () => window.clearTimeout(timer);
  }, [open, refreshVersion, loadRecent]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => { void onBellClick(); }, 320);
    return () => window.clearTimeout(timer);
  }, [open, onBellClick]);

  useEffect(() => {
    const onResync = () => { if (open) setRefreshVersion(value => value + 1); };
    window.addEventListener('csms:notifications-resync', onResync);
    return () => window.removeEventListener('csms:notifications-resync', onResync);
  }, [open]);

  const goToNotification = (notificationId?: number) => {
    close();
    navigate(notificationId
      ? `${ROUTES.customer.visitNotifications}?notificationId=${encodeURIComponent(notificationId)}`
      : ROUTES.customer.notifications);
  };

  const openNotification = (item: Notification) => {
    close();
    goToNotification(item.notificationId);
  };

  const openEmergencyNotification = async (item: EmergencyStatusNotification) => {
    const key = emergencyNotificationKey(item);
    try { await adminApi(`/notifications/emergency/${item.emergencyNotificationId}/read`, { method: 'PUT' }); }
    catch { /* Continue to the request page if marking the alert read fails. */ }
    const next = emergencyNotifications.map(current => emergencyNotificationKey(current) === key ? { ...current, isRead: true } : current);
    setEmergencyNotifications(next);
    liveEmergencyNotifications.current.set(item.emergencyNotificationId, { ...item, isRead: true });
    window.dispatchEvent(new CustomEvent('csms:emergency-notification-read', { detail: { key } }));
    close();
    navigate(`${ROUTES.customer.sosNotifications}?notificationId=${encodeURIComponent(item.emergencyNotificationId)}`);
  };

  const toggleNotifications = () => {
    if (open) {
      close();
      return;
    }
    if (closeTimer.current !== undefined) window.clearTimeout(closeTimer.current);
    closeTimer.current = undefined;
    setClosing(false);
    openRef.current = true;
    if (emergencyNotifications.some(item => !item.isRead)) {
      const next = emergencyNotifications.map(item => ({ ...item, isRead: true }));
      setEmergencyNotifications(next);
      window.dispatchEvent(new CustomEvent('csms:emergency-notification-read', { detail: { all: true } }));
    }
    window.dispatchEvent(new CustomEvent('csms:exclusive-overlay-open', { detail: { source: 'notifications' } }));
    setLoading(true);
    setError('');
    setOpen(true);
  };

  return <div className="relative">
    <button onClick={toggleNotifications} className="relative btn btn-ghost btn-sm" aria-label={`${unreadCount + emergencyUnreadCount} ${t.unreadNotifications}`} title={t.notifications} aria-haspopup="dialog" aria-expanded={open}>
      <span key={bellAnimationVersion} className={bellAnimationVersion > 0 ? 'notification-bell-arrive' : undefined}>
        <Icon name="bell" size={19} />
      </span>
      {unreadCount + emergencyUnreadCount > 0 && <span className="notification-count absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full text-xs font-bold text-white flex items-center justify-center" style={{ fontSize: '10px' }}>{unreadCount + emergencyUnreadCount > 99 ? '99+' : unreadCount + emergencyUnreadCount}</span>}
    </button>
    {visible && <UtilityOverlayScrim label="notifications" onClose={close} />}
    {visible && <div className={`customer-notification-popover customer-notification-dialog card p-4 shadow-xl ${closing ? 'notification-popover-exit' : 'notification-popover-enter'}`} role="dialog" aria-label={t.recentNotifications} aria-busy={loading}>
      <div className="notification-popover-heading flex items-center justify-between mb-3"><h2 className="font-semibold text-sm" style={{ color: 'var(--text)' }}>{t.recentNotifications}</h2><button onClick={close} className="btn btn-ghost btn-sm" aria-label={t.closeNotifications}><Icon name="close" size={16} /></button></div>
      <div className="customer-notification-scroll-area">
      {emergencyNotifications.length > 0 && <div className="space-y-2 mb-3">{emergencyNotifications.slice(0, 3).map(item => <button key={emergencyNotificationKey(item)} onClick={() => void openEmergencyNotification(item)} className="notification-entry notification-entry--emergency w-full text-left rounded-2xl p-3">
        <span className="flex items-start gap-3"><span className="mt-0.5" style={{ color: item.isRead ? 'var(--text-3)' : 'var(--primary)' }}><Icon name="car" size={17} /></span><span className="min-w-0 flex-1"><span className="block font-semibold text-sm" style={{ color: 'var(--text)' }}>{t.driverUpdate} · {t.request} <bdi dir="ltr">#{item.emergencyRequestId}</bdi></span><span className="block text-sm mt-1" style={{ color: 'var(--text-2)' }}>{translateNotificationMessage(item.message, lang)}</span><span className="block text-xs mt-1" style={{ color: 'var(--text-3)' }}>{formatDate(item.createdAt, lang)}</span></span>{!item.isRead && <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: 'var(--primary)' }} />}</span>
      </button>)}</div>}
      {loading ? <div className="notification-skeletons" aria-hidden="true">{[0, 1, 2].map(item => <div className="notification-skeleton-row" key={item}><span className="skeleton notification-skeleton-icon" /><span className="notification-skeleton-copy"><span className="skeleton notification-skeleton-title" /><span className="skeleton notification-skeleton-meta" /><span className="skeleton notification-skeleton-meta short" /></span></div>)}</div>
        : error ? <p className="text-sm" role="alert" style={{ color: 'var(--sos)' }}>{error}</p>
        : notifications.length === 0 && emergencyNotifications.length === 0 ? <p className="text-sm" style={{ color: 'var(--text-3)' }}>{t.noNotificationsYet}</p>
        : <div className="space-y-2">{notifications.map(item => <button key={item.notificationId} onClick={() => openNotification(item)} className="notification-entry w-full text-left rounded-2xl p-3">
          <span className="flex items-start gap-3"><span className="mt-0.5" style={{ color: item.isRead ? 'var(--text-3)' : 'var(--primary)' }}><Icon name="bell" size={17} /></span><span className="min-w-0 flex-1"><span className="block font-semibold text-sm" style={{ color: 'var(--text)' }}>{translateNotificationMessage(item.message, lang)}</span><span className="inline-block mt-1 rounded-full px-2 py-0.5 text-xs font-semibold" style={confirmationPending(item) ? { background: 'rgba(217,119,6,0.13)', color: '#B45309' } : { background: 'var(--s-completed-bg)', color: 'var(--s-completed)' }}>{visitCompleted(item) ? t.visitCompletedNotice : confirmationPending(item) ? t.waitingForYourResponse : t.responseSubmitted}</span><span className="block text-xs mt-1" style={{ color: 'var(--text-3)' }}>{t.visits} <bdi dir="ltr">#{item.visitId}</bdi> · {formatDate(item.createdAt, lang)}</span></span>{!item.isRead && <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: 'var(--primary)' }} />}</span>
        </button>)}</div>}
      <button className="btn btn-secondary btn-sm w-full mt-3" onClick={() => goToNotification()}>{t.viewAllNotifications}</button>
      </div>
    </div>}
  </div>;
}
