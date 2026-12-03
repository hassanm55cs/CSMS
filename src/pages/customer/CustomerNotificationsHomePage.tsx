import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../../components/ui/Icon';
import { adminApi } from '../../utils/adminApi';
import { ROUTES } from '../../routes/paths';
import { useT } from '../../i18n/useT';

type NotificationCountResponse = { totalCount?: number; TotalCount?: number; data?: unknown[]; Data?: unknown[] };

async function unreadCount(url: string): Promise<number> {
  const response = await adminApi<NotificationCountResponse>(url);
  const total = response.totalCount ?? response.TotalCount;
  const data = response.data ?? response.Data;
  return typeof total === 'number' ? total : Array.isArray(data) ? data.length : 0;
}

export default function CustomerNotificationsHomePage() {
  const navigate = useNavigate();
  const t = useT();
  const [visitUnread, setVisitUnread] = useState(0);
  const [sosUnread, setSosUnread] = useState(0);

  const refreshCounts = useCallback(async () => {
    const [visits, sos] = await Promise.allSettled([
      unreadCount('/notifications?unreadOnly=true&page=1&pageSize=1'),
      unreadCount('/notifications/emergency?unreadOnly=true&page=1&pageSize=1'),
    ]);
    if (visits.status === 'fulfilled') setVisitUnread(visits.value);
    if (sos.status === 'fulfilled') setSosUnread(sos.value);
  }, []);

  useEffect(() => {
    void refreshCounts();
    const timer = window.setInterval(() => void refreshCounts(), 15000);
    window.addEventListener('focus', refreshCounts);
    window.addEventListener('csms:notifications-changed', refreshCounts);
    window.addEventListener('csms:emergency-notification-read', refreshCounts);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshCounts);
      window.removeEventListener('csms:notifications-changed', refreshCounts);
      window.removeEventListener('csms:emergency-notification-read', refreshCounts);
    };
  }, [refreshCounts]);

  const pages = [
    {
      title: t.visitNotifications,
      description: t.notificationsDescription,
      count: visitUnread,
      icon: 'wrench' as const,
      color: 'var(--primary)',
      to: ROUTES.customer.visitNotifications,
    },
    {
      title: t.sosNotifications,
      description: t.sosNotificationsDescription,
      count: sosUnread,
      icon: 'alert' as const,
      color: 'var(--sos)',
      to: ROUTES.customer.sosNotifications,
    },
  ];

  return <div className="page-in p-4 sm:p-6 pb-6 max-w-4xl mx-auto">
    <header className="mb-6">
      <h1 className="font-bold text-2xl" style={{ color: 'var(--text)' }}>{t.notifications}</h1>
      <p className="text-sm mt-1" style={{ color: 'var(--text-3)' }}>{t.chooseUpdates}</p>
    </header>
    <div className="grid gap-4 sm:grid-cols-2">
      {pages.map(page => <button
        key={page.to}
        type="button"
        onClick={() => navigate(page.to)}
        className="card card-hover flex min-h-36 items-center gap-4 text-left transition-transform hover:-translate-y-0.5"
        aria-label={`${page.title}${page.count ? `, ${page.count} ${t.unread}` : ''}`}
      >
        <span className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl" style={{ background: `color-mix(in srgb, ${page.color} 14%, var(--surface))`, color: page.color }}>
          <Icon name={page.icon} size={23} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-semibold" style={{ color: 'var(--text)' }}>{page.title}</span>
            {page.count > 0 && <span className="rounded-full px-2 py-0.5 text-xs font-bold text-white" style={{ background: page.color }}>{page.count} {t.unread}</span>}
          </span>
          <span className="mt-1 block text-sm" style={{ color: 'var(--text-3)' }}>{page.description}</span>
        </span>
        <Icon name="arrowRight" size={18} />
      </button>)}
    </div>
  </div>;
}
