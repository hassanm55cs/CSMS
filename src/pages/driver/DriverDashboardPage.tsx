import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../components/ui/Icon';
import { RouteMap } from '../../components/maps/RouteMap';
import { adminApi, unwrapList } from '../../utils/adminApi';
import { useT } from '../../i18n/useT';
import { useTheme } from '../../context/ThemeContext';
import { translateBranchName, translateStatus } from '../../i18n/translations';

type DriverProfile = {
  driverId: number;
  fullName: string;
  email: string;
  phoneNumber: string;
  branchId: number;
  branchName?: string | null;
  branchLatitude?: number | null;
  branchLongitude?: number | null;
  isAvailable: boolean;
  latitude?: number | null;
  longitude?: number | null;
};

type TruckOption = {
  licencePlate: string;
  truckCompany: string;
  truckModel: string;
};

type DriverEmergency = {
  emergencyRequestId: number;
  requestedAt: string;
  status: string;
  problemType: string;
  description?: string | null;
  latitude: number;
  longitude: number;
  assignedToMe: boolean;
  customer: { fullName: string; phone?: string | null };
  car: { licencePlate: string; carCompany: string; model: string; color: string };
  truck?: TruckOption | null;
  branch?: { branchId: number; branchName: string; latitude?: number | null; longitude?: number | null } | null;
};

const ACTIVE_STATUSES = ['assigned', 'confirmed', 'ontheway', 'arrived', 'tobranch'];
const ARRIVAL_RADIUS_KM = 0.1;
const AVAILABILITY_LOCATION_ERROR = 'Allow location access and wait for the driver location to appear before changing availability.';
const DRIVER_LAST_GPS_MAX_AGE_MS = 90_000;
type PasswordFieldKey = 'current' | 'new' | 'confirm';

function driverGpsKey(driverId: number) {
  return `csms.driver.${driverId}.lastGps`;
}

function readRecentDriverGps(driverId: number): { latitude: number; longitude: number } | null {
  try {
    const cached = JSON.parse(localStorage.getItem(driverGpsKey(driverId)) ?? 'null') as {
      latitude?: number;
      longitude?: number;
      savedAt?: number;
    } | null;
    if (
      cached && Number.isFinite(cached.latitude) && Number.isFinite(cached.longitude) &&
      typeof cached.savedAt === 'number' && Date.now() - cached.savedAt >= 0 &&
      Date.now() - cached.savedAt <= DRIVER_LAST_GPS_MAX_AGE_MS
    ) {
      return { latitude: cached.latitude!, longitude: cached.longitude! };
    }
  } catch {
    // Ignore missing or invalid browser cache and wait for a fresh GPS fix.
  }
  return null;
}

function saveRecentDriverGps(driverId: number | undefined, latitude: number, longitude: number) {
  if (driverId == null) return;
  try {
    localStorage.setItem(driverGpsKey(driverId), JSON.stringify({ latitude, longitude, savedAt: Date.now() }));
  } catch {
    // Live GPS and server synchronization still work without browser storage.
  }
}

function statusKey(status?: string) {
  return (status ?? '').replace(/[^a-z]/gi, '').toLowerCase();
}

