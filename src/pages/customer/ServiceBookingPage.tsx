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

export default function ServiceBookingPage() {
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>(1);
  const [cars, setCars] = useState<CustomerCar[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchProducts, setBranchProducts] = useState<StockProduct[]>([]);
  const [selectedCar, setSelectedCar] = useState<string | null>(null);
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
      const results = await Promise.all([adminApi('/cars?page=1&pageSize=100'), adminApi('/branches?page=1&pageSize=100')]);
      setCars(unwrapList<CustomerCar>(results[0]));
      setBranches(unwrapList<Branch>(results[1]));
    } catch (cause) {
      setError(apiError(cause, 'Could not load your cars and service branches.'));
    } finally { setLoadingPage(false); }
  }, []);
  useEffect(() => { void loadPage(); }, [loadPage]);

  const car = cars.find(item => item.licencePlate === selectedCar) ?? null;
  const selectedProducts = branchProducts.filter(item => selectedProductIds.includes(item.productId));
  const productsTotal = selectedProducts.reduce((total, item) => total + item.price, 0);
  const branch = branches.find(item => item.branchId === selectedBranch) ?? null;
  const today = useMemo(localToday, []);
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
      if (requestId === branchRequestId.current) setBranchProducts(products.filter((item: StockProduct) => item.quantity > 0));
    } catch (cause) { if (requestId === branchRequestId.current) setError(apiError(cause, 'Could not load products available at this branch.')); }
    finally { if (requestId === branchRequestId.current) setLoadingProducts(false); }
  };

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
            {cars.map(item => <button key={item.licencePlate} onClick={() => setSelectedCar(item.licencePlate)} aria-pressed={selectedCar === item.licencePlate} className="w-full card card-hover flex items-center gap-4 text-left" style={{ borderColor: selectedCar === item.licencePlate ? 'var(--primary)' : undefined, borderWidth: selectedCar === item.licencePlate ? 2 : undefined }}><div className="w-14 h-14 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}><Icon name="car" size={28} /></div><div className="flex-1"><div className="font-semibold" style={{ color: 'var(--text)' }}>{item.carCompany} {item.model}</div><div className="text-sm font-mono mt-0.5" style={{ color: 'var(--text-3)' }}>{item.licencePlate}</div><div className="text-xs mt-0.5" style={{ color: 'var(--text-4)' }}>{item.currentKm.toLocaleString()} km · {item.color}</div></div>{selectedCar === item.licencePlate && <Icon name="check" size={22} />}</button>)}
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
                  <div className="text-xs mt-0.5" style={{ color: 'var(--text-3)' }}>Closed Fridays and Saturdays</div>
                </div>
              </div>}
            </div>
            <section className="space-y-3" aria-labelledby="service-products-heading">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 id="service-products-heading" className="text-sm font-medium" style={{ color: 'var(--text-2)' }}>Service products</h3>
                  <p className="text-xs mt-1" style={{ color: 'var(--text-4)' }}>Choose the products needed for this service.</p>
                </div>
                <button type="button" onClick={() => setShowProductPicker(true)} disabled={!selectedBranch || loadingProducts || branchProducts.length === 0} className="btn btn-secondary btn-sm flex-shrink-0">
                  {selectedProductIds.length ? 'Edit products' : 'Browse products'}
                </button>
              </div>
              {!selectedBranch ? <p className="text-sm" style={{ color: 'var(--text-3)' }}>Choose a branch to see products currently in stock.</p> : loadingProducts ? <p className="text-sm" style={{ color: 'var(--text-3)' }}>Loading available products…</p> : branchProducts.length === 0 ? <p className="card text-sm" style={{ color: 'var(--text-3)' }}>No service products are currently in stock at this branch.</p> : selectedProducts.length === 0 ? (
                <button type="button" onClick={() => setShowProductPicker(true)} className="card w-full text-left text-sm" style={{ color: 'var(--text-3)' }}>No products selected yet. Browse available products to continue.</button>
              ) : (
                <div className="card p-0 overflow-hidden">
                  <ul className="divide-y" style={{ borderColor: 'var(--border)' }}>
                    {selectedProducts.map(item => <li key={item.productId} className="flex items-center justify-between gap-3 px-4 py-3">
                      <span className="text-sm font-medium min-w-0 flex-1" style={{ color: 'var(--text)' }}>{item.name}</span>
                      <span className="text-sm font-mono font-semibold whitespace-nowrap" style={{ color: 'var(--primary)' }}>EGP {item.price.toLocaleString()}</span>
                      <button type="button" className="btn btn-ghost btn-sm p-0 w-8 min-w-8" onClick={() => setSelectedProductIds(current => current.filter(id => id !== item.productId))} aria-label={`Remove ${item.name} from selected products`} title="Remove this product">
                        <Icon name="close" size={16} />
                      </button>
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
                const initialMonth = nextBranchOpenDay(initialDate);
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
      {showProductPicker && step === 2 && <Modal title="Choose service products" onClose={() => setShowProductPicker(false)}>
        <p className="text-sm mb-4" style={{ color: 'var(--text-3)' }}>Select all products you want included. Your choices and prices will appear on the booking page.</p>
        <div className="space-y-2 max-h-[52vh] overflow-y-auto pr-1">
          {branchProducts.map(item => {
            const selected = selectedProductIds.includes(item.productId);
            return <button key={item.productId} type="button" aria-pressed={selected} onClick={() => setSelectedProductIds(current => selected ? current.filter(id => id !== item.productId) : [...current, item.productId])} className="w-full text-left p-3 rounded-xl border transition-colors flex items-center gap-3" style={{ background: selected ? 'var(--primary-light)' : 'var(--surface)', borderColor: selected ? 'var(--primary)' : 'var(--border)' }}>
              <span className="w-5 h-5 rounded-md flex items-center justify-center flex-shrink-0 border" style={{ color: selected ? 'var(--primary)' : 'transparent', borderColor: selected ? 'var(--primary)' : 'var(--border)' }}>{selected && <Icon name="check" size={14} />}</span>
              <span className="flex-1 min-w-0"><span className="block text-sm font-semibold" style={{ color: 'var(--text)' }}>{item.name}</span><span className="block text-xs mt-1" style={{ color: 'var(--text-3)' }}>{item.quantity} in stock</span></span>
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
            const disabled = key < today || isBranchClosed(dayDate);
            const selected = key === date;
            return <button key={key} type="button" disabled={disabled} aria-pressed={selected} onClick={() => { setDate(key); setShowDatePicker(false); }} className="aspect-square rounded-xl text-sm font-medium transition-colors disabled:opacity-30" style={{ background: selected ? 'var(--primary)' : 'transparent', color: selected ? '#fff' : 'var(--text)', border: key === today && !selected ? '1px solid var(--primary)' : '1px solid transparent' }}>{day}</button>;
          })}
        </div>
        {date && <button type="button" className="btn btn-ghost w-full mt-4" onClick={() => { setDate(''); setShowDatePicker(false); }}>Clear date</button>}
      </Modal>}
    </div>
  );
}
