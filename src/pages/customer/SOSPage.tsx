import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Field } from '../../components/ui/Field';
import { RouteMap } from '../../components/maps/RouteMap';
import { SOS_PROBLEM_TYPES } from '../../data/mock-data';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../i18n/useT';
import { translateBranchName } from '../../i18n/translations';
import { adminApi, unwrapList } from '../../utils/adminApi';

type Coordinates = { latitude: number; longitude: number; accuracy?: number };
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
  driverLocationUpdatedAt?: string | null;
};

const API_PROBLEM_TYPES: Record<string, string> = {
  breakdown: 'EngineFailure',
  'flat-tire': 'FlatTire',
  accident: 'Accident',
  fuel: 'OutOfFuel',
  'locked-out': 'LockedOut',
  towing: 'Other',
};

const ACTIVE_STATUSES = ['requested', 'assigned', 'confirmed', 'ontheway', 'arrived', 'tobranch', 'arrivedtobranch'];
const TRACKING_STATUSES = ['assigned', 'confirmed', 'ontheway', 'arrived'];
const ACTIVE_EMERGENCY_STORAGE_KEY = 'csms.activeEmergencyRequestId';
const MAX_ACCEPTED_GPS_ACCURACY_METERS = 50;
const CACHED_DRIVER_LOCATION_MAX_AGE_MS = 5 * 60 * 1000;

function restoreDriverLocation(request: EmergencyDetail): EmergencyDetail {
  if (!TRACKING_STATUSES.includes(normalizeStatus(request.status))) return request;

  const cacheKey = `csms.emergency.${request.emergencyRequestId}.driverLocation`;
  if (request.driverLocation) {
    const updatedAt = request.updatedAt ?? new Date().toISOString();
    try {
      localStorage.setItem(cacheKey, JSON.stringify({ location: request.driverLocation, updatedAt }));
    } catch {
      // Keep the live map usable if browser storage is unavailable.
    }
    return { ...request, driverLocationUpdatedAt: updatedAt };
  }

  try {
    const cached = JSON.parse(localStorage.getItem(cacheKey) ?? 'null') as {
      location?: { latitude?: number; longitude?: number };
      updatedAt?: string;
    } | null;
    const age = cached?.updatedAt ? Date.now() - Date.parse(cached.updatedAt) : Number.POSITIVE_INFINITY;
    if (
      cached?.location && Number.isFinite(cached.location.latitude) && Number.isFinite(cached.location.longitude) &&
      age >= 0 && age <= CACHED_DRIVER_LOCATION_MAX_AGE_MS
    ) {
      return {
        ...request,
        driverLocation: {
          latitude: cached.location.latitude!,
          longitude: cached.location.longitude!,
        },
        driverLocationUpdatedAt: cached.updatedAt,
      };
    }
  } catch {
    // Ignore invalid or unavailable cached coordinates.
  }
  return request;
}

function normalizeStatus(status?: string): string {
  return (status ?? 'requested').replace(/[^a-z]/gi, '').toLowerCase();
}

function normalizePlate(plate?: string): string {
  return (plate ?? '').trim().replace(/\s+/g, '').toUpperCase();
}

