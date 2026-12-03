import { useCallback, useEffect, useState } from 'react';
import { Navigate, useNavigate, useOutletContext } from 'react-router-dom';
import { Badge } from '../../../components/ui/Badge';
import { EmptyState } from '../../../components/ui/EmptyState';
import { Icon } from '../../../components/ui/Icon';
import { adminApi, unwrapList } from '../../../utils/adminApi';
import { ROUTES, rentalPaths } from '../../../routes/paths';
import { useT } from '../../../i18n/useT';
import { useTheme } from '../../../context/ThemeContext';
import { translateStatus, translateVehicleValue } from '../../../i18n/translations';

type RentalCar = { licencePlate: string; color: string; noOfCylinders: number; fuelType: string; engineType: string; manufactureDate: string; carCompany: string; model: string; pricePerDay: number; status: string; available: boolean; branchId?: number | null };
type Rental = { rentedCarCustomerId: number; licencePlate: string; carCompany: string; model: string; rentStartDate: string; rentEndDate: string; noOfDays: number; priceForRent: number; status: string; createdAt: string; cancellationFee?: number | null };
const localToday = () => { const n = new Date(); return String(n.getFullYear()) + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-' + String(n.getDate()).padStart(2, '0'); };
const dayAfter = (date: string) => { const value = new Date(`${date}T00:00:00`); value.setDate(value.getDate() + 1); return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`; };
const apiError = (e: unknown, fallback: string) => e instanceof Error ? e.message : fallback;

export default function RentalsListPage() {
  const navigate = useNavigate();
  const t = useT();
  const { lang } = useTheme();
  const { showRentals } = useOutletContext<{ showRentals: boolean }>();
  const [cars, setCars] = useState<RentalCar[]>([]);
  const [rentals, setRentals] = useState<Rental[]>([]);
  const [fromDate, setFromDate] = useState(localToday);
  const [toDate, setToDate] = useState(() => dayAfter(localToday()));
  const [make, setMake] = useState('');
  const [fuel, setFuel] = useState('All');
  const [sort, setSort] = useState<'low' | 'high'>('low');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [canceling, setCanceling] = useState(false);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!fromDate || !toDate || toDate <= fromDate) { setError('Return date must be at least one day after the pick-up date.'); return; }
    setLoading(true); setError('');
    try {
      const params = new URLSearchParams({ page: '1', pageSize: '100', fromDate, toDate });
      if (make.trim()) params.set('make', make.trim());
      if (fuel !== 'All') params.set('fuelType', fuel);
      const [carsResult, rentalsResult] = await Promise.all([
        adminApi('/rental-cars?' + params.toString()),
        adminApi('/Rentals?page=1&pageSize=100'),
      ]);
      setCars(unwrapList<RentalCar>(carsResult));
      setRentals(unwrapList<Rental>(rentalsResult));
    } catch (cause) { setError(apiError(cause, 'Could not load the rental fleet.')); }
    finally { setLoading(false); }
  }, [fromDate, toDate, make, fuel]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 200); return () => window.clearTimeout(timer); }, [load]);

  const cancelRental = async () => {
    if (!window.confirm(t.cancelUpcomingConfirm)) return;
    setCanceling(true); setError(''); setNotice('');
    try {
      await adminApi('/cancel', { method: 'POST', body: JSON.stringify({ reason: 'Cancelled by customer' }) });
      setNotice(t.rentalCancelled);
      await load();
    } catch (cause) { setError(apiError(cause, 'Could not cancel this rental.')); }
    finally { setCanceling(false); }
  };

  if (!showRentals) return <Navigate to={ROUTES.customer.dashboard} replace />;
  const sortedCars = [...cars].sort((a, b) => sort === 'low' ? a.pricePerDay - b.pricePerDay : b.pricePerDay - a.pricePerDay);
  const activeRental = rentals.find(item => item.status === 'Upcoming' || item.status === 'Active');
  return <div className="page-in p-4 sm:p-6 pb-6">
    <div className="max-w-5xl mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-5"><div><h1 className="font-bold text-xl" style={{ color: 'var(--text)' }}>{t.rentACar}</h1><p className="text-sm" style={{ color: 'var(--text-3)' }}>{t.rentPageIntro}</p></div><label className="text-xs flex flex-col gap-1.5" style={{ color: 'var(--text-3)' }}>{t.sortDailyPrice}<select className="inp" style={{ width: 'auto' }} value={sort} onChange={e => setSort(e.target.value as 'low' | 'high')}><option value="low">{t.lowestFirst}</option><option value="high">{t.highestFirst}</option></select></label></div>
      {error && <div className="card mb-3 text-sm" role="alert" style={{ color: 'var(--sos)' }}>{error}</div>}{notice && <div className="card mb-3 text-sm" role="status" style={{ color: 'var(--s-completed)' }}>{notice}</div>}
      <section className="card mb-5 grid sm:grid-cols-4 gap-3"><label className="text-xs" style={{ color: 'var(--text-3)' }}>{t.pickupDate}<input className="inp mt-1" type="date" min={localToday()} value={fromDate} onChange={e => { const nextFrom = e.target.value; setFromDate(nextFrom); if (!toDate || toDate <= nextFrom) setToDate(dayAfter(nextFrom)); }} /></label><label className="text-xs" style={{ color: 'var(--text-3)' }}>{t.returnDate}<input className="inp mt-1" type="date" min={dayAfter(fromDate || localToday())} value={toDate} onChange={e => setToDate(e.target.value)} /></label><label className="text-xs" style={{ color: 'var(--text-3)' }}>{t.make}<input className="inp mt-1" value={make} placeholder={t.anyMake} onChange={e => setMake(e.target.value)} /></label><label className="text-xs" style={{ color: 'var(--text-3)' }}>{t.fuelType}<select className="inp mt-1" value={fuel} onChange={e => setFuel(e.target.value)}><option value="All">{t.all}</option><option value="Gasoline">{t.gasoline}</option><option value="Diesel">{t.diesel}</option><option value="Electric">{t.electric}</option><option value="Hybrid">{t.hybrid}</option></select></label></section>
      {fromDate && toDate <= fromDate && <div className="card mb-4 text-sm" role="alert" style={{ color: 'var(--sos)' }}>{t.returnAfterPickup}</div>}
      {activeRental && <div className="card mb-4 text-sm" role="status" style={{ color: 'var(--text-2)' }}>{lang === 'ar' ? `لديك حجز إيجار ${translateStatus(activeRental.status, lang)} بالفعل لسيارة ${activeRental.carCompany} ${activeRental.model} (${activeRental.rentStartDate} إلى ${activeRental.rentEndDate}). ${t.completeOrCancelRental}` : `You already have an ${activeRental.status.toLowerCase()} rental (${activeRental.carCompany} ${activeRental.model}, ${activeRental.rentStartDate} to ${activeRental.rentEndDate}). ${t.completeOrCancelRental}`}</div>}
      {loading ? <div className="card text-sm" style={{ color: 'var(--text-3)' }}>{t.loadingFleet}</div> : <>
        <div className="text-sm mb-3" style={{ color: 'var(--text-3)' }}>{sortedCars.filter(item => item.available).length} {t.availableFor} {fromDate} {lang === 'ar' ? 'إلى' : 'to'} {toDate}</div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">{sortedCars.map(car => <button key={car.licencePlate} type="button" disabled={Boolean(activeRental) || toDate <= fromDate} onClick={() => navigate(rentalPaths.detail(car.licencePlate), { state: { from: fromDate, to: toDate } })} className="card card-hover text-left overflow-hidden disabled:cursor-not-allowed disabled:opacity-55" style={{ padding: 0 }}>
          <div className="h-36 flex items-center justify-center relative" style={{ background: 'color-mix(in srgb, var(--primary) 10%, var(--surface-2))', color: 'var(--primary)' }}><Icon name="car" size={64} /><span className="absolute top-3 right-3"><Badge status={car.available ? 'available' : 'unavailable'} /></span></div>
          <div className="p-4"><div className="flex justify-between items-start gap-2 mb-2"><div><div className="font-bold text-sm" style={{ color: 'var(--text)' }}>{car.carCompany} {car.model}</div><div className="text-xs mt-1 font-mono" style={{ color: 'var(--text-3)' }}>{car.licencePlate}</div></div><div className="text-right"><div className="font-bold font-mono" style={{ color: 'var(--primary)' }}>EGP {car.pricePerDay}</div><div className="text-xs" style={{ color: 'var(--text-4)' }}>{t.perDay}</div></div></div><div className="text-xs flex flex-wrap gap-x-2" style={{ color: 'var(--text-3)' }}><span>{translateVehicleValue(car.fuelType, lang)}</span><span>·</span><span>{translateVehicleValue(car.engineType.replace(/([a-z])([A-Z])/g, '$1 $2'), lang)}</span><span>·</span><span>{translateVehicleValue(car.color, lang)}</span></div></div>
        </button>)}</div>
        {sortedCars.length === 0 && <EmptyState icon="" title={t.noRentalCars} desc={t.tryRentalFilter} />}
      </>}
      <section className="mt-8"><div className="divider mb-5" /><div className="flex items-center justify-between gap-3 mb-3"><h2 className="font-semibold text-base" style={{ color: 'var(--text)' }}>{t.myRentals}</h2>{activeRental?.status === 'Upcoming' ? <button className="btn btn-ghost btn-sm text-red-500" disabled={canceling} onClick={() => void cancelRental()}>{canceling ? t.cancelling : t.cancelUpcomingRental}</button> : activeRental?.status === 'Active' ? <span className="text-xs" style={{ color: 'var(--text-3)' }}>{t.startedCannotCancel}</span> : null}</div>
        {rentals.length === 0 ? <p className="card text-sm" style={{ color: 'var(--text-3)' }}>{t.noRentalReservations}</p> : <div className="space-y-3">{rentals.map(rental => <article key={rental.rentedCarCustomerId} className="card flex flex-wrap items-center gap-3"><div className="w-11 h-11 rounded-xl flex items-center justify-center" style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}><Icon name="car" size={22} /></div><div className="flex-1 min-w-0"><div className="font-semibold text-sm" style={{ color: 'var(--text)' }}>{rental.carCompany} {rental.model} · {rental.licencePlate}</div><div className="text-xs font-mono mt-1" style={{ color: 'var(--text-3)' }}>{rental.rentStartDate} → {rental.rentEndDate} · {rental.noOfDays} {rental.noOfDays === 1 ? t.day : t.days}</div></div><div className="text-right"><div className="font-mono font-bold text-sm" style={{ color: 'var(--text)' }}>EGP {rental.priceForRent}</div><Badge status={rental.status} /></div></article>)}</div>}
      </section>
    </div>
  </div>;
}
