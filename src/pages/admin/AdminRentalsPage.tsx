import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Modal } from '../../components/ui/Modal';
import { adminApi, unwrapList } from '../../utils/adminApi';

type RentalStatus = 'Upcoming' | 'Active' | 'Completed' | 'Cancelled';
type Rental = {
  rentedCarCustomerId: number;
  licencePlate: string;
  carCompany: string;
  model: string;
  rentStartDate: string;
  rentEndDate: string;
  noOfDays: number;
  priceForRent: number;
  pricePerDay: number;
  status: RentalStatus | string;
  createdAt: string;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
  cancellationFee?: number | null;
  customer: { customerId: number; fullName: string; email: string; phone: string };
};
type PageResult = { data?: Rental[]; Data?: Rental[]; totalCount?: number; TotalCount?: number };
type PendingAction = { rental: Rental; action: 'end' | 'cancel' };

const money = (value: number) => `EGP ${Number(value ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

function estimateEarlyReturn(rental: Rental) {
  const utcToday = new Date().toISOString().slice(0, 10);
  const start = Date.parse(`${rental.rentStartDate}T00:00:00Z`);
  const today = Date.parse(`${utcToday}T00:00:00Z`);
  const elapsedDays = Math.floor((today - start) / 86_400_000) + 1;
  const usedDays = Math.max(1, Math.min(rental.noOfDays, elapsedDays));
  return { usedDays, total: Math.round(usedDays * rental.pricePerDay * 100) / 100 };
}

export default function AdminRentalsPage() {
  const [items, setItems] = useState<Rental[]>([]);
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [search, setSearch] = useState('');
  const [querySearch, setQuerySearch] = useState('');
  const [status, setStatus] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const pageSize = 20;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuerySearch(search.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    if (querySearch) params.set('search', querySearch);
    if (status) params.set('status', status);
    if (fromDate) params.set('fromDate', fromDate);
    if (toDate) params.set('toDate', toDate);
    try {
      const response = await adminApi<PageResult>(`/Admin-Actions/rentals?${params.toString()}`);
      setItems(unwrapList<Rental>(response));
      setTotalCount(response?.totalCount ?? response?.TotalCount ?? 0);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load rentals.');
    } finally {
      setLoading(false);
    }
  }, [page, querySearch, status, fromDate, toDate]);

  useEffect(() => { void load(); }, [load]);

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const pageRange = useMemo(() => {
    if (!totalCount) return 'Showing 0 rentals';
    const first = (page - 1) * pageSize + 1;
    return `Showing ${first}–${Math.min(page * pageSize, totalCount)} of ${totalCount} rentals`;
  }, [page, totalCount]);

  const runAction = async () => {
    if (!pending) return;
    const { rental, action } = pending;
    setBusyId(rental.rentedCarCustomerId);
    setError('');
    setMessage('');
    try {
      const result = await adminApi<Rental>(`/Admin-Actions/rentals/${rental.rentedCarCustomerId}/${action}`, {
        method: 'POST',
        ...(action === 'cancel' ? { body: JSON.stringify({ reason: cancelReason.trim() || 'Cancelled by admin' }) } : {}),
      });
      const updated = result as Rental;
      setMessage(action === 'end'
        ? `Rental #${rental.rentedCarCustomerId} ended. ${updated.noOfDays} billed ${updated.noOfDays === 1 ? 'day' : 'days'} · ${money(updated.priceForRent)}.`
        : `Rental #${rental.rentedCarCustomerId} cancelled. Cancellation fee: ${money(updated.cancellationFee ?? 0)}.`);
      setPending(null);
      setCancelReason('');
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not ${action} this rental.`);
    } finally {
      setBusyId(null);
    }
  };

  const clearFilters = () => {
    setSearch('');
    setQuerySearch('');
    setStatus('');
    setFromDate('');
    setToDate('');
    setPage(1);
  };

  const actions = (rental: Rental) => (
    <div className="flex flex-wrap gap-2">
      {rental.status === 'Active' && (
        <button type="button" className="btn btn-primary btn-sm" disabled={busyId !== null}
          onClick={() => setPending({ rental, action: 'end' })}>
          End rental
        </button>
      )}
      {rental.status === 'Upcoming' && (
        <button type="button" className="btn btn-ghost btn-sm text-red-500" disabled={busyId !== null}
          onClick={() => { setCancelReason(''); setPending({ rental, action: 'cancel' }); }}>
          Cancel
        </button>
      )}
      {rental.status !== 'Active' && rental.status !== 'Upcoming' && <span className="text-xs" style={{ color: 'var(--text-4)' }}>No actions</span>}
    </div>
  );

  return (
    <div className="page-in p-4 sm:p-6">
      <div className="mb-5">
        <h1 className="font-bold text-xl" style={{ color: 'var(--text)' }}>Rentals</h1>
        <p className="text-sm" style={{ color: 'var(--text-3)' }}>Search reservations, review charges, cancel upcoming rentals, or end active rentals when vehicles are returned.</p>
      </div>

      {error && <div className="card mb-3 text-sm" role="alert" style={{ color: 'var(--sos)' }}>{error}</div>}
      {message && <div className="card mb-3 text-sm" role="status" style={{ color: 'var(--s-completed)' }}>{message}</div>}

      <section className="card mb-4">
        <div className="grid sm:grid-cols-2 xl:grid-cols-5 gap-3">
          <label className="text-xs" style={{ color: 'var(--text-3)' }}>
            Search customer, vehicle, plate, or ID
            <input className="inp mt-1" type="search" placeholder="Type to search…" value={search} onChange={event => setSearch(event.target.value)} />
          </label>
          <label className="text-xs" style={{ color: 'var(--text-3)' }}>
            Status
            <select className="inp mt-1" value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}>
              <option value="">All statuses</option>
              <option value="Upcoming">Upcoming</option>
              <option value="Active">Active</option>
              <option value="Completed">Completed</option>
              <option value="Cancelled">Cancelled</option>
            </select>
          </label>
          <label className="text-xs" style={{ color: 'var(--text-3)' }}>
            From date
            <input className="inp mt-1" type="date" value={fromDate} onChange={event => { setFromDate(event.target.value); setPage(1); }} />
          </label>
          <label className="text-xs" style={{ color: 'var(--text-3)' }}>
            To date
            <input className="inp mt-1" type="date" value={toDate} onChange={event => { setToDate(event.target.value); setPage(1); }} />
          </label>
          <div className="flex items-end">
            <button type="button" className="btn btn-secondary w-full" onClick={clearFilters}>Clear filters</button>
          </div>
        </div>
        <div className="mt-3 pt-3 border-t text-xs" style={{ borderColor: 'var(--border)', color: 'var(--text-3)' }}>{pageRange}</div>
      </section>

      <section className="card overflow-x-auto" style={{ padding: 0 }}>
        {loading ? <p className="p-5 text-sm" style={{ color: 'var(--text-3)' }}>Loading rentals…</p>
          : items.length === 0 ? <p className="p-8 text-center text-sm" style={{ color: 'var(--text-3)' }}>No rentals match these filters.</p>
            : <>
              <div className="hidden lg:block">
                <table>
                  <thead><tr><th>Customer</th><th>Vehicle</th><th>Rental period</th><th>Status</th><th>Daily rate</th><th>Total</th><th>Actions</th></tr></thead>
                  <tbody>{items.map(rental => (
                    <tr key={rental.rentedCarCustomerId}>
                      <td><div className="font-medium">{rental.customer?.fullName ?? 'Customer'}</div><div className="text-xs" style={{ color: 'var(--text-3)' }}>{rental.customer?.email}</div></td>
                      <td><div className="font-medium">{rental.carCompany} {rental.model}</div><div className="text-xs font-mono" style={{ color: 'var(--text-3)' }}>{rental.licencePlate} · #{rental.rentedCarCustomerId}</div></td>
                      <td><div className="font-mono text-xs">{rental.rentStartDate} → {rental.rentEndDate}</div><div className="text-xs" style={{ color: 'var(--text-3)' }}>{rental.noOfDays} {rental.noOfDays === 1 ? 'day' : 'days'}</div></td>
                      <td><Badge status={rental.status} /></td>
                      <td className="font-mono text-sm">{money(rental.pricePerDay)}</td>
                      <td><div className="font-mono font-semibold">{money(rental.priceForRent)}</div>{rental.status === 'Cancelled' && <div className="text-xs" style={{ color: 'var(--text-3)' }}>Fee {money(rental.cancellationFee ?? 0)}{rental.cancellationReason ? ` · ${rental.cancellationReason}` : ''}</div>}</td>
                      <td>{actions(rental)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
              <div className="lg:hidden p-3 space-y-3">
                {items.map(rental => (
                  <article key={rental.rentedCarCustomerId} className="card p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0"><div className="font-semibold">{rental.carCompany} {rental.model}</div><div className="text-xs font-mono mt-1" style={{ color: 'var(--text-3)' }}>{rental.licencePlate} · #{rental.rentedCarCustomerId}</div></div>
                      <Badge status={rental.status} />
                    </div>
                    <div className="text-sm mt-3">{rental.customer?.fullName ?? 'Customer'}</div>
                    <div className="text-xs mt-1" style={{ color: 'var(--text-3)' }}>{rental.rentStartDate} → {rental.rentEndDate} · {rental.noOfDays} {rental.noOfDays === 1 ? 'day' : 'days'}</div>
                    <div className="flex justify-between gap-3 mt-3 text-sm"><span style={{ color: 'var(--text-3)' }}>Daily rate</span><span className="font-mono">{money(rental.pricePerDay)}</span></div>
                    <div className="flex justify-between gap-3 mt-1 text-sm"><span style={{ color: 'var(--text-3)' }}>Total</span><span className="font-mono font-semibold">{money(rental.priceForRent)}</span></div>
                    {rental.status === 'Cancelled' && <div className="mt-2 text-xs" style={{ color: 'var(--text-3)' }}>Cancellation fee: {money(rental.cancellationFee ?? 0)}{rental.cancellationReason ? ` · ${rental.cancellationReason}` : ''}</div>}
                    <div className="mt-3">{actions(rental)}</div>
                  </article>
                ))}
              </div>
            </>}
        <div className="p-3 flex items-center justify-between gap-3 border-t" style={{ borderColor: 'var(--border)' }}>
          <button type="button" className="btn btn-secondary btn-sm" disabled={page <= 1 || loading} onClick={() => setPage(value => Math.max(1, value - 1))}>Previous</button>
          <span className="text-xs font-mono" style={{ color: 'var(--text-3)' }}>Page {page} of {totalPages}</span>
          <button type="button" className="btn btn-secondary btn-sm" disabled={page >= totalPages || loading} onClick={() => setPage(value => Math.min(totalPages, value + 1))}>Next</button>
        </div>
      </section>

      {pending && (
        <Modal title={pending.action === 'end' ? `End rental #${pending.rental.rentedCarCustomerId}?` : `Cancel rental #${pending.rental.rentedCarCustomerId}?`} onClose={() => setPending(null)}>
          {pending.action === 'end' ? (() => {
            const estimate = estimateEarlyReturn(pending.rental);
            return <div className="space-y-3 text-sm">
              <p style={{ color: 'var(--text-2)' }}>This records the car as returned today and closes the rental. The customer will be charged for the days used.</p>
              <div className="rounded-xl p-3" style={{ background: 'var(--surface-2)' }}>
                <div className="flex justify-between gap-3"><span style={{ color: 'var(--text-3)' }}>Used days</span><strong>{estimate.usedDays}</strong></div>
                <div className="flex justify-between gap-3 mt-1"><span style={{ color: 'var(--text-3)' }}>Booked daily rate</span><strong>{money(pending.rental.pricePerDay)}</strong></div>
                <div className="flex justify-between gap-3 mt-2 pt-2 border-t" style={{ borderColor: 'var(--border)' }}><span>Final rental charge</span><strong style={{ color: 'var(--primary)' }}>{money(estimate.total)}</strong></div>
              </div>
            </div>;
          })() : <div className="space-y-3 text-sm">
            <p style={{ color: 'var(--text-2)' }}>This will cancel the upcoming reservation. The existing cancellation fee policy will be applied.</p>
            <label className="block text-xs" style={{ color: 'var(--text-3)' }}>Reason
              <textarea className="inp mt-1 min-h-20" maxLength={300} value={cancelReason} onChange={event => setCancelReason(event.target.value)} placeholder="Cancelled by admin" />
            </label>
          </div>}
          <div className="flex justify-end gap-2 mt-5">
            <button type="button" className="btn btn-secondary" onClick={() => setPending(null)} disabled={busyId !== null}>Keep rental</button>
            <button type="button" className={`btn ${pending.action === 'cancel' ? 'btn-ghost text-red-500' : 'btn-primary'}`} onClick={() => void runAction()} disabled={busyId !== null}>
              {busyId !== null ? 'Saving…' : pending.action === 'end' ? 'Confirm return' : 'Confirm cancellation'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