export default function SOSPage() {
  const { lang } = useTheme();
  const t = useT();
  const [searchParams] = useSearchParams();
  const requestedEmergencyId = Number(searchParams.get('requestId')) || null;
  const [step, setStep] = useState<'pick' | 'location' | 'tracking'>('pick');
  const [problem, setProblem] = useState<typeof SOS_PROBLEM_TYPES[0] | null>(null);
  const [cars, setCars] = useState<CustomerCar[]>([]);
  const [carsLoaded, setCarsLoaded] = useState(false);
  const [openEmergencyCarPlates, setOpenEmergencyCarPlates] = useState<Set<string>>(() => new Set());
  const [carPlate, setCarPlate] = useState('');
  const [description, setDescription] = useState('');
  const [coordinates, setCoordinates] = useState<Coordinates | null>(null);
  const [locationState, setLocationState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [locationError, setLocationError] = useState('');
  const [requestError, setRequestError] = useState('');
  const [sending, setSending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [activeRequest, setActiveRequest] = useState<EmergencyDetail | null>(null);
  const locationWatchRef = useRef<number | null>(null);
  const locationTimeoutRef = useRef<number | null>(null);
  const locationGenerationRef = useRef(0);

  const syncOpenEmergencyCar = useCallback((request: EmergencyDetail) => {
    const plate = normalizePlate(request.carLicencePlate);
    if (!plate) return;
    setOpenEmergencyCarPlates(current => {
      const next = new Set(current);
      if (ACTIVE_STATUSES.includes(normalizeStatus(request.status))) next.add(plate);
      else next.delete(plate);
      return next;
    });
  }, []);

  const stopLocationWatch = useCallback(() => {
    locationGenerationRef.current += 1;
    if (locationWatchRef.current !== null) {
      navigator.geolocation?.clearWatch(locationWatchRef.current);
      locationWatchRef.current = null;
    }
    if (locationTimeoutRef.current !== null) {
      window.clearTimeout(locationTimeoutRef.current);
      locationTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => () => stopLocationWatch(), [stopLocationWatch]);

  const loadCarsAndActiveRequest = useCallback(async () => {
    // Restore the SOS map independently from the slower car list request.
    void adminApi('/cars?page=1&pageSize=50').then(carsResult => {
      const carList = unwrapList<CustomerCar>(carsResult);
      setCars(carList);
      setCarsLoaded(true);
      if (carList.length > 0) {
        const firstPlate = carList[0].licencesPlate ?? carList[0].licencePlate ?? '';
        setCarPlate(current => current || firstPlate);
      }
    }).catch(() => setCarsLoaded(true));

    const activeRequestsPromise = adminApi('/emergency-requests?page=1&pageSize=100')
      .then(result => unwrapList<EmergencyDetail>(result))
      .catch(() => [] as EmergencyDetail[]);
    void activeRequestsPromise.then(requests => {
      setOpenEmergencyCarPlates(new Set(
        requests
          .filter(request => ACTIVE_STATUSES.includes(normalizeStatus(request.status)))
          .map(request => normalizePlate(request.carLicencePlate))
          .filter(Boolean),
      ));
    });

    try {
      const savedRequestId = Number(sessionStorage.getItem(ACTIVE_EMERGENCY_STORAGE_KEY)) || null;
      const requestIdToRestore = requestedEmergencyId ?? savedRequestId;
      if (requestIdToRestore) {
        try {
          const requested = await adminApi<EmergencyDetail>(`/emergency-requests/${requestIdToRestore}`);
          if (requested?.emergencyRequestId) {
            syncOpenEmergencyCar(requested);
            setActiveRequest(restoreDriverLocation(requested));
            setCoordinates({ latitude: requested.latitude, longitude: requested.longitude });
            sessionStorage.setItem(ACTIVE_EMERGENCY_STORAGE_KEY, String(requested.emergencyRequestId));
            setStep('tracking');
            return;
          }
        } catch {
          // Fall back to the latest active request if the saved request is unavailable.
          if (!requestedEmergencyId && savedRequestId) {
            sessionStorage.removeItem(ACTIVE_EMERGENCY_STORAGE_KEY);
          }
        }
      }

      const requests = await activeRequestsPromise;
      const ongoing = requests.find(r => ACTIVE_STATUSES.includes(normalizeStatus(r.status)));
      if (ongoing) {
        let restored = ongoing;
        try {
          // Use the detail endpoint to restore the persisted customer pin and
          // latest driver GPS, rather than a possibly older list snapshot.
          restored = await adminApi<EmergencyDetail>(`/emergency-requests/${ongoing.emergencyRequestId}`);
        } catch {
          // The list response still contains the saved customer coordinates.
        }
        syncOpenEmergencyCar(restored);
        setActiveRequest(restoreDriverLocation(restored));
        setCoordinates({ latitude: restored.latitude, longitude: restored.longitude });
        sessionStorage.setItem(ACTIVE_EMERGENCY_STORAGE_KEY, String(restored.emergencyRequestId));
        setStep('tracking');
      }
    } catch {
      // Keep the current screen usable if the request service is temporarily unavailable.
    }
  }, [requestedEmergencyId, syncOpenEmergencyCar]);

  useEffect(() => {
    void loadCarsAndActiveRequest();
  }, [loadCarsAndActiveRequest]);

  // Listen to real-time SignalR updates + fallback polling while tracking
  useEffect(() => {
    if (!activeRequest) return;

    const onUpdated = (event: Event) => {
      const payload = (event as CustomEvent<EmergencyDetail>).detail;
      if (!payload || payload.emergencyRequestId !== activeRequest.emergencyRequestId) return;
      syncOpenEmergencyCar(payload);
      setActiveRequest(restoreDriverLocation(payload));
    };

    const refresh = async () => {
      try {
        const latest = await adminApi<EmergencyDetail>(`/emergency-requests/${activeRequest.emergencyRequestId}`);
        if (latest?.emergencyRequestId) {
          syncOpenEmergencyCar(latest);
          setActiveRequest(restoreDriverLocation(latest));
        }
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
  }, [activeRequest?.emergencyRequestId, activeRequest?.status, syncOpenEmergencyCar]);

  const getLocation = useCallback(() => {
    stopLocationWatch();
    setLocationError('');
    setLocationState('loading');
    if (!navigator.geolocation) {
      setLocationState('error');
      setLocationError('Location is not supported by this browser. Tap on the map to set your location.');
      return;
    }
    let bestFix: { latitude: number; longitude: number; accuracy: number } | null = null;
    const generation = locationGenerationRef.current;
    const considerFix = (coords: GeolocationCoordinates) => {
      if (generation !== locationGenerationRef.current) return;
      if (!bestFix || coords.accuracy < bestFix.accuracy) {
        bestFix = { latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy };
        // Put the current estimate on the map immediately; the high-accuracy
        // watcher below can refine it without leaving the map blank.
        setCoordinates({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy });
      }
      setLocationState('ready');
      setRequestError('');
      setLocationError(coords.accuracy <= MAX_ACCEPTED_GPS_ACCURACY_METERS
        ? ''
        : lang === 'ar'
          ? `موقع تقريبي بدقة ±${Math.round(bestFix.accuracy)} م. حرّك العلامة إلى موقعك الدقيق إذا لزم الأمر.`
          : `Using browser location with ±${Math.round(bestFix.accuracy)} m accuracy. Adjust the pin if needed.`);
      if (coords.accuracy <= MAX_ACCEPTED_GPS_ACCURACY_METERS) stopLocationWatch();
    };
    const finishWithBestFix = () => {
      if (generation !== locationGenerationRef.current) return;
      if (bestFix) {
        setCoordinates({ latitude: bestFix.latitude, longitude: bestFix.longitude, accuracy: bestFix.accuracy });
        setLocationState('ready');
        setLocationError(lang === 'ar'
          ? `موقع تقريبي بدقة ±${Math.round(bestFix.accuracy)} م. حرّك العلامة إلى موقعك الدقيق إذا لزم الأمر.`
          : `Using browser location with ±${Math.round(bestFix.accuracy)} m accuracy. Adjust the pin if needed.`);
      } else {
        setLocationState('error');
        setLocationError('Could not get a GPS fix. Check device location services or tap your exact location on the map.');
      }
      stopLocationWatch();
    };

    const watchId = navigator.geolocation.watchPosition(
      ({ coords }) => {
        considerFix(coords);
      },
      error => {
        if (generation !== locationGenerationRef.current) return;
        if (bestFix) {
          finishWithBestFix();
          return;
        }
        setLocationState('error');
        setLocationError(
          error.code === error.PERMISSION_DENIED
            ? 'Location permission was denied. Allow access or tap the map to choose your location.'
            : error.code === error.TIMEOUT
              ? 'GPS lookup timed out. Try again or tap your location on the map.'
              : 'Could not get a GPS fix. Check device location services or tap the map.',
        );
        // Keep this generation alive: the lower-accuracy one-shot request below
        // can still succeed on desktop even when the high-accuracy watch fails.
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
    locationWatchRef.current = watchId;
    locationTimeoutRef.current = window.setTimeout(finishWithBestFix, 30000);

    // Browsers often have a recent network/cached position before the GPS chip
    // produces a high-accuracy fix. Use it to place the pin quickly while the
    // live watcher continues looking for a more precise reading.
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => considerFix(coords),
      () => undefined,
      { enableHighAccuracy: false, timeout: 2500, maximumAge: 60000 },
    );
  }, [lang, stopLocationWatch]);

  useEffect(() => {
    if (step === 'location') {
      getLocation();
    } else {
      stopLocationWatch();
    }
  }, [step, getLocation, stopLocationWatch]);

  const sendHelpRequest = async () => {
    setRequestError('');
    if (!coordinates || locationState !== 'ready') {
      setRequestError(lang === 'ar'
        ? 'حدّد موقعك عبر GPS أو اضغط على موقعك في الخريطة قبل إرسال الطلب.'
        : 'Get your location or choose your position on the map before sending the request.');
      return;
    }
    if (!carPlate.trim()) {
      setRequestError('Select or enter the car license plate that needs assistance.');
      return;
    }
    if (openEmergencyCarPlates.has(normalizePlate(carPlate))) {
      setRequestError(t.sosCarHasOpenRequest);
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
      syncOpenEmergencyCar(created);
      setActiveRequest(created);
      sessionStorage.setItem(ACTIVE_EMERGENCY_STORAGE_KEY, String(created.emergencyRequestId));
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
      syncOpenEmergencyCar(updated);
      setActiveRequest(updated);
      window.dispatchEvent(new Event('csms:emergency-requests-changed'));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not cancel this request.';
      setRequestError(/cannot cancel.*after.*arriv/i.test(message) ? t.sosCancelUnavailableAfterArrival : message);
    } finally {
      setCancelling(false);
    }
  };

  const statusSteps = [
    { id: 'requested', label: t.sosHelpRequested, detail: lang === 'ar' ? 'تم إرسال الطلب إلى سائقي أقرب فرع…' : 'Sent to nearest branch drivers…' },
    { id: 'assigned', label: t.sosDriverAccepted, detail: lang === 'ar' ? 'وافق سائق السطحة على طلبك' : 'A tow truck driver has accepted your request' },
    { id: 'ontheway', label: t.sosOnTheWay, detail: lang === 'ar' ? 'السطحة في طريقها إلى موقعك' : 'Tow truck is heading to your location' },
    { id: 'arrived', label: t.sosArrived, detail: lang === 'ar' ? 'وصل السائق إلى موقعك' : 'Driver has reached your location' },
    { id: 'arrivedtobranch', label: lang === 'ar' ? 'وصلت السيارة إلى الفرع' : 'Car delivered to branch', detail: lang === 'ar' ? 'اكتملت مهمة السحب. ستُغلق حالة الطوارئ بعد انتهاء خدمة السيارة.' : 'Tow job is complete. The emergency will close when the car service is finished.' },
    { id: 'completed', label: t.completed, detail: lang === 'ar' ? 'انتهت المساعدة الطارئة' : 'Emergency assistance finished' },
  ];

  if (step === 'tracking' && activeRequest) {
    const statusKey = normalizeStatus(activeRequest.status);
    const isCancelled = statusKey === 'cancelled';
    const isCompleted = statusKey === 'completed';
    const isOpenRequest = !isCompleted && !isCancelled;
    const driverHasArrived = ['arrived', 'tobranch', 'arrivedtobranch'].includes(statusKey);
    const customerCanCancel = isOpenRequest && !driverHasArrived;
    const lastUpdatedAt = activeRequest.driverLocationUpdatedAt || activeRequest.updatedAt
      ? Date.parse(activeRequest.driverLocationUpdatedAt || activeRequest.updatedAt || '')
      : 0;
    const driverLocationIsFresh = Boolean(activeRequest.driverLocation && lastUpdatedAt && Date.now() - lastUpdatedAt <= 30000);
    const currentIdx = statusSteps.findIndex(s => s.id === (statusKey === 'confirmed' ? 'assigned' : statusKey));
    const hasAnotherAvailableCar = cars.some(car => {
      const plate = car.licencesPlate ?? car.licencePlate ?? '';
      return Boolean(plate) && !openEmergencyCarPlates.has(normalizePlate(plate));
    });
    const canStartAnotherRequest = !carsLoaded || cars.length === 0 || hasAnotherAvailableCar;
    const startNewRequest = () => {
      if (isCompleted || isCancelled) {
        setActiveRequest(null);
        sessionStorage.removeItem(ACTIVE_EMERGENCY_STORAGE_KEY);
      }
      const availableCar = cars.find(car => {
        const plate = car.licencesPlate ?? car.licencePlate ?? '';
        return Boolean(plate) && !openEmergencyCarPlates.has(normalizePlate(plate));
      });
      if (availableCar) setCarPlate(availableCar.licencesPlate ?? availableCar.licencePlate ?? '');
      setProblem(null);
      setDescription('');
      setRequestError('');
      setStep('pick');
    };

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
            followOrigin={!isCompleted && !isCancelled}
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

        <div className="flex flex-col gap-2 sm:flex-row">
          {customerCanCancel && (
            <button
              type="button"
              className="btn btn-sos btn-lg w-full sm:flex-1"
              disabled={cancelling}
              onClick={() => void cancelRequest()}
            >
              {cancelling ? t.cancelling : t.cancelRequest}
            </button>
          )}
          <button
            type="button"
            className={`btn ${isOpenRequest ? 'btn-secondary' : 'btn-primary'} btn-lg w-full sm:flex-1`}
            disabled={!canStartAnotherRequest}
            onClick={startNewRequest}
          >
            {isOpenRequest ? t.sosNewRequestForAnotherCar : t.newEmergencyRequest}
          </button>
        </div>
        {driverHasArrived && (
          <p className="text-xs mt-2" role="status" style={{ color: 'var(--text-3)' }}>{t.sosCancelUnavailableAfterArrival}</p>
        )}
        {isOpenRequest && carsLoaded && cars.length > 0 && !hasAnotherAvailableCar && (
          <p className="text-xs mt-2" role="status" style={{ color: 'var(--text-3)' }}>{t.sosNoOtherCarAvailable}</p>
        )}
      </div>
    );
  }

  if (step === 'location') {
    const currentLocationLabel = coordinates?.accuracy && coordinates.accuracy > MAX_ACCEPTED_GPS_ACCURACY_METERS
      ? lang === 'ar'
        ? `تقدير GPS ±${Math.round(coordinates.accuracy)} م`
        : `GPS estimate ±${Math.round(coordinates.accuracy)} m`
      : lang === 'ar' ? 'موقعك الحالي' : 'Your current location';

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
            draggableDestination
            showDestinationLabel={Boolean(coordinates)}
            accuracyRadiusMeters={coordinates?.accuracy}
            destination={coordinates ? { ...coordinates, label: currentLocationLabel } : null}
            onPickLocation={(latitude, longitude) => {
              stopLocationWatch();
              setCoordinates({ latitude, longitude });
              setLocationState('ready');
              setLocationError('');
              setRequestError('');
            }}
          />
          <p className="text-xs mt-1.5" style={{ color: 'var(--text-4)' }}>
            {lang === 'ar' ? 'اسحب علامة C إلى موقعك الدقيق أو اضغط على الموقع في الخريطة.' : 'Drag the C pin to your exact location, or tap the map to place it.'}
          </p>
        </div>

        <div className="space-y-3">
          {cars.length > 0 ? (
            <Field label={t.selectYourCar}>
              <select className="inp" value={carPlate} onChange={e => setCarPlate(e.target.value)}>
                <option value="">{t.chooseCar}</option>
                {cars.map(car => {
                  const plate = car.licencesPlate ?? car.licencePlate ?? '';
                  const hasOpenRequest = openEmergencyCarPlates.has(normalizePlate(plate));
                  return (
                    <option key={plate} value={plate} disabled={hasOpenRequest}>
                      {car.carCompany} {car.model} · {plate}{hasOpenRequest ? ` — ${t.sosCarHasOpenRequest}` : ''}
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
          <p className="text-xs" style={{ color: locationState === 'error' ? 'var(--sos)' : 'var(--text-3)' }} role="status">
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
