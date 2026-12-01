import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { ROUTES } from '../../routes/paths';
import { TopBarControls } from './TopBarControls';
import { CustomerNotificationWidget } from './CustomerNotificationWidget';
import { getTokenDisplayName } from '../../utils/userDisplayName';

export function CustomerHeader({
  customerName,
  notificationCount,
  emergencyNotificationCount,
  onNotificationsBellClick,
}: {
  customerName?: string;
  notificationCount: number;
  emergencyNotificationCount: number;
  onNotificationsBellClick: () => Promise<void>;
}) {
  const navigate = useNavigate();
  const { logout } = useAuth();
  const displayName = customerName?.trim() || getTokenDisplayName();

  return (
    <header
      className="app-header sticky top-0 z-40 flex items-center justify-between h-14 px-4 sm:px-6 border-b"
      style={{ borderColor: 'var(--border)' }}
    >
      <div className="flex items-center gap-2.5 cursor-pointer" onClick={() => navigate(ROUTES.customer.dashboard)}>
        <span className="font-bold text-base tracking-tight" style={{ color: 'var(--text)' }}>CSMS</span>
      </div>
      <div className="flex items-center gap-1.5">
        <CustomerNotificationWidget unreadCount={notificationCount} emergencyUnreadCount={emergencyNotificationCount} onBellClick={onNotificationsBellClick} />
        <TopBarControls onLogout={logout} onProfile={() => navigate(ROUTES.customer.profile)} userName={displayName} />
      </div>
    </header>
  );
}