function driverActionError(cause: unknown, fallback: string) {
  const message = cause instanceof Error ? cause.message : fallback;
  if (message.includes('(403)')) {
    return 'Access denied (403). Refresh dispatch; if this job is still listed, ask an admin to confirm it is assigned to your driver account.';
  }
  return message;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number) {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export default function DriverDashboardPage() {
  const t = useT();
  const { lang } = useTheme();
  const [tab, setTab] = useState<'dispatch' | 'history' | 'password'>('dispatch');
  const [profile, setProfile] = useState<DriverProfile | null>(null);
  const [openRequests, setOpenRequests] = useState<DriverEmergency[]>([]);
  const [myRequests, setMyRequests] = useState<DriverEmergency[]>([]);
  const [trucks, setTrucks] = useState<TruckOption[]>([]);
  const [selectedTruck, setSelectedTruck] = useState('');
  const [gps, setGps] = useState<{ latitude: number; longitude: number } | null>(null);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [gpsError, setGpsError] = useState('');
  const [gpsSyncError, setGpsSyncError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  // Change password form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPw, setChangingPw] = useState(false);
  const [visiblePasswords, setVisiblePasswords] = useState<Record<PasswordFieldKey, boolean>>({
    current: false,
    new: false,
    confirm: false,
  });

  const passwordVisibilityButton = (field: PasswordFieldKey) => {
    const visible = visiblePasswords[field];
    const label = lang === 'ar'
      ? visible ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'
      : visible ? 'Hide password' : 'Show password';
    return <button
      type="button"
      onClick={() => setVisiblePasswords(current => ({ ...current, [field]: !current[field] }))}
      className="absolute z-10 flex items-center justify-center rounded-lg p-2"
      style={{ insetInlineEnd: 4, top: 'calc(50% + 2px)', transform: 'translateY(-50%)', color: 'var(--text-3)' }}
      aria-label={label}
      title={label}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {visible
          ? <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>
          : <><path d="m3 3 18 18" /><path d="M10.6 5.1A11.7 11.7 0 0 1 12 5c6.5 0 10 7 10 7a15 15 0 0 1-3.1 3.9M6.2 6.2C3.5 8 2 12 2 12s3.5 7 10 7c1.2 0 2.3-.2 3.3-.6" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></>}
      </svg>
    </button>;
  };

  const lastSentLocationRef = useRef<number>(0);

  const loadAll = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [me, openRes, assignedRes] = await Promise.all([
        adminApi<DriverProfile>('/Driver/me'),
        adminApi('/api/v1/driver/emergency-requests?assigned=false&page=1&pageSize=50'),
        adminApi('/api/v1/driver/emergency-requests/assigned?page=1&pageSize=50'),
      ]);
      setProfile(me);
      setOpenRequests(unwrapList<DriverEmergency>(openRes));
      setMyRequests(unwrapList<DriverEmergency>(assignedRes));
      setError('');

      // Truck choices are secondary; don't make the active job/map wait for them.
      void adminApi('/api/v1/driver/emergency-requests/trucks').then(trucksRes => {
        const availableTrucks = unwrapList<TruckOption>(trucksRes);
        setTrucks(availableTrucks);
        if (availableTrucks.length > 0) {
          setSelectedTruck(current => current || availableTrucks[0].licencePlate);
        }
      }).catch(() => undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load driver dispatch data.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!profile) return;
    const saved = readRecentDriverGps(profile.driverId);
    if (saved) setGps(current => current ?? saved);
  }, [profile?.driverId]);

  // Listen to SignalR updates + 15s fallback poll
  useEffect(() => {
    const onSync = () => { void loadAll(true); };
    window.addEventListener('csms:driver-emergency-sync', onSync);
    const timer = window.setInterval(() => { void loadAll(true); }, 15000);
    return () => {
      window.removeEventListener('csms:driver-emergency-sync', onSync);
      window.clearInterval(timer);
    };
  }, [loadAll]);

  const activeJob = useMemo(
    () => myRequests.find(r => ACTIVE_STATUSES.includes(statusKey(r.status))) ?? null,
    [myRequests],
  );

  const historyJobs = useMemo(
    () => myRequests.filter(r => !ACTIVE_STATUSES.includes(statusKey(r.status))),
    [myRequests],
  );

  const pushLocation = useCallback(async (latitude: number, longitude: number, isAvailable?: boolean) => {
    try {
      const updated = await adminApi<{ latitude: number; longitude: number; isAvailable: boolean }>('/Driver/me/location', {
        method: 'PUT',
        body: JSON.stringify({
          latitude,
          longitude,
          ...(isAvailable !== undefined ? { isAvailable } : {}),
        }),
      });
      setGps({ latitude: updated.latitude, longitude: updated.longitude });
      saveRecentDriverGps(profile?.driverId, updated.latitude, updated.longitude);
      setProfile(current => (current ? { ...current, isAvailable: updated.isAvailable, latitude: updated.latitude, longitude: updated.longitude } : current));
      setGpsSyncError('');
    } catch (cause) {
      setGpsSyncError(driverActionError(cause, 'Could not update GPS location.'));
    }
  }, [profile?.driverId]);

  // Acquire a live fix on the dispatch page so drivers can change availability
  // before accepting a job. Only upload periodic coordinates while a job is active.
  useEffect(() => {
    if (!navigator.geolocation) {
      setGpsError('Browser GPS is unavailable.');
      return;
    }
    const watchId = navigator.geolocation.watchPosition(
      ({ coords }) => {
        setGpsAccuracy(coords.accuracy);
        setGpsError(coords.accuracy > 250
          ? `GPS is approximate (±${Math.round(coords.accuracy)} m). Move to an open area for a more precise fix.`
          : '');
        setGps({ latitude: coords.latitude, longitude: coords.longitude });
        saveRecentDriverGps(profile?.driverId, coords.latitude, coords.longitude);
        setError(current => current === AVAILABILITY_LOCATION_ERROR ? '' : current);
        const now = Date.now();
        if (activeJob && now - lastSentLocationRef.current >= 5000) {
          lastSentLocationRef.current = now;
          void pushLocation(coords.latitude, coords.longitude);
        }
      },
      positionError => {
        if (positionError.code === 1) {
          setGpsError('Location permission is blocked for this site. Allow it in browser settings, then retry.');
        } else if (positionError.code === 2) {
          setGpsError('Location is enabled, but the device could not get a GPS fix. Check device location services and try outdoors.');
        } else {
          setGpsError('Waiting for a GPS fix timed out. Keep location enabled and retry in an open area.');
        }
      },
      // Accept a recent browser-cached fix immediately after reload; the watcher
      // will replace it with a fresh high-accuracy position as soon as available.
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 15000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [activeJob?.emergencyRequestId, profile?.driverId, pushLocation]);

  const acceptRequest = async (requestId: number) => {
    setBusyAction(`accept-${requestId}`);
    setError('');
    setMessage('');
    try {
      await adminApi(`/api/v1/driver/emergency-requests/${requestId}/accept`, {
        method: 'POST',
        body: JSON.stringify(selectedTruck ? { truckLicencePlate: selectedTruck } : {}),
      });
      setMessage(`Accepted emergency request #${requestId}.`);
      await loadAll(true);
    } catch (cause) {
      setError(driverActionError(cause, 'Could not accept this request.'));
    } finally {
      setBusyAction('');
    }
  };

  const advanceStatus = async (requestId: number, nextStatus: 'OnTheWay' | 'Arrived' | 'ArrivedToBranch') => {
    setBusyAction(`status-${nextStatus}`);
    setError('');
    setMessage('');
    try {
      const response = await adminApi<{ status?: string; Status?: string }>(`/api/v1/driver/emergency-requests/${requestId}/status`, {
        method: 'PUT',
        body: JSON.stringify({
          status: nextStatus,
          ...(gps ? { latitude: gps.latitude, longitude: gps.longitude } : {}),
        }),
      });
      const savedStatus = response?.status ?? response?.Status ?? nextStatus;
      const towCompleted = nextStatus === 'ArrivedToBranch';
      setMyRequests(current => current.map(request =>
        request.emergencyRequestId === requestId
          ? { ...request, status: towCompleted ? 'Completed' : savedStatus }
          : request,
      ));
      if (towCompleted) setTab('dispatch');
      setMessage(towCompleted
        ? (lang === 'ar'
          ? `اكتملت مهمة السحب للطلب #${requestId}. ستكتمل حالة الطوارئ بعد انتهاء خدمة السيارة.`
          : `Tow job #${requestId} completed. The emergency will close when the car's service is finished.`)
        : `Request #${requestId} marked as ${translateStatus(savedStatus, lang)}.`);
      await loadAll(true);
    } catch (cause) {
      setError(driverActionError(cause, 'Could not update job status.'));
    } finally {
      setBusyAction('');
    }
  };

  const cancelActiveJob = async (requestId: number) => {
    const reason = window.prompt('Reason for cancelling this job (optional):');
    if (reason === null) return;
    setBusyAction('cancel');
    setError('');
    setMessage('');
    try {
      await adminApi(`/emergency-requests/${requestId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() || 'Cancelled by driver' }),
      });
      setMessage(`Request #${requestId} cancelled.`);
      await loadAll(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not cancel this job.');
    } finally {
      setBusyAction('');
    }
  };

  const toggleAvailability = async () => {
    if (!profile) return;
    if (!gps) {
      setError(AVAILABILITY_LOCATION_ERROR);
      return;
    }
    setBusyAction('availability');
    setError('');
    await pushLocation(gps.latitude, gps.longitude, !profile.isAvailable);
    setBusyAction('');
  };

  const handleChangePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setMessage('');
    if (newPassword.length < 10) {
      setError(t.passwordMinLengthError);
      return;
    }
    if (!/[A-Z]/.test(newPassword)) { setError(t.passwordNeedsUppercase); return; }
    if (!/[a-z]/.test(newPassword)) { setError(t.passwordNeedsLowercase); return; }
    if (!/\d/.test(newPassword)) { setError(t.passwordNeedsNumber); return; }
    if (!/[^A-Za-z0-9]/.test(newPassword)) { setError(t.passwordNeedsSpecial); return; }
    if (newPassword !== confirmPassword) {
      setError(t.passwordsMustMatch);
      return;
    }
    setChangingPw(true);
    try {
      await adminApi('/Driver/change-password', {
        method: 'PUT',
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      setMessage('Password changed successfully.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not change password.');
    } finally {
      setChangingPw(false);
    }
  };

  // Start with the last server-saved GPS point after a refresh, then replace it
  // with the live browser fix as soon as watchPosition reports one.
  const savedDriverLocation = profile && profile.latitude != null && profile.longitude != null
    ? { latitude: profile.latitude, longitude: profile.longitude }
    : null;
  const mapDriverLocation = gps ?? savedDriverLocation;
  const driverOrigin = mapDriverLocation
    ? { latitude: mapDriverLocation.latitude, longitude: mapDriverLocation.longitude, label: lang === 'ar' ? 'موقعك المباشر' : 'Your live location' }
    : null;

  const nextAction = (() => {
    if (!activeJob) return null;
    const key = statusKey(activeJob.status);
    if (key === 'assigned' || key === 'confirmed') return { status: 'OnTheWay' as const, label: t.startDriving };
    if (key === 'ontheway') return { status: 'Arrived' as const, label: t.markArrived };
    if (key === 'arrived') return { status: 'ArrivedToBranch' as const, label: t.completeJob };
    return null;
  })();
  const activeJobDistanceKm = activeJob && gps
    ? haversineKm(gps.latitude, gps.longitude, activeJob.latitude, activeJob.longitude)
    : null;
  const arrivalBlocked = nextAction?.status === 'Arrived' &&
    (activeJobDistanceKm == null || activeJobDistanceKm > ARRIVAL_RADIUS_KM);

  return (
    <div className="page-in p-4 sm:p-6 max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3 mb-5">
        <div className="w-11 h-11 rounded-xl flex items-center justify-center" style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}>
          <Icon name="driver" size={23} />
        </div>
        <div className="min-w-0">
          <h1 className="font-bold text-xl" style={{ color: 'var(--text)' }}>
            {profile?.fullName ? `${t.driverDispatchTitle} · ${profile.fullName}` : t.driverDispatchTitle}
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-3)' }}>
            {profile?.branchName ? `${lang === 'ar' ? 'الفرع:' : 'Branch:'} ${translateBranchName(profile.branchName, lang)}` : profile ? `${lang === 'ar' ? 'الفرع' : 'Branch'} #${profile.branchId}` : t.loadingDriverProfile}
            {gps ? ` · ${t.gpsAccuracy} ±${Math.round(gpsAccuracy ?? 0)} ${lang === 'ar' ? 'م' : 'm'}` : gpsAccuracy != null ? ` · ${t.gpsAccuracy} ±${Math.round(gpsAccuracy)} ${lang === 'ar' ? 'م' : 'm'}` : ` · ${t.waitingGps}`}
          </p>
        </div>

        <div className="ml-auto flex items-center gap-2">
          {profile && (
            <button
              type="button"
              className={`btn btn-sm ${profile.isAvailable ? 'btn-primary' : 'btn-secondary'}`}
              disabled={busyAction === 'availability' || Boolean(activeJob)}
              onClick={() => void toggleAvailability()}
              title={activeJob ? t.finishJobToChangeAvailability : t.toggleAvailability}
            >
              {activeJob ? t.onActiveJob : profile.isAvailable ? t.available : t.offline}
            </button>
          )}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadAll(true)}>
            {t.refresh}
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 mb-5 border-b pb-2" style={{ borderColor: 'var(--border)' }}>
        {[
          { id: 'dispatch', label: `${t.dispatchTab} (${openRequests.length})` },
          { id: 'history', label: `${t.historyTab} (${historyJobs.length})` },
          { id: 'password', label: t.changePassword },
        ].map(item => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id as typeof tab)}
            className={`btn btn-sm ${tab === item.id ? 'btn-primary' : 'btn-ghost'}`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {gpsError && <div className="card mb-4 text-xs" style={{ color: 'var(--text-3)' }}>{gpsError}</div>}
      {error && <div className="card mb-4 text-sm" role="alert" style={{ color: 'var(--sos)' }}>{error}</div>}
      {message && <div className="card mb-4 text-sm" role="status" style={{ color: 'var(--s-completed)' }}>{message}</div>}

      {loading ? (
        <div className="card text-sm" style={{ color: 'var(--text-3)' }}>{t.loadingDispatch}</div>
      ) : tab === 'password' ? (
        <form onSubmit={handleChangePassword} className="card max-w-md space-y-3">
          <h2 className="font-semibold text-base" style={{ color: 'var(--text)' }}>{t.changePassword}</h2>
          <p className="text-xs" style={{ color: 'var(--text-3)' }}>{t.updateDefaultPassword}</p>
          <label className="block text-xs" style={{ color: 'var(--text-3)' }}>
            {t.currentPassword}
            <span className="relative block">
              <input className="inp mt-1" style={{ paddingInlineEnd: 44 }} type={visiblePasswords.current ? 'text' : 'password'} required value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} />
              {passwordVisibilityButton('current')}
            </span>
          </label>
          <label className="block text-xs" style={{ color: 'var(--text-3)' }}>
            {t.newPassword}
            <span className="relative block">
              <input className="inp mt-1" style={{ paddingInlineEnd: 44 }} type={visiblePasswords.new ? 'text' : 'password'} required minLength={10} value={newPassword} onChange={e => setNewPassword(e.target.value)} />
              {passwordVisibilityButton('new')}
            </span>
            <span className="mt-1 block leading-relaxed">{t.passwordRequirements}</span>
          </label>
          <label className="block text-xs" style={{ color: 'var(--text-3)' }}>
            {t.confirmNewPassword}
            <span className="relative block">
              <input className="inp mt-1" style={{ paddingInlineEnd: 44 }} type={visiblePasswords.confirm ? 'text' : 'password'} required value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} />
              {passwordVisibilityButton('confirm')}
            </span>
          </label>
          <button type="submit" className="btn btn-primary w-full" disabled={changingPw}>
            {changingPw ? t.updating : t.updatePassword}
          </button>
        </form>
      ) : tab === 'history' ? (
        historyJobs.length === 0 ? (
          <div className="card text-sm" style={{ color: 'var(--text-3)' }}>{t.noDriverHistory}</div>
        ) : (
          <div className="space-y-3">
            {historyJobs.map(job => (
              <div key={job.emergencyRequestId} className="card flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-sm" style={{ color: 'var(--text)' }}>
                    #{job.emergencyRequestId} · {job.customer.fullName} ({job.car.carCompany} {job.car.model} · {job.car.licencePlate})
                  </div>
                  <div className="text-xs mt-1" style={{ color: 'var(--text-3)' }}>
                    {job.problemType} · {new Date(job.requestedAt).toLocaleString()}
                  </div>
                </div>
                <span className={`badge ${['completed', 'arrivedtobranch'].includes(statusKey(job.status)) ? 'badge-completed' : 'badge-cancelled'}`}>
                  {statusKey(job.status) === 'arrivedtobranch' ? t.completed : translateStatus(job.status, lang)}
                </span>
              </div>
            ))}
          </div>
        )
      ) : (
        <div className="space-y-6">
          {/* Active Job Panel */}
          {activeJob && (
            <section className="card" style={{ borderColor: 'color-mix(in srgb, var(--primary) 40%, var(--border))' }}>
              <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
                <div>
                  <span className="badge badge-upcoming mb-2">{t.activeJob} · {translateStatus(activeJob.status, lang)}</span>
                  <h2 className="font-bold text-lg" style={{ color: 'var(--text)' }}>
                    {t.request} #{activeJob.emergencyRequestId} — {activeJob.customer.fullName}
                  </h2>
                  <p className="text-sm mt-0.5" style={{ color: 'var(--text-3)' }}>
                    {activeJob.car.carCompany} {activeJob.car.model} ({activeJob.car.color}) · <span className="font-mono">{activeJob.car.licencePlate}</span>
                  </p>
                  <p className="text-xs mt-1" style={{ color: 'var(--text-3)' }}>
                    {lang === 'ar' ? 'المشكلة:' : 'Problem:'} <strong>{activeJob.problemType}</strong>
                    {activeJob.description ? ` — ${activeJob.description}` : ''}
                    {activeJob.truck ? ` · ${t.truck}: ${activeJob.truck.licencePlate}` : ''}
                  </p>
                </div>
                {activeJob.customer.phone && (
                  <a href={`tel:${activeJob.customer.phone}`} className="btn btn-primary btn-sm">
                    {t.call} {activeJob.customer.phone}
                  </a>
                )}
              </div>

              <div className="mb-4">
                <RouteMap
                  height={320}
                  showTrackingLegend
                  origin={driverOrigin}
                  destination={{
                    latitude: activeJob.latitude,
                    longitude: activeJob.longitude,
                    label: `${lang === 'ar' ? 'العميل:' : 'Customer:'} ${activeJob.customer.fullName}`,
                  }}
                  showTurnByTurn
                  navigationEnabled
                  navigationFromCurrentLocation
                  followOrigin
                />
                <p className="text-xs mt-2" style={{ color: gpsSyncError ? 'var(--sos)' : 'var(--text-3)' }} role={gpsSyncError ? 'alert' : 'status'}>
                  {gpsSyncError || t.locationAutoShare}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {nextAction && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busyAction !== '' || arrivalBlocked}
                    title={arrivalBlocked ? (lang === 'ar' ? 'يجب أن يحدد GPS موقعك على بُعد ١٠٠ متر من العميل.' : 'GPS must place you within 100 meters of the customer.') : undefined}
                    onClick={() => void advanceStatus(activeJob.emergencyRequestId, nextAction.status)}
                  >
                    {busyAction === `status-${nextAction.status}` ? t.updating : nextAction.label}
                  </button>
                )}
                {nextAction?.status === 'Arrived' && (
                  <p className="basis-full text-xs" role="status" style={{ color: arrivalBlocked ? 'var(--text-3)' : 'var(--s-completed)' }}>
                    {activeJobDistanceKm == null
                      ? t.waitingGpsDistance
                      : arrivalBlocked
                        ? `${Math.round(activeJobDistanceKm * 1000)} ${lang === 'ar' ? 'م' : 'm'} ${t.gpsOutsideRadius}`
                        : t.gpsWithinRadius}
                  </p>
                )}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm text-red-500 ml-auto"
                  disabled={busyAction !== ''}
                  onClick={() => void cancelActiveJob(activeJob.emergencyRequestId)}
                >
                  {t.cancelJob}
                </button>
              </div>
            </section>
          )}

          {/* Open Nearest-Branch Requests Queue */}
          <section>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div>
                <h2 className="font-bold text-base" style={{ color: 'var(--text)' }}>
                  {t.nearbyRequests} ({profile?.branchName ? translateBranchName(profile.branchName, lang) : t.yourBranch})
                </h2>
                <p className="text-xs" style={{ color: 'var(--text-3)' }}>
                  {activeJob
                    ? t.onlyOneEmergency
                    : t.acceptRequest}
                </p>
              </div>
              {trucks.length > 1 && !activeJob && (
                <label className="text-xs flex items-center gap-2" style={{ color: 'var(--text-3)' }}>
                  {t.truck}:
                  <select className="inp py-1 text-xs" value={selectedTruck} onChange={e => setSelectedTruck(e.target.value)}>
                    {trucks.map(t => (
                      <option key={t.licencePlate} value={t.licencePlate}>
                        {t.licencePlate} ({t.truckCompany} {t.truckModel})
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {openRequests.length === 0 ? (
              <div className="card text-center py-10 text-sm" style={{ color: 'var(--text-3)' }}>
                {t.noPendingEmergencies}
              </div>
            ) : (
              <div className="grid md:grid-cols-2 gap-3">
                {openRequests.map(req => {
                  const distanceKm = driverOrigin
                    ? haversineKm(driverOrigin.latitude, driverOrigin.longitude, req.latitude, req.longitude)
                    : null;
                  return (
                    <article key={req.emergencyRequestId} className="card flex flex-col justify-between gap-3">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-sm" style={{ color: 'var(--text)' }}>
                            #{req.emergencyRequestId} · {req.customer.fullName}
                          </span>
                          {distanceKm !== null && (
                            <span className="badge badge-upcoming font-mono">{distanceKm.toFixed(1)} km</span>
                          )}
                        </div>
                        <div className="text-xs mt-1" style={{ color: 'var(--text-3)' }}>
                          {req.car.carCompany} {req.car.model} ({req.car.color}) · <span className="font-mono">{req.car.licencePlate}</span>
                        </div>
                        <div className="text-xs mt-1" style={{ color: 'var(--text-2)' }}>
                          <strong>{req.problemType}</strong>
                          {req.description ? ` — ${req.description}` : ''}
                        </div>
                        <div className="text-xs mt-1 font-mono" style={{ color: 'var(--text-4)' }}>
                          {req.latitude.toFixed(5)}, {req.longitude.toFixed(5)} · {new Date(req.requestedAt).toLocaleTimeString()}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm w-full"
                        disabled={Boolean(activeJob) || busyAction !== ''}
                        onClick={() => void acceptRequest(req.emergencyRequestId)}
                      >
                        {busyAction === `accept-${req.emergencyRequestId}`
                          ? t.accepting
                          : activeJob
                            ? t.finishActiveFirst
                            : t.acceptCustomer}
                      </button>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
