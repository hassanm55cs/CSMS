import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Field } from '../../components/ui/Field';
import { RouteMap } from '../../components/maps/RouteMap';
import { SOS_PROBLEM_TYPES } from '../../data/mock-data';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../i18n/useT';
import { translateBranchName } from '../../i18n/translations';
import { adminApi, unwrapList } from '../../utils/adminApi';

type Coordinates = { latitude: number; longitude: number };
type CustomerCar = { licencesPlate?: string; licencePlate?: string; carCompany?: string; model?: string };

type EmergencyDetail = {
  emergencyRequestId: number;
  requestedAt: string;
  carLicencePlate: string;
  problemType: string;
  description?: string | null;
  updatedAt?: string | null;
  latitude: number;
  longitude: number;
  status: string;
  driver?: { driverId: number; fullName: string; phoneNumber?: string | null } | null;
  truck?: { licencePlate: string; truckCompany: string; truckModel: string } | null;
  branch?: { branchId: number; branchName: string; latitude?: number | null; longitude?: number | null } | null;
  driverLocation?: { latitude: number; longitude: number } | null;
  etaMinutes?: number | null;
};

const API_PROBLEM_TYPES: Record<string, string> = {
  breakdown: 'EngineFailure',
  'flat-tire': 'FlatTire',
  accident: 'Accident',
  fuel: 'OutOfFuel',
  'locked-out': 'LockedOut',
  towing: 'Other',
};

const ACTIVE_STATUSES = ['requested', 'assigned', 'confirmed', 'ontheway', 'arrived', 'tobranch'];

function normalizeStatus(status?: string): string {
  return (status ?? 'requested').replace(/[^a-z]/gi, '').toLowerCase();
}

