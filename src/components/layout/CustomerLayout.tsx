import { Suspense, useCallback, useEffect, useState } from 'react';
import { Outlet, useNavigate } from 'react-router-dom';
import { CustomerHeader } from './CustomerHeader';
import { SlidingSidebar } from './SlidingSidebar';
import { PageFallback } from '../ui/PageFallback';
import { adminApi, unwrapList } from '../../utils/adminApi';
import { connectNotificationHub } from '../../utils/signalr';
import { ROUTES } from '../../routes/paths';
import { Icon } from '../ui/Icon';
import { Toast } from '../ui/Toast';
import { useT } from '../../i18n/useT';

type CustomerEmergency = { status?: string };
type NotificationMessage = { notificationId: number; visitId: number; message: string; createdAt: string; isRead: boolean; confirmationPending?: boolean; ConfirmationPending?: boolean; visitStatus?: string; VisitStatus?: string };
type VisitStatusChangedMessage = {
  visitId?: number; VisitId?: number;
  status?: string; Status?: string;
  notificationId?: number; NotificationId?: number;
  message?: string; Message?: string;
  createdAt?: string; CreatedAt?: string;
};
type EmergencyStatusMessage = { emergencyNotificationId?: number; EmergencyNotificationId?: number; emergencyRequestId?: number; EmergencyRequestId?: number; status?: string; Status?: string; message?: string; Message?: string; createdAt?: string; CreatedAt?: string };

