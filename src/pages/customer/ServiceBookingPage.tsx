import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../../components/ui/Icon';
import { CustomSelect } from '../../components/ui/CustomSelect';
import { Modal } from '../../components/ui/Modal';
import { adminApi, unwrapList } from '../../utils/adminApi';
import { ROUTES } from '../../routes/paths';

type CustomerCar = { licencePlate: string; carCompany: string; model: string; manufactureDate: string; currentKm: number; color: string };
type Branch = { branchId: number; name: string; location: string; openTime?: string; closeTime?: string };
type StockProduct = { productId: number; name: string; price: number; quantity: number; warrantyMonths?: number };
type KmServiceSchedule = { serviceByKmId: number; kilometerInterval: number; description: string; price?: number; products?: Array<{ productId: number; name: string; price?: number }> };
type BookingResult = { visitId: number; bookingReference: string; carLicencePlate: string; branchId: number; serviceDate: string; status: string };
type Step = 1 | 2 | 3;

const apiError = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;
const localToday = () => {
  const now = new Date();
  return String(now.getFullYear()) + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
};
const isBranchClosed = (date: Date) => date.getDay() === 5 || date.getDay() === 6;
const nextBranchOpenDay = (date: Date) => {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  while (isBranchClosed(next)) next.setDate(next.getDate() + 1);
  return next;
};
const isAfterBranchCloseToday = (closeTime?: string) => {
  if (!closeTime) return false;
  const now = new Date();
  const cutoff = closeTime.slice(0, 5);
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}` >= cutoff;
};

export default function ServiceBookingPage() {
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>(1);
  const [cars, setCars] = useState<CustomerCar[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchProducts, setBranchProducts] = useState<StockProduct[]>([]);
  const [kmSchedules, setKmSchedules] = useState<KmServiceSchedule[]>([]);
  const [selectedCar, setSelectedCar] = useState<string | null>(null);
  const [selectedKmScheduleId, setSelectedKmScheduleId] = useState<number | null>(null);
  const [selectedProductIds, setSelectedProductIds] = useState<number[]>([]);
  const [showProductPicker, setShowProductPicker] = useState(false);
  const [selectedBranch, setSelectedBranch] = useState<number | null>(null);
  const [date, setDate] = useState('');
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [booking, setBooking] = useState<BookingResult | null>(null);
  const [loadingPage, setLoadingPage] = useState(true);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const branchRequestId = useRef(0);

  const loadPage = useCallback(async () => {
    setLoadingPage(true); setError('');
    try {
      const results = await Promise.all([adminApi('/cars?page=1&pageSize=100'), adminApi('/branches?page=1&pageSize=100'), adminApi('/service-schedules')]);
      setCars(unwrapList<CustomerCar>(results[0]));
      setBranches(unwrapList<Branch>(results[1]));
      setKmSchedules(unwrapList<KmServiceSchedule>(results[2]));
    } catch (cause) {
      setError(apiError(cause, 'Could not load your cars and service branches.'));
    } finally { setLoadingPage(false); }
  }, []);
  useEffect(() => { void loadPage(); }, [loadPage]);

  const car = cars.find(item => item.licencePlate === selectedCar) ?? null;
  const selectedKmSchedule = kmSchedules.find(item => item.serviceByKmId === selectedKmScheduleId) ?? null;
  const kmScheduleProductIds = new Set((selectedKmSchedule?.products ?? []).map(product => product.productId));
  const eligibleKmSchedules = car
    ? kmSchedules.filter(item => item.kilometerInterval >= car.currentKm).sort((a, b) => a.kilometerInterval - b.kilometerInterval)
    : [];
  const availableBranchProducts = branchProducts.filter(item => item.quantity > 0);
  const selectedProducts = availableBranchProducts.filter(item => selectedProductIds.includes(item.productId));
  const productsTotal = selectedProducts.reduce((total, item) => total + item.price, 0);
  const branch = branches.find(item => item.branchId === selectedBranch) ?? null;
  const today = useMemo(localToday, []);
  const todayClosedForBooking = isAfterBranchCloseToday(branch?.closeTime);
  const calendarCells = useMemo(() => {
    const firstWeekday = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1).getDay();
    const dayCount = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 0).getDate();
    return [...Array.from({ length: firstWeekday }, () => null), ...Array.from({ length: dayCount }, (_, index) => index + 1)];
  }, [calendarMonth]);
  const formatDateKey = (year: number, month: number, day: number) => `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const displayDate = date ? new Intl.DateTimeFormat(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(`${date}T00:00:00`)) : '';

  const chooseBranch = async (branchId: number) => {
    const requestId = ++branchRequestId.current;
    setSelectedBranch(branchId); setSelectedProductIds([]); setBranchProducts([]); setError('');
    if (!branchId) { setLoadingProducts(false); return; }
    setLoadingProducts(true);
    try {
      const detail = await adminApi<any>('/branches/' + branchId);
      const products = detail?.products ?? detail?.Products ?? [];
      if (requestId === branchRequestId.current) setBranchProducts(products);
    } catch (cause) { if (requestId === branchRequestId.current) setError(apiError(cause, 'Could not load products available at this branch.')); }
    finally { if (requestId === branchRequestId.current) setLoadingProducts(false); }
  };

  useEffect(() => {
    const scheduleProductIds = (selectedKmSchedule?.products ?? []).map(product => product.productId);
    const availableIds = branchProducts.filter(product => product.quantity > 0 && scheduleProductIds.includes(product.productId)).map(product => product.productId);
    setSelectedProductIds(availableIds);
  }, [selectedKmSchedule, branchProducts]);

  const confirm = async () => {
    if (!car || selectedProducts.length === 0 || !branch || !date) return;
    setSubmitting(true); setError('');
    try {
      const result = await adminApi<BookingResult>('/bookings', {
        method: 'POST',
        body: JSON.stringify({
          carLicencePlate: car.licencePlate,
          serviceProductIds: selectedProducts.map(item => item.productId),
          branchId: branch.branchId,
          serviceDate: date,
        }),
      });
      setBooking(result); setStep(3);
    } catch (cause) { setError(apiError(cause, 'Could not create the booking.')); }
    finally { setSubmitting(false); }
  };

  const reset = () => {
    setBooking(null); setStep(1); setSelectedCar(null); setSelectedProductIds([]); setSelectedBranch(null);
    setBranchProducts([]); setDate(''); setError('');
  };

  if (booking) return (
    <div className="page-in p-6 flex flex-col items-center justify-center min-h-[60vh] text-center">
      <div className="w-20 h-20 rounded-full flex items-center justify-center mb-5" style={{ background: 'var(--s-completed-bg)', color: 'var(--s-completed)' }}><Icon name="check" size={36} /></div>
      <h2 className="font-bold text-2xl mb-2" style={{ color: 'var(--text)' }}>Booking Confirmed</h2>
      <p className="mb-1" style={{ color: 'var(--text-3)' }}>{selectedProducts.map(item => item.name).join(', ')} for {car?.carCompany} {car?.model}</p>
      <p className="mb-1" style={{ color: 'var(--text-3)' }}>{branch?.name}</p>
      <p className="font-mono text-sm mb-4" style={{ color: 'var(--text-3)' }}>{booking.serviceDate}</p>
      <div className="card mb-5"><span className="font-mono text-sm" style={{ color: 'var(--primary)' }}>Booking reference: <strong>{booking.bookingReference}</strong></span><div className="text-xs mt-1" style={{ color: 'var(--text-3)' }}>Visit #{booking.visitId} · {booking.status}</div></div>
      <div className="flex flex-wrap justify-center gap-3"><button onClick={reset} className="btn btn-secondary">Book Another</button><button onClick={() => navigate(ROUTES.customer.visits)} className="btn btn-primary">View Visits</button></div>
    </div>
  );

  const steps = ['Select Car', 'Service & Date', 'Review'];
  return (
    <div className="page-in p-4 sm:p-6 pb-6 max-w-2xl mx-auto">
      <h1 className="font-bold text-xl mb-5" style={{ color: 'var(--text)' }}>Book a Service</h1>
      {error && <div className="card mb-4 text-sm" role="alert" style={{ color: 'var(--sos)' }}>{error}</div>}
      {loadingPage ? <div className="card text-sm" style={{ color: 'var(--text-3)' }}>Loading your cars and branches…</div> : cars.length === 0 ? (
        <div className="card text-center py-8"><div className="flex justify-center mb-3" style={{ color: 'var(--primary)' }}><Icon name="car" size={30} /></div><h2 className="font-semibold" style={{ color: 'var(--text)' }}>Add a car to get started</h2><p className="text-sm mt-1 mb-4" style={{ color: 'var(--text-3)' }}>Bookings are linked to one of your customer cars.</p><button className="btn btn-primary" onClick={() => navigate(ROUTES.customer.profile)}>Go to Profile</button></div>
      ) : (
        <>
          <div className="mb-6"><div className="step-bar">{steps.map((label, index) => <div key={label} className="flex items-center flex-1"><div className={'step-dot ' + (index + 1 < step ? 'done' : index + 1 === step ? 'active' : '')}>{index + 1 < step ? '✓' : index + 1}</div>{index < steps.length - 1 && <div className={'step-line ' + (index + 1 < step ? 'done' : '')} />}</div>)}</div><div className="flex justify-between mt-1.5 text-xs" style={{ color: 'var(--text-3)' }}>{steps.map(label => <span key={label}>{label}</span>)}</div></div>

          {step === 1 && <div className="space-y-3">
            <div className="flex items-center justify-between gap-3 mb-4">
              <h2 className="font-semibold text-base" style={{ color: 'var(--text)' }}>Which of your cars needs service?</h2>
              {selectedCar && <button type="button" className="btn btn-ghost btn-sm flex items-center gap-1.5" onClick={() => setSelectedCar(null)} aria-label="Clear selected car">
                <Icon name="close" size={15} /> Clear selection
              </button>}
            </div>
            {cars.map(item => <button key={item.licencePlate} onClick={() => { setSelectedCar(item.licencePlate); setSelectedKmScheduleId(null); setSelectedProductIds([]); }} aria-pressed={selectedCar === item.licencePlate} className="w-full card card-hover flex items-center gap-4 text-left" style={{ borderColor: selectedCar === item.licencePlate ? 'var(--primary)' : undefined, borderWidth: selectedCar === item.licencePlate ? 2 : undefined }}><div className="w-14 h-14 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}><Icon name="car" size={28} /></div><div className="flex-1"><div className="font-semibold" style={{ color: 'var(--text)' }}>{item.carCompany} {item.model}</div><div className="text-sm font-mono mt-0.5" style={{ color: 'var(--text-3)' }}>{item.licencePlate}</div><div className="text-xs mt-0.5" style={{ color: 'var(--text-4)' }}>{item.currentKm.toLocaleString()} km · {item.color}</div></div>{selectedCar === item.licencePlate && <Icon name="check" size={22} />}</button>)}
            <button onClick={() => setStep(2)} disabled={!selectedCar} className="btn btn-primary btn-lg w-full mt-2">Next →</button>
          </div>}

          {step === 2 && <div className="space-y-5"><h2 className="font-semibold text-base" style={{ color: 'var(--text)' }}>Choose branch, service & date</h2>
            <div>
              <span className="block text-sm font-medium mb-2" style={{ color: 'var(--text-2)' }}>Branch</span>
              <CustomSelect
                value={selectedBranch ? String(selectedBranch) : ''}
                onChange={value => void chooseBranch(Number(value))}
                placeholder="Select a branch…"
                options={branches.map(item => ({
                  value: String(item.branchId),
                  label: item.name,
                  sublabel: item.location,
                }))}
              />
              {branch && <div className="mt-2 rounded-xl border px-3.5 py-3 flex items-start gap-3" style={{ background: 'color-mix(in srgb, var(--surface) 72%, transparent)', borderColor: 'var(--border)' }}>
                <span className="mt-0.5" style={{ color: 'var(--primary)' }}><Icon name="calendar" size={17} /></span>
                <div className="min-w-0">
                  <div className="text-xs font-semibold" style={{ color: 'var(--text-2)' }}>Branch hours</div>
                  <div className="text-sm mt-0.5" style={{ color: 'var(--text)' }}>{branch.openTime && branch.closeTime ? `${branch.openTime.slice(0, 5)} – ${branch.closeTime.slice(0, 5)}` : 'Hours unavailable'}</div>
                  <div className="text-xs mt-0.5" style={{ color: 'var(--text-3)' }}>Closed Fridays and Saturdays{todayClosedForBooking ? ' · Booking for today has closed' : ''}</div>
                </div>
              </div>}
            </div>
            <section className="space-y-2" aria-labelledby="km-service-heading">
              <div>
                <h3 id="km-service-heading" className="text-sm font-medium" style={{ color: 'var(--text-2)' }}>Mileage-based service <span className="font-normal" style={{ color: 'var(--text-4)' }}>(optional)</span></h3>
                <p className="text-xs mt-1" style={{ color: 'var(--text-4)' }}>{car ? `Only services at or above this car’s current ${car.currentKm.toLocaleString()} km are shown. A selected schedule includes its products automatically.` : 'Select a car to see mileage-based services.'}</p>
              </div>
              {eligibleKmSchedules.length === 0 ? <p className="text-sm" style={{ color: 'var(--text-3)' }}>{kmSchedules.length === 0 ? 'No mileage-based services are configured.' : car ? `No mileage-based service is due at or above ${car.currentKm.toLocaleString()} km.` : 'Select a car to see eligible mileage-based services.'}</p> : <div className="grid gap-2 sm:grid-cols-2">
                {eligibleKmSchedules.map(schedule => {
                  const selected = selectedKmScheduleId === schedule.serviceByKmId;
                  const products = schedule.products ?? [];
                  return <button key={schedule.serviceByKmId} type="button" aria-pressed={selected} onClick={() => setSelectedKmScheduleId(selected ? null : schedule.serviceByKmId)} className="card text-left transition-colors" style={{ padding: '12px', borderColor: selected ? 'var(--primary)' : 'var(--border)', background: selected ? 'var(--primary-light)' : undefined }}>
                    <span className="flex items-center justify-between gap-2"><span className="font-semibold text-sm" style={{ color: 'var(--text)' }}>{schedule.kilometerInterval.toLocaleString()} km service</span>{selected && <Icon name="check" size={18} />}</span>
                    <span className="block text-xs mt-1" style={{ color: 'var(--text-3)' }}>{schedule.description}</span>
                    <span className="block text-xs font-semibold mt-2" style={{ color: 'var(--primary)' }}>Price · EGP {(schedule.price ?? products.reduce((total, product) => total + (product.price ?? 0), 0)).toLocaleString()}</span>
                    {products.length > 0 && <span className="flex flex-wrap gap-1.5 mt-2">{products.map(product => {
                      const inStock = branchProducts.some(stock => stock.productId === product.productId && stock.quantity > 0);
                      const checked = selectedBranch && !loadingProducts;
                      return <span key={product.productId} className="inline-flex rounded-full border px-2 py-1 text-[11px]" style={{ color: !checked ? 'var(--text-3)' : inStock ? 'var(--s-completed)' : 'var(--sos)', borderColor: !checked ? 'var(--border)' : inStock ? 'var(--s-completed)' : 'var(--sos)', background: !checked ? 'var(--surface-2)' : inStock ? 'var(--s-completed-bg)' : 'var(--sos-light)' }}>{product.name}: {!selectedBranch ? 'select branch' : loadingProducts ? 'checking stock…' : inStock ? 'in stock' : 'out of stock'}</span>;
                    })}</span>}
                  </button>;
                })}
              </div>}
              <button type="button" aria-pressed={selectedKmScheduleId === null} onClick={() => { setSelectedKmScheduleId(null); setSelectedProductIds([]); }} className="card w-full text-left transition-colors" style={{ padding: '12px', borderColor: selectedKmScheduleId === null ? 'var(--primary)' : 'var(--border)', background: selectedKmScheduleId === null ? 'var(--primary-light)' : undefined }}>
                <span className="flex items-center justify-between gap-2"><span className="font-semibold text-sm" style={{ color: 'var(--text)' }}>Choose products individually</span>{selectedKmScheduleId === null && <Icon name="check" size={18} />}</span>
                <span className="block text-xs mt-1" style={{ color: 'var(--text-3)' }}>Skip the mileage-based service and select only the products you need.</span>
              </button>
            </section>
            <section className="space-y-3" aria-labelledby="service-products-heading">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 id="service-products-heading" className="text-sm font-medium" style={{ color: 'var(--text-2)' }}>Service products</h3>
                  <p className="text-xs mt-1" style={{ color: 'var(--text-4)' }}>Choose the products needed for this service.</p>
                </div>
                <button type="button" onClick={() => setShowProductPicker(true)} disabled={!selectedBranch || loadingProducts || branchProducts.length === 0} className="btn btn-secondary btn-sm flex-shrink-0">
                  {selectedKmSchedule ? 'Add products' : selectedProductIds.length ? 'Edit products' : 'Browse products'}
                </button>
              </div>
              {selectedKmSchedule && <p className="text-xs" style={{ color: 'var(--text-3)' }}>Included mileage-service products are fixed. You can add extra products below; only extras can be removed.</p>}
              {!selectedBranch ? <p className="text-sm" style={{ color: 'var(--text-3)' }}>Choose a branch to see products currently in stock.</p> : loadingProducts ? <p className="text-sm" style={{ color: 'var(--text-3)' }}>Loading available products…</p> : availableBranchProducts.length === 0 ? <p className="card text-sm" style={{ color: 'var(--text-3)' }}>No service products are currently in stock at this branch.</p> : selectedProducts.length === 0 ? selectedKmSchedule ? (
                <p className="card text-sm" style={{ color: 'var(--sos)' }}>None of this mileage service’s products are currently in stock at this branch.</p>
              ) : (
                <button type="button" onClick={() => setShowProductPicker(true)} className="card w-full text-left text-sm" style={{ color: 'var(--text-3)' }}>No products selected yet. Browse available products to continue.</button>
              ) : (
                <div className="card p-0 overflow-hidden">
                  <ul className="divide-y" style={{ borderColor: 'var(--border)' }}>
                    {selectedProducts.map(item => <li key={item.productId} className="flex items-center justify-between gap-3 px-4 py-3">
                      <span className="text-sm font-medium min-w-0 flex-1" style={{ color: 'var(--text)' }}>{item.name}</span>
                      <span className="text-sm font-mono font-semibold whitespace-nowrap" style={{ color: 'var(--primary)' }}>EGP {item.price.toLocaleString()}</span>
                      {selectedKmSchedule && kmScheduleProductIds.has(item.productId)
                        ? <span className="text-[11px] font-medium whitespace-nowrap" style={{ color: 'var(--text-4)' }}>Included</span>
                        : <button type="button" className="btn btn-ghost btn-sm p-0 w-8 min-w-8" onClick={() => setSelectedProductIds(current => current.filter(id => id !== item.productId))} aria-label={`Remove ${item.name} from selected products`} title="Remove this product"><Icon name="close" size={16} /></button>}
                    </li>)}
                  </ul>
                  <div className="flex justify-between items-center gap-3 px-4 py-3" style={{ background: 'color-mix(in srgb, var(--primary-light) 55%, transparent)' }}>
                    <span className="text-sm font-semibold" style={{ color: 'var(--text-2)' }}>Products total</span>
                    <span className="font-bold font-mono" style={{ color: 'var(--primary)' }}>EGP {productsTotal.toLocaleString()}</span>
                  </div>
                </div>
              )}
            </section>
            <div>
              <span className="block text-sm font-medium mb-2" style={{ color: 'var(--text-2)' }}>Date</span>
              <button type="button" onClick={() => {
                const initialDate = date ? new Date(`${date}T00:00:00`) : new Date(`${today}T00:00:00`);
                let initialMonth = nextBranchOpenDay(initialDate);
                if (!date && todayClosedForBooking) initialMonth = nextBranchOpenDay(new Date(initialMonth.getFullYear(), initialMonth.getMonth(), initialMonth.getDate() + 1));
                setCalendarMonth(new Date(initialMonth.getFullYear(), initialMonth.getMonth(), 1));
                setShowDatePicker(true);
              }} aria-haspopup="dialog" className="w-full min-h-[42px] px-3.5 py-2 rounded-[10px] border flex items-center justify-between gap-3 text-left text-sm transition-colors" style={{ background: 'var(--surface)', borderColor: date ? 'var(--primary)' : 'var(--border-2)', color: date ? 'var(--text)' : 'var(--text-4)' }}>
                <span className="flex items-center gap-2 min-w-0"><Icon name="calendar" size={17} /><span className="truncate">{displayDate || 'Choose a date'}</span></span>
                <span aria-hidden="true" style={{ color: 'var(--text-3)' }}>⌄</span>
              </button>
            </div>
            <div className="flex gap-3"><button onClick={() => setStep(1)} className="btn btn-secondary flex-1">← Back</button><button onClick={() => setStep(3)} disabled={selectedProductIds.length === 0 || !selectedBranch || !date} className="btn btn-primary flex-1">Review →</button></div>
          </div>}

          {step === 3 && <div className="space-y-4"><h2 className="font-semibold text-base mb-4" style={{ color: 'var(--text)' }}>Review your booking</h2><div className="card space-y-3">{[{ label: 'Car', value: car ? car.carCompany + ' ' + car.model + ' (' + car.licencePlate + ')' : '' }, { label: 'Services', value: selectedProducts.map(item => `${item.name} (EGP ${item.price})`).join(', ') }, { label: 'Branch', value: branch?.name ?? '' }, { label: 'Date', value: date }].map(row => <div key={row.label} className="flex justify-between items-center gap-3 py-2 border-b last:border-0" style={{ borderColor: 'var(--border)' }}><span className="text-sm" style={{ color: 'var(--text-3)' }}>{row.label}</span><span className="text-sm font-semibold text-right" style={{ color: 'var(--text)' }}>{row.value}</span></div>)}</div><div className="card flex items-center justify-between"><span className="font-semibold" style={{ color: 'var(--primary)' }}>Selected products total</span><span className="font-bold text-xl font-mono" style={{ color: 'var(--primary)' }}>EGP {productsTotal}</span></div><div className="flex gap-3"><button onClick={() => setStep(2)} className="btn btn-secondary flex-1">← Back</button><button onClick={() => void confirm()} disabled={submitting} className="btn btn-primary flex-1">{submitting ? 'Booking…' : 'Confirm Booking'}</button></div></div>}
        </>
      )}
      {showProductPicker && step === 2 && <Modal title={selectedKmSchedule ? 'Add products to mileage service' : 'Choose service products'} onClose={() => setShowProductPicker(false)}>
        <p className="text-sm mb-4" style={{ color: 'var(--text-3)' }}>{selectedKmSchedule ? 'The mileage service’s included products are locked. Select extra in-stock products to add them to this booking.' : 'Select all products you want included. Your choices and prices will appear on the booking page.'}</p>
        <div className="space-y-2 max-h-[52vh] overflow-y-auto pr-1">
          {availableBranchProducts.map(item => {
            const selected = selectedProductIds.includes(item.productId);
            const includedInSchedule = kmScheduleProductIds.has(item.productId);
            return <button key={item.productId} type="button" aria-pressed={selected} aria-disabled={includedInSchedule} onClick={() => {
              if (includedInSchedule) return;
              setSelectedProductIds(current => selected ? current.filter(id => id !== item.productId) : [...current, item.productId]);
            }} className="w-full text-left p-3 rounded-xl border transition-colors flex items-center gap-3" style={{ background: selected ? 'var(--primary-light)' : 'var(--surface)', borderColor: selected ? 'var(--primary)' : 'var(--border)', opacity: includedInSchedule ? 0.82 : 1 }}>
              <span className="w-5 h-5 rounded-md flex items-center justify-center flex-shrink-0 border" style={{ color: selected ? 'var(--primary)' : 'transparent', borderColor: selected ? 'var(--primary)' : 'var(--border)' }}>{selected && <Icon name="check" size={14} />}</span>
              <span className="flex-1 min-w-0"><span className="block text-sm font-semibold" style={{ color: 'var(--text)' }}>{item.name}{includedInSchedule ? ' · Included in service' : ''}</span><span className="block text-xs mt-1" style={{ color: 'var(--text-3)' }}>{item.quantity} in stock</span></span>
              <span className="text-sm font-mono font-semibold whitespace-nowrap" style={{ color: 'var(--primary)' }}>EGP {item.price.toLocaleString()}</span>
            </button>;
          })}
        </div>
        <div className="flex items-center justify-between gap-3 mt-4 pt-4 border-t" style={{ borderColor: 'var(--border)' }}>
          <span className="text-sm" style={{ color: 'var(--text-2)' }}>{selectedProducts.length} selected · EGP {productsTotal.toLocaleString()}</span>
          <button type="button" className="btn btn-primary" onClick={() => setShowProductPicker(false)}>Done</button>
        </div>
      </Modal>}
      {showDatePicker && step === 2 && <Modal title="Choose a service date" onClose={() => setShowDatePicker(false)}>
        <p className="text-sm mb-4" style={{ color: 'var(--text-3)' }}>This branch is closed on Fridays and Saturdays.</p>
        <div className="flex items-center justify-between gap-3 mb-4">
          <button type="button" className="btn btn-ghost btn-sm" aria-label="Previous month" onClick={() => setCalendarMonth(month => new Date(month.getFullYear(), month.getMonth() - 1, 1))}><Icon name="arrowLeft" size={18} /></button>
          <h4 className="font-semibold" style={{ color: 'var(--text)' }}>{new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(calendarMonth)}</h4>
          <button type="button" className="btn btn-ghost btn-sm" aria-label="Next month" onClick={() => setCalendarMonth(month => new Date(month.getFullYear(), month.getMonth() + 1, 1))}><Icon name="arrowRight" size={18} /></button>
        </div>
        <div className="grid grid-cols-7 gap-1.5 text-center mb-2" style={{ color: 'var(--text-3)' }}>
          {Array.from({ length: 7 }, (_, index) => <span key={index} className="text-xs font-medium py-1">{new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(new Date(2023, 0, 1 + index))}</span>)}
        </div>
        <div className="grid grid-cols-7 gap-1.5">
          {calendarCells.map((day, index) => {
            if (day === null) return <span key={`empty-${index}`} aria-hidden="true" />;
            const key = formatDateKey(calendarMonth.getFullYear(), calendarMonth.getMonth(), day);
            const dayDate = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), day);
            const disabled = key < today || isBranchClosed(dayDate) || (key === today && todayClosedForBooking);
            const selected = key === date;
            return <button key={key} type="button" disabled={disabled} aria-pressed={selected} onClick={() => { setDate(key); setShowDatePicker(false); }} className="aspect-square rounded-xl text-sm font-medium transition-colors disabled:opacity-30" style={{ background: selected ? 'var(--primary)' : 'transparent', color: selected ? '#fff' : 'var(--text)', border: key === today && !selected ? '1px solid var(--primary)' : '1px solid transparent' }}>{day}</button>;
          })}
        </div>
        {date && <button type="button" className="btn btn-ghost w-full mt-4" onClick={() => { setDate(''); setShowDatePicker(false); }}>Clear date</button>}
      </Modal>}
    </div>
  );
}