export default function SOSPage() {
  const { lang } = useTheme();
  const t = useT();
  const [searchParams] = useSearchParams();
  const requestedEmergencyId = Number(searchParams.get('requestId')) || null;
  const [step, setStep] = useState<'pick' | 'location' | 'tracking'>('pick');
  const [problem, setProblem] = useState<typeof SOS_PROBLEM_TYPES[0] | null>(null);
  const [cars, setCars] = useState<CustomerCar[]>([]);
  const [carPlate, setCarPlate] = useState('');
  const [description, setDescription] = useState('');
  const [coordinates, setCoordinates] = useState<Coordinates | null>(null);
  const [locationState, setLocationState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [locationError, setLocationError] = useState('');
  const [requestError, setRequestError] = useState('');
  const [sending, setSending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [activeRequest, setActiveRequest] = useState<EmergencyDetail | null>(null);

  const loadCarsAndActiveRequest = useCallback(async () => {
    try {
      const [carsResult, requestsResult] = await Promise.all([
        adminApi('/cars?page=1&pageSize=50').catch(() => []),
        adminApi('/emergency-requests?page=1&pageSize=10').catch(() => []),
      ]);
      const carList = unwrapList<CustomerCar>(carsResult);
      setCars(carList);
      if (carList.length > 0) {
        const firstPlate = carList[0].licencesPlate ?? carList[0].licencePlate ?? '';
        setCarPlate(current => current || firstPlate);
      }

      const requests = unwrapList<EmergencyDetail>(requestsResult);
      if (requestedEmergencyId) {
        try {
          const requested = await adminApi<EmergencyDetail>(`/emergency-requests/${requestedEmergencyId}`);
          if (requested?.emergencyRequestId) {
            setActiveRequest(requested);
            setCoordinates({ latitude: requested.latitude, longitude: requested.longitude });
            setStep('tracking');
            return;
          }
        } catch {
          // Fall back to the current active request if the selected history item is unavailable.
        }
      }
      const ongoing = requests.find(r => ACTIVE_STATUSES.includes(normalizeStatus(r.status)));
      if (ongoing) {
        setActiveRequest(ongoing);
        setCoordinates({ latitude: ongoing.latitude, longitude: ongoing.longitude });
        setStep('tracking');
      }
    } catch {
      // Ignore initial load errors; user can still submit manually
    }
  }, [requestedEmergencyId]);

  useEffect(() => {
    void loadCarsAndActiveRequest();
  }, [loadCarsAndActiveRequest]);

  // Listen to real-time SignalR updates + fallback polling while tracking
  useEffect(() => {
    if (step !== 'tracking' || !activeRequest) return;

    const onUpdated = (event: Event) => {
      const payload = (event as CustomEvent<EmergencyDetail>).detail;
      if (!payload || payload.emergencyRequestId !== activeRequest.emergencyRequestId) return;
      setActiveRequest(payload);
    };

    const refresh = async () => {
      try {
        const latest = await adminApi<EmergencyDetail>(`/emergency-requests/${activeRequest.emergencyRequestId}`);
        if (latest?.emergencyRequestId) setActiveRequest(latest);
      } catch {
        // Keep current view on transient failure
      }
    };

    window.addEventListener('csms:emergency-updated', onUpdated);
    const timer = window.setInterval(() => {
      if (ACTIVE_STATUSES.includes(normalizeStatus(activeRequest.status))) {
        void refresh();
      }
    }, 10000);

    return () => {
      window.removeEventListener('csms:emergency-updated', onUpdated);
      window.clearInterval(timer);
    };
  }, [step, activeRequest?.emergencyRequestId, activeRequest?.status]);

  const getLocation = () => {
    setLocationError('');
    setLocationState('loading');
    if (!navigator.geolocation) {
      setLocationState('error');
      setLocationError('Location is not supported by this browser. Tap on the map to set your location.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (coords.accuracy > 250) {
          setLocationState('error');
          setLocationError(`GPS accuracy is about ±${Math.round(coords.accuracy)} m. Wait for a better fix or tap your exact location on the map.`);
          return;
        }
        setCoordinates({ latitude: coords.latitude, longitude: coords.longitude });
        setLocationState('ready');
        setLocationError('');
      },
      error => {
        setLocationState('error');
        setLocationError(
          error.code === error.PERMISSION_DENIED
            ? 'Location permission was denied. Allow access or tap on the map to pick your location.'
            : error.code === error.TIMEOUT
              ? 'Location lookup timed out. Try again or tap on the map.'
              : 'Could not get GPS location. Tap on the map to set your pin.',
        );
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  };

  const sendHelpRequest = async () => {
    setRequestError('');
    if (!coordinates) {
      setRequestError('Get your current location or tap on the map before sending the request.');
      return;
    }
    if (!carPlate.trim()) {
      setRequestError('Select or enter the car license plate that needs assistance.');
      return;
    }
    setSending(true);
    try {
      const created = await adminApi<EmergencyDetail>('/emergency-requests', {
        method: 'POST',
        body: JSON.stringify({
          carLicencePlate: carPlate.trim(),
          problemType: API_PROBLEM_TYPES[problem?.id ?? ''] ?? 'Other',
          latitude: coordinates.latitude,
          longitude: coordinates.longitude,
          description: description.trim() || problem?.label || 'Tow truck requested',
        }),
      });
      window.dispatchEvent(new Event('csms:emergency-requests-changed'));
      setActiveRequest(created);
      setStep('tracking');
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : 'Could not send the help request.');
    } finally {
      setSending(false);
    }
  };

  const cancelRequest = async () => {
    if (!activeRequest) return;
    if (!window.confirm('Cancel this emergency request?')) return;
    setCancelling(true);
    setRequestError('');
    try {
      const updated = await adminApi<EmergencyDetail>(`/emergency-requests/${activeRequest.emergencyRequestId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cancelled by customer' }),
      });
      setActiveRequest(updated);
      window.dispatchEvent(new Event('csms:emergency-requests-changed'));
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : 'Could not cancel this request.');
    } finally {
      setCancelling(false);
    }
  };

  const statusSteps = [
    { id: 'requested', label: t.sosHelpRequested, detail: lang === 'ar' ? 'تم إرسال الطلب إلى سائقي أقرب فرع…' : 'Sent to nearest branch drivers…' },
    { id: 'assigned', label: t.sosDriverAccepted, detail: lang === 'ar' ? 'وافق سائق السطحة على طلبك' : 'A tow truck driver has accepted your request' },
    { id: 'ontheway', label: t.sosOnTheWay, detail: lang === 'ar' ? 'السطحة في طريقها إلى موقعك' : 'Tow truck is heading to your location' },
    { id: 'arrived', label: t.sosArrived, detail: lang === 'ar' ? 'وصل السائق إلى موقعك' : 'Driver has reached your location' },
    { id: 'completed', label: t.completed, detail: lang === 'ar' ? 'انتهت المساعدة الطارئة' : 'Emergency assistance finished' },
  ];

  if (step === 'tracking' && activeRequest) {
    const statusKey = normalizeStatus(activeRequest.status);
    const isCancelled = statusKey === 'cancelled';
    const isCompleted = statusKey === 'completed';
    const lastUpdatedAt = activeRequest.updatedAt ? Date.parse(activeRequest.updatedAt) : 0;
    const driverLocationIsFresh = Boolean(activeRequest.driverLocation && lastUpdatedAt && Date.now() - lastUpdatedAt <= 30000);
    const currentIdx = statusSteps.findIndex(s => s.id === (statusKey === 'confirmed' ? 'assigned' : statusKey));

    return (
      <div className="page-in p-4 sm:p-6 pb-6 max-w-2xl mx-auto">
        <div className="text-center mb-5">
          <h1 className="font-bold text-xl" style={{ color: 'var(--text)' }}>
            {isCancelled ? t.sosRequestCancelled : isCompleted ? t.sosAssistanceCompleted : t.sosLiveTracking}
          </h1>
          <p className="text-sm mt-1 font-mono" style={{ color: 'var(--text-3)' }}>
            Request #{activeRequest.emergencyRequestId} · {activeRequest.carLicencePlate}
            {activeRequest.branch?.branchName ? ` · ${lang === 'ar' ? 'أقرب فرع:' : 'Nearest branch:'} ${translateBranchName(activeRequest.branch.branchName, lang)}` : ''}
          </p>
        </div>

        <div className="mb-5">
          <RouteMap
            height={280}
            showTrackingLegend
            destination={{
              latitude: activeRequest.latitude,
              longitude: activeRequest.longitude,
              label: lang === 'ar' ? 'موقعك' : 'Your location',
            }}
            origin={
              activeRequest.driverLocation
                ? {
                    latitude: activeRequest.driverLocation.latitude,
                    longitude: activeRequest.driverLocation.longitude,
                    label: activeRequest.driver?.fullName ? `${lang === 'ar' ? 'السائق:' : 'Driver:'} ${activeRequest.driver.fullName}` : (lang === 'ar' ? 'سطحة' : 'Tow Truck'),
                  }
                : null
            }
            showTurnByTurn
            branch={
              activeRequest.branch?.latitude != null && activeRequest.branch?.longitude != null
                ? {
                    latitude: activeRequest.branch.latitude,
                    longitude: activeRequest.branch.longitude,
                    label: translateBranchName(activeRequest.branch.branchName, lang),
                  }
                : null
            }
          />
          {!isCompleted && !isCancelled && (
            <p className="text-xs mt-2" role="status" style={{ color: 'var(--text-3)' }}>
              {driverLocationIsFresh
                ? t.liveDriverOnMap
                : activeRequest.driverLocation
                  ? `${t.driverLastLocation}${lastUpdatedAt ? ` · ${lang === 'ar' ? 'آخر تحديث منذ' : 'updated'} ${Math.max(0, Math.floor((Date.now() - lastUpdatedAt) / 1000))} ${lang === 'ar' ? 'ثانية' : 'sec ago'}` : ''}.`
                  : activeRequest.driver
                    ? t.driverWaitingGps
                  : t.driverTrackingPending}
            </p>
          )}
        </div>

        {activeRequest.driver && (
          <div className="card mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs" style={{ color: 'var(--text-3)' }}>{t.assignedTowDriver}</div>
              <div className="font-semibold text-sm" style={{ color: 'var(--text)' }}>{activeRequest.driver.fullName}</div>
              {activeRequest.truck && (
                <div className="text-xs font-mono mt-0.5" style={{ color: 'var(--text-3)' }}>
                  {lang === 'ar' ? 'السيارة:' : 'Truck:'} {activeRequest.truck.truckCompany} {activeRequest.truck.truckModel} ({activeRequest.truck.licencePlate})
                </div>
              )}
              {activeRequest.etaMinutes != null && !isCompleted && !isCancelled && (
                <div className="text-xs mt-0.5" style={{ color: 'var(--primary)' }}>
                  {t.estimatedArrival}: {activeRequest.etaMinutes === 0 ? t.sosArrived : `~${activeRequest.etaMinutes} ${lang === 'ar' ? 'دقيقة' : 'min'}`}
                </div>
              )}
            </div>
            {activeRequest.driver.phoneNumber && (
              <a href={`tel:${activeRequest.driver.phoneNumber}`} className="btn btn-primary btn-sm">
                {t.callDriver} {activeRequest.driver.phoneNumber}
              </a>
            )}
          </div>
        )}

        <div className="card mb-4">
          <div className="space-y-4">
            {statusSteps.map((s, i) => {
              const done = !isCancelled && currentIdx >= i;
              const active = !isCancelled && currentIdx === i;
              return (
                <div key={s.id} className="flex items-center gap-4">
                  <div
                    className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0"
                    style={{
                      background: done ? (active && !isCompleted ? 'var(--sos)' : 'var(--s-completed-bg)') : 'var(--surface-2)',
                      color: done ? (active && !isCompleted ? '#fff' : 'var(--s-completed)') : 'var(--text-4)',
                      border: `2px solid ${done ? (active && !isCompleted ? 'var(--sos)' : 'var(--s-completed)') : 'var(--border)'}`,
                    }}
                  >
                    {done && (!active || isCompleted) ? '✓' : i + 1}
                  </div>
                  <div className="flex-1">
                    <div className="font-semibold text-sm" style={{ color: done ? 'var(--text)' : 'var(--text-4)' }}>{s.label}</div>
                    {active && <div className="text-xs mt-0.5" style={{ color: 'var(--text-3)' }}>{s.detail}</div>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {requestError && <p className="text-sm mb-3" style={{ color: 'var(--sos)' }} role="alert">{requestError}</p>}

        <div className="flex gap-3">
          {!isCompleted && !isCancelled ? (
            <button
              type="button"
              className="btn btn-sos btn-lg w-full"
              disabled={cancelling}
              onClick={() => void cancelRequest()}
            >
              {cancelling ? t.cancelling : t.cancelRequest}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-lg w-full"
              onClick={() => {
                setActiveRequest(null);
                setStep('pick');
              }}
            >
              {t.newEmergencyRequest}
            </button>
          )}
        </div>
      </div>
    );
  }

  if (step === 'location') {
    return (
      <div className="page-in p-4 sm:p-6 pb-6 max-w-xl mx-auto">
        <button onClick={() => setStep('pick')} className="btn btn-ghost btn-sm mb-4">← {t.back}</button>
        <h1 className="font-bold text-xl mb-2" style={{ color: 'var(--text)' }}>{t.confirmLocation}</h1>
        <p className="text-sm mb-4" style={{ color: 'var(--text-3)' }}>
          {t.problemLabel} <strong style={{ color: 'var(--text)' }}>{problem ? (lang === 'ar' ? problem.labelAr : problem.label) : ''}</strong> — {t.nearestBranchDrivers}
        </p>

        <div className="mb-4">
          <RouteMap
            height={240}
            destination={coordinates ? { ...coordinates, label: 'Your Location' } : null}
            onPickLocation={(latitude, longitude) => {
              setCoordinates({ latitude, longitude });
              setLocationState('ready');
              setLocationError('');
            }}
          />
          <p className="text-xs mt-1.5" style={{ color: 'var(--text-4)' }}>
            {t.mapAdjustPin}
          </p>
        </div>

        <div className="space-y-3">
          {cars.length > 0 ? (
            <Field label={t.selectYourCar}>
              <select className="inp" value={carPlate} onChange={e => setCarPlate(e.target.value)}>
                <option value="">{t.chooseCar}</option>
                {cars.map(car => {
                  const plate = car.licencesPlate ?? car.licencePlate ?? '';
                  return (
                    <option key={plate} value={plate}>
                      {car.carCompany} {car.model} · {plate}
                    </option>
                  );
                })}
              </select>
            </Field>
          ) : (
            <Field label={t.registeredPlate}>
              <input
                className="inp"
                value={carPlate}
                onChange={e => setCarPlate(e.target.value)}
                placeholder={lang === 'ar' ? 'أدخل رقم اللوحة المسجل في حسابك' : 'Enter the plate on your account'}
                maxLength={6}
              />
            </Field>
          )}

          <Field label={t.additionalNotes}>
            <input
              className="inp"
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder={lang === 'ar' ? 'معلم قريب أو شارع أو تفاصيل إضافية للسائق' : 'Landmark, lane, or extra details for the tow driver'}
            />
          </Field>
        </div>

        <div className="flex items-center justify-between gap-3 mt-3 mb-4">
          <p className="text-xs" style={{ color: locationError ? 'var(--sos)' : 'var(--text-3)' }} role="status">
            {locationError || (coordinates ? `${t.locationSelected} ${coordinates.latitude.toFixed(5)}, ${coordinates.longitude.toFixed(5)}` : t.allowGpsOrTap)}
          </p>
          <button
            type="button"
            onClick={getLocation}
            disabled={locationState === 'loading'}
            className="btn btn-secondary btn-sm flex-shrink-0"
          >
            {locationState === 'loading' ? t.locating : coordinates ? t.useMyGps : t.getGps}
          </button>
        </div>

        {requestError && <p className="text-sm mb-3" style={{ color: 'var(--sos)' }} role="alert">{requestError}</p>}

        <button
          onClick={() => void sendHelpRequest()}
          disabled={sending || locationState === 'loading'}
          className="btn btn-sos btn-xl w-full sos-pulse"
          style={{ fontSize: '18px', fontWeight: 800 }}
        >
          {sending ? t.requestSent : t.requestTowTruck}
        </button>
      </div>
    );
  }

  return (
    <div className="page-in p-4 sm:p-6 pb-6 max-w-xl mx-auto">
      <div className="text-center mb-6">
        <h1 className="font-bold text-2xl" style={{ color: 'var(--text)' }}>{t.emergencyAssistance}</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--text-3)' }}>{t.sosSelectProblem}</p>
      </div>
      <div className="grid grid-cols-2 gap-3 mb-6">
        {SOS_PROBLEM_TYPES.map(p => (
          <button
            key={p.id}
            onClick={() => {
              setProblem(p);
              setStep('location');
              if (!coordinates) getLocation();
            }}
            className="card card-hover text-left flex flex-col gap-2 transition-all active:scale-95"
            style={{ minHeight: 96, cursor: 'pointer', borderWidth: '2px' }}
            aria-label={lang === 'ar' ? p.labelAr : p.label}
          >
            <span className="text-3xl">{p.icon}</span>
            <div>
              <div className="font-bold text-sm" style={{ color: 'var(--text)' }}>{lang === 'ar' ? p.labelAr : p.label}</div>
              <div className="text-xs mt-0.5" style={{ color: 'var(--text-3)' }}>{lang === 'ar' ? p.descAr : p.desc}</div>
            </div>
          </button>
        ))}
      </div>
      <div className="card text-center" style={{ background: 'var(--sos-light)' }}>
        <p className="text-sm font-semibold" style={{ color: 'var(--sos)' }}>{t.sosHotline}</p>
        <a href="tel:+201001234567" className="text-xl font-bold font-mono block mt-1" style={{ color: 'var(--sos)' }}>+20 100 123 4567</a>
      </div>
    </div>
  );
}