export function CustomerLayout() {
  const navigate = useNavigate();
  const t = useT();
  const [notificationCount, setNotificationCount] = useState(0);
  const [emergencyNotificationCount, setEmergencyNotificationCount] = useState(0);
  const [customerName, setCustomerName] = useState('');
  const [showRentals, setShowRentals] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [driverStatusToast, setDriverStatusToast] = useState<string | null>(null);

  const refreshNotificationCount = useCallback(async () => {
    const [visits, emergencies] = await Promise.allSettled([
      adminApi<any>('/notifications?unreadOnly=true&page=1&pageSize=100'),
      adminApi<any>('/notifications/emergency?unreadOnly=true&page=1&pageSize=100'),
    ]);
    if (visits.status === 'fulfilled') {
      const total = visits.value?.totalCount ?? visits.value?.TotalCount;
      const data = visits.value?.data ?? visits.value?.Data;
      setNotificationCount(typeof total === 'number' ? total : Array.isArray(data) ? data.length : 0);
    }
    if (emergencies.status === 'fulfilled') {
      const total = emergencies.value?.totalCount ?? emergencies.value?.TotalCount;
      const data = emergencies.value?.data ?? emergencies.value?.Data;
      setEmergencyNotificationCount(typeof total === 'number' ? total : Array.isArray(data) ? data.length : 0);
    }
  }, []);

  const markAllNotificationsRead = useCallback(async () => {
    setNotificationCount(0);
    setEmergencyNotificationCount(0);
    const [visits, emergencies] = await Promise.allSettled([
      adminApi('/notifications/read-all', { method: 'PUT' }),
      adminApi('/notifications/emergency/read-all', { method: 'PUT' }),
    ]);
    if (visits.status === 'fulfilled') window.dispatchEvent(new Event('csms:notifications-changed'));
    if (emergencies.status === 'fulfilled') window.dispatchEvent(new CustomEvent('csms:emergency-notification-read', { detail: { all: true } }));
    if (visits.status === 'rejected' || emergencies.status === 'rejected') await refreshNotificationCount();
  }, [refreshNotificationCount]);

  const openNotifications = useCallback(async () => {
    await markAllNotificationsRead();
    navigate(ROUTES.customer.notifications);
  }, [markAllNotificationsRead, navigate]);

  useEffect(() => {
    let active = true;
    void adminApi<{ fullName?: string; FullName?: string }>('/profile')
      .then(profile => { if (active) setCustomerName(profile.fullName ?? profile.FullName ?? ''); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    void refreshNotificationCount();
    const timer = window.setInterval(() => { void refreshNotificationCount(); }, 15000);
    const onFocus = () => { void refreshNotificationCount(); };
    const onChanged = () => { void refreshNotificationCount(); };
    window.addEventListener('focus', onFocus);
    window.addEventListener('csms:notifications-changed', onChanged);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('csms:notifications-changed', onChanged);
    };
  }, [refreshNotificationCount]);

  useEffect(() => {
    const onDiagnosisReady = (payload: NotificationMessage) => {
      if (!payload) return;
      const notification: NotificationMessage = {
        notificationId: Number(payload.notificationId),
        visitId: Number(payload.visitId),
        message: payload.message,
        createdAt: payload.createdAt,
        isRead: false,
        confirmationPending: payload.confirmationPending ?? payload.ConfirmationPending ?? true,
      };
      if (!notification.notificationId || !notification.visitId) return;
      setNotificationCount(current => current + 1);
      window.dispatchEvent(new CustomEvent('csms:notification-received', { detail: notification }));
      window.setTimeout(() => { void refreshNotificationCount(); }, 400);
    };
    const onVisitStatusChanged = (payload: VisitStatusChangedMessage) => {
      if (!payload) return;
      const visitId = Number(payload.visitId ?? payload.VisitId);
      const status = payload.status ?? payload.Status;
      if (!visitId || !status) return;
      window.dispatchEvent(new CustomEvent('csms:visit-status-changed', {
        detail: { visitId, status },
      }));
      const notificationId = Number(payload.notificationId ?? payload.NotificationId);
      const message = payload.message ?? payload.Message;
      if (status.toLowerCase() === 'completed' && notificationId && message) {
        const notification: NotificationMessage = {
          notificationId,
          visitId,
          message,
          createdAt: payload.createdAt ?? payload.CreatedAt ?? new Date().toISOString(),
          isRead: false,
          confirmationPending: false,
          visitStatus: status,
        };
        window.dispatchEvent(new CustomEvent('csms:notification-received', { detail: notification }));
        window.setTimeout(() => { void refreshNotificationCount(); }, 400);
      }
    };
    const onEmergencyUpdated = (payload: unknown) => {
      if (!payload) return;
      window.dispatchEvent(new CustomEvent('csms:emergency-updated', { detail: payload }));
      window.dispatchEvent(new Event('csms:emergency-requests-changed'));
    };
    const onEmergencyStatusChanged = (payload: EmergencyStatusMessage) => {
      const message = payload?.message ?? payload?.Message;
      if (!message) return;
      const notification = {
        emergencyNotificationId: Number(payload.emergencyNotificationId ?? payload.EmergencyNotificationId),
        emergencyRequestId: Number(payload.emergencyRequestId ?? payload.EmergencyRequestId),
        status: payload.status ?? payload.Status ?? '',
        message,
        createdAt: payload.createdAt ?? payload.CreatedAt ?? new Date().toISOString(),
        isRead: false,
      };
      if (!notification.emergencyNotificationId || !notification.emergencyRequestId) return;
      setEmergencyNotificationCount(current => current + 1);
      window.dispatchEvent(new CustomEvent('csms:emergency-status-notification', { detail: notification }));
      window.setTimeout(() => { void refreshNotificationCount(); }, 400);
      setDriverStatusToast(message);
    };

    return connectNotificationHub({
      handlers: {
        VisitDiagnosisReady: onDiagnosisReady,
        VisitStatusChanged: onVisitStatusChanged,
        EmergencyRequestUpdated: onEmergencyUpdated,
        EmergencyStatusChanged: onEmergencyStatusChanged,
      },
      onStarted: () => { void refreshNotificationCount(); },
      onReconnected: () => {
        void refreshNotificationCount();
        window.dispatchEvent(new Event('csms:notifications-resync'));
        window.dispatchEvent(new Event('csms:emergency-requests-changed'));
      },
    });
  }, [refreshNotificationCount]);

  const refreshEmergencyStatus = useCallback(async () => {
    try {
      const result = await adminApi('/emergency-requests?page=1&pageSize=100');
      const requests = unwrapList<CustomerEmergency>(result);
      setShowRentals(requests.some(request => typeof request.status === 'string' && request.status.trim().length > 0 && !['completed', 'cancelled'].includes(request.status.trim().toLowerCase())));
    } catch {
      setShowRentals(false);
    }
  }, []);

  useEffect(() => {
    void refreshEmergencyStatus();
    const onEmergencyChange = () => { void refreshEmergencyStatus(); };
    window.addEventListener('csms:emergency-requests-changed', onEmergencyChange);
    const timer = window.setInterval(() => { void refreshEmergencyStatus(); }, 30000);
    return () => {
      window.removeEventListener('csms:emergency-requests-changed', onEmergencyChange);
      window.clearInterval(timer);
    };
  }, [refreshEmergencyStatus]);

  return (
    <div className="app-shell flex flex-col h-dvh overflow-hidden">
      <CustomerHeader customerName={customerName} notificationCount={notificationCount} emergencyNotificationCount={emergencyNotificationCount} onNotificationsBellClick={markAllNotificationsRead} />

      <div className="app-workspace flex flex-1 min-h-0 overflow-hidden">
        <SlidingSidebar role="customer" open={mobileMenuOpen} showRentals={showRentals} displayName={customerName} onClose={() => setMobileMenuOpen(value => !value)} />
        <main className="flex-1 min-w-0 overflow-y-auto pb-4 md:pb-0" role="main">
          {notificationCount > 0 && <div className="px-4 pt-4 sm:px-6">
            <button
              type="button"
              onClick={() => void openNotifications()}
              className="w-full flex items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors hover:bg-[var(--surface-2)]"
              style={{ background: 'var(--primary-light)', borderColor: 'color-mix(in srgb, var(--primary) 28%, var(--border))', color: 'var(--primary)' }}
              aria-label={`${notificationCount} ${t.unreadNotifications}.`}
            >
              <Icon name="bell" size={20} />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-sm">{notificationCount} {t.unreadNotifications}</span>
                <span className="block text-xs mt-0.5" style={{ color: 'var(--text-3)' }}>{t.chooseUpdates}</span>
              </span>
              <span className="text-sm font-semibold whitespace-nowrap">{t.viewAll} →</span>
            </button>
          </div>}
          <Suspense fallback={<PageFallback />}>
            <Outlet context={{ showRentals }} />
          </Suspense>
        </main>
      </div>
      {driverStatusToast && <Toast msg={driverStatusToast} type="info" onDone={() => setDriverStatusToast(null)} />}
    </div>
  );
}
