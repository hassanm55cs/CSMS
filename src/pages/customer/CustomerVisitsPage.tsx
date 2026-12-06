import { useEffect, useState } from 'react';
import { Icon } from '../../components/ui/Icon';
import { Modal } from '../../components/ui/Modal';
import { SeverityPill } from '../../components/visits/SeverityPill';
import { VisitStatusBadge } from '../../components/visits/VisitStatusBadge';
import { adminApi, authorizedFetch, readApiError } from '../../utils/adminApi';
import { useT } from '../../i18n/useT';
import { useTheme } from '../../context/ThemeContext';
import { translateBranchName, translateStatus } from '../../i18n/translations';

const API_URL = ((import.meta.env.VITE_API_URL as string | undefined) || 'https://localhost:7260').replace(/\/$/, '');

type Visit = {
  visitId: number;
  bookingReference: string;
  carLicencePlate: string;
  carCompany: string;
  carModel: string;
  branchName: string;
  serviceDate: string;
  status: string;
  serviceCount: number;
};

type ServiceItem = {
  serviceId: number;
  serviceDate: string;
  product?: { productId: number; name: string; price: number } | null;
  statusService: string;
  description: string;
  approved: boolean;
};

type VisitDetail = {
  visitId: number;
  bookingReference: string;
  status: string;
  serviceDate: string;
  car: { licencePlate: string; company: string; model: string };
  branch: { name: string };
  services: ServiceItem[];
};

type PageResult<T> = { data?: T[]; Data?: T[]; totalPages?: number; TotalPages?: number };
type Choice = 'accept' | 'reject';

const isWaitingForCustomer = (status = '') =>
  status.toLowerCase().replace(/[^a-z]/g, '') === 'pendingcustomerconfirmation';

const isVisitStillEntered = (status = '') => {
  const normalized = status.toLowerCase().replace(/[^a-z]/g, '');
  // The API exposes Status.Entered as "Requested" for customer-facing visits.
  return normalized === 'entered' || normalized === 'requested';
};

const normalizeSeverity = (value = ''): 'critical' | 'warning' | 'normal' => {
  const s = value.toLowerCase();
  if (s.includes('critical') || s.includes('crtical')) return 'critical';
  if (s.includes('warning')) return 'warning';
  return 'normal';
};

export default function CustomerVisitsPage() {
  const t = useT();
  const { lang } = useTheme();
  const [visits, setVisits] = useState<Visit[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Visit | null>(null);
  const [detail, setDetail] = useState<VisitDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [choices, setChoices] = useState<Record<number, Choice>>({});
  const [submittingConfirm, setSubmittingConfirm] = useState(false);
  const [confirmMessage, setConfirmMessage] = useState('');
  const [cancellingVisit, setCancellingVisit] = useState(false);

  useEffect(() => {
    let active = true;
    const loadVisits = async () => {
      setLoading(true);
      setError('');
      const token = localStorage.getItem('csms.token');
      if (!token) {
        setError('Sign in with a customer account to see your visits.');
        setLoading(false);
        return;
      }
      try {
        const response = await authorizedFetch(`${API_URL}/bookings?page=${page}&pageSize=20`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) throw new Error(await readApiError(response));
        const result = await response.json() as PageResult<Visit>;
        if (active) {
          setVisits(result.data ?? result.Data ?? []);
          setTotalPages(result.totalPages ?? result.TotalPages ?? 1);
        }
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : 'Could not load your visits.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadVisits();
    return () => { active = false; };
  }, [page]);

  useEffect(() => {
    const onVisitStatusChanged = (event: Event) => {
      const payload = (event as CustomEvent<{ visitId?: number; status?: string }>).detail;
      const visitId = Number(payload?.visitId);
      const status = payload?.status;
      if (!visitId || !status) return;

      setVisits(current =>
        current.map(visit => (visit.visitId === visitId ? { ...visit, status } : visit)),
      );
      setSelected(current =>
        current && current.visitId === visitId ? { ...current, status } : current,
      );
      setDetail(current =>
        current && current.visitId === visitId ? { ...current, status } : current,
      );
    };

    window.addEventListener('csms:visit-status-changed', onVisitStatusChanged);
    return () => window.removeEventListener('csms:visit-status-changed', onVisitStatusChanged);
  }, []);

  const openVisit = async (visit: Visit) => {
    setSelected(visit);
    setDetail(null);
    setDetailError('');
    setConfirmMessage('');
    setChoices({});
    setDetailLoading(true);
    const token = localStorage.getItem('csms.token');
    if (!token) {
      setDetailError('Your sign-in has expired. Sign in again to view this visit.');
      setDetailLoading(false);
      return;
    }
    try {
      const response = await authorizedFetch(`${API_URL}/bookings/${visit.visitId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error(await readApiError(response));
      setDetail(await response.json() as VisitDetail);
    } catch (reason) {
      setDetailError(reason instanceof Error ? reason.message : 'Could not load visit details.');
    } finally {
      setDetailLoading(false);
    }
  };

  const submitConfirmation = async () => {
    if (!detail) return;
    const pendingItems = detail.services.filter(item => !item.approved);
    if (pendingItems.length === 0 || pendingItems.some(item => !choices[item.serviceId])) return;

    const approvedServiceIds = detail.services
      .filter(item => item.approved || choices[item.serviceId] === 'accept')
      .map(item => item.serviceId);
    const rejectedServiceIds = pendingItems
      .filter(item => choices[item.serviceId] === 'reject')
      .map(item => item.serviceId);

    setSubmittingConfirm(true);
    setDetailError('');
    setConfirmMessage('');
    try {
      const result = await adminApi<{ status?: string; Status?: string }>(`/visits/${detail.visitId}/customer-confirmation`, {
        method: 'PUT',
        body: JSON.stringify({ approvedServiceIds, rejectedServiceIds }),
      });
      const nextStatus = result.status ?? result.Status ?? (approvedServiceIds.length > 0 ? 'InProgress' : 'Rejected');
      setDetail(current => current ? {
        ...current,
        status: nextStatus,
        services: current.services.map(item => ({ ...item, approved: approvedServiceIds.includes(item.serviceId) })),
      } : null);
      setVisits(current => current.map(v => (v.visitId === detail.visitId ? { ...v, status: nextStatus } : v)));
      setSelected(current => (current && current.visitId === detail.visitId ? { ...current, status: nextStatus } : current));
      setConfirmMessage(`Choices sent: ${approvedServiceIds.length} approved, ${rejectedServiceIds.length} rejected.`);
      window.dispatchEvent(new Event('csms:notifications-changed'));
    } catch (reason) {
      setDetailError(reason instanceof Error ? reason.message : 'Could not send your choices.');
    } finally {
      setSubmittingConfirm(false);
    }
  };

  const cancelVisit = async () => {
    if (!detail || !isVisitStillEntered(detail.status) || !window.confirm(t.cancelVisitConfirm)) return;

    setCancellingVisit(true);
    setDetailError('');
    setConfirmMessage('');
    try {
      const result = await adminApi<{ status?: string; Status?: string }>(`/bookings/${detail.visitId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cancelled by customer' }),
      });
      const nextStatus = result.status ?? result.Status ?? 'Cancelled';
      setDetail(current => current ? { ...current, status: nextStatus } : null);
      setVisits(current => current.map(visit => visit.visitId === detail.visitId ? { ...visit, status: nextStatus } : visit));
      setSelected(current => current?.visitId === detail.visitId ? { ...current, status: nextStatus } : current);
      setConfirmMessage(t.visitCancelled);
      window.dispatchEvent(new Event('csms:notifications-changed'));
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : '';
      setDetailError(/only visits that are still waiting to start/i.test(message)
        ? t.visitCancelUnavailable
        : message || t.visitCancelFailed);
    } finally {
      setCancellingVisit(false);
    }
  };

  const pendingItems = detail && isWaitingForCustomer(detail.status) ? detail.services.filter(item => !item.approved) : [];
  const decidedCount = pendingItems.filter(item => choices[item.serviceId]).length;
  const approvedTotal = detail
    ? detail.services.filter(item => item.approved || choices[item.serviceId] === 'accept').reduce((sum, item) => sum + (item.product?.price ?? 0), 0)
    : 0;

  return (
    <div className="page-in customer-visits-page p-4 sm:p-6 pb-6 max-w-4xl mx-auto">
      <div className="mb-6">
        <h1 className="font-bold text-2xl" style={{ color: 'var(--text)' }}>{t.visits}</h1>
        <p className="text-sm mt-1" style={{ color: 'var(--text-3)' }}>{t.visitsHistoryDescription}</p>
      </div>

      {loading ? <div className="card text-sm" style={{ color: 'var(--text-3)' }}>{t.loadingVisits}</div>
        : error ? <div className="card text-sm" role="alert" style={{ color: 'var(--sos)' }}>{error}</div>
        : visits.length === 0 ? <div className="card text-sm" style={{ color: 'var(--text-3)' }}>{t.noVisits}</div>
        : <div className="customer-visit-list space-y-3">
          {visits.map(visit => (
            <button key={visit.visitId} type="button" onClick={() => void openVisit(visit)}
              className="card card-hover customer-visit-card w-full min-w-0 text-left flex items-center gap-4 p-4">
              <div className="customer-visit-card-icon w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ color: 'var(--primary)' }}>
                <Icon name="wrench" size={19} />
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-semibold text-sm" style={{ color: 'var(--text)' }}>{visit.carCompany} {visit.carModel} · {visit.carLicencePlate}</div>
                <div className="text-xs mt-1" style={{ color: 'var(--text-3)' }}>{translateBranchName(visit.branchName, lang)} · <bdi dir="ltr">{visit.serviceDate}</bdi></div>
                <div className="text-xs mt-1" style={{ color: 'var(--text-4)' }}><bdi dir="ltr" className="font-mono">{visit.bookingReference}</bdi> · <bdi dir="ltr">{visit.serviceCount}</bdi> {lang === 'ar' ? t.service : visit.serviceCount === 1 ? t.service : t.services}</div>
              </div>
              <VisitStatusBadge status={visit.status} />
            </button>
          ))}
        </div>}

      {!loading && !error && totalPages > 1 && (
        <div className="flex items-center justify-between mt-4">
          <button className="btn btn-secondary btn-sm" onClick={() => setPage(current => Math.max(1, current - 1))} disabled={page <= 1}>{t.previous}</button>
          <span className="text-xs font-mono" style={{ color: 'var(--text-3)' }}>Page {page} of {totalPages}</span>
          <button className="btn btn-secondary btn-sm" onClick={() => setPage(current => Math.min(totalPages, current + 1))} disabled={page >= totalPages}>{t.nextPage}</button>
        </div>
      )}

      {selected && <Modal className="visit-detail-modal" title={detail?.bookingReference ?? selected.bookingReference} onClose={() => { setSelected(null); setDetail(null); }}>
        <div className="visit-detail-modal-content">
        {detailLoading ? <div className="visit-detail-loading space-y-4 py-4" role="status" aria-live="polite">
          <div className="flex items-center gap-3 text-sm" style={{ color: 'var(--text-3)' }}><span className="visit-detail-loading-spinner" aria-hidden="true" />{t.loadingVisitDetails}</div>
          <div className="skeleton h-16 w-full" />
          <div className="skeleton h-12 w-full" />
          <div className="skeleton h-12 w-full" />
        </div>
          : detailError && !detail ? <div className="py-4 text-sm" role="alert" style={{ color: 'var(--sos)' }}>{detailError}</div>
          : detail && <div key={`customer-visit-detail-${detail.visitId}`} className="visit-detail-loaded space-y-4">
            {detailError && <div className="card text-sm" role="alert" style={{ color: 'var(--sos)' }}>{detailError}</div>}
            {confirmMessage && <div className="card text-sm" role="status" style={{ color: 'var(--s-completed)' }}>{confirmMessage}</div>}
            <div className="visit-detail-summary rounded-xl p-3 text-sm">
              <div className="font-semibold" style={{ color: 'var(--text)' }}>{detail.car.company} {detail.car.model} · {detail.car.licencePlate}</div>
              <div className="mt-1" style={{ color: 'var(--text-3)' }}>{translateBranchName(detail.branch.name, lang)} · <bdi dir="ltr">{detail.serviceDate}</bdi></div>
              <div className="mt-2"><VisitStatusBadge status={detail.status} /></div>
            </div>
            {pendingItems.length > 0 && (
              <div className="rounded-xl px-3 py-2.5 text-xs" style={{ background: 'rgba(217,119,6,0.12)', border: '1px solid rgba(217,119,6,0.35)', color: 'var(--text-2)' }}>
                {lang === 'ar' ? `أضاف فريق الصيانة ${pendingItems.length} توصية، وهي بانتظار موافقتك أدناه.` : `The service team added ${pendingItems.length} ${pendingItems.length === 1 ? 'recommendation' : 'recommendations'} awaiting your approval below.`}
              </div>
            )}
            <h2 className="font-semibold" style={{ color: 'var(--text)' }}>{t.servicesForVisit}</h2>
            {detail.services.length === 0 ? <p className="text-sm" style={{ color: 'var(--text-3)' }}>{t.noServicesVisit}</p>
              : <div className="space-y-2">{detail.services.map(service => (
                <div className="card visit-detail-service-card min-w-0" key={service.serviceId} style={{ padding: 14 }}>
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-1 items-center gap-2 flex-wrap">
                      <span className="min-w-0 break-words font-semibold text-sm" style={{ color: 'var(--text)' }}>{service.product?.name ?? service.description}</span>
                      <SeverityPill severity={normalizeSeverity(service.statusService)} />
                    </div>
                    {service.product && <span className="flex-shrink-0 text-right text-sm font-mono" style={{ color: 'var(--primary)' }}>EGP {service.product.price}</span>}
                  </div>
                  {service.product && service.description !== service.product.name && <p className="text-xs mt-1" style={{ color: 'var(--text-3)' }}>{service.description}</p>}
                  <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 mt-2 text-xs" style={{ color: 'var(--text-3)' }}>
                    <span>{translateStatus(service.statusService, lang)}</span>
                    <span>{service.approved ? t.approved : isWaitingForCustomer(detail.status) ? t.awaitDecision : t.rejected}</span>
                  </div>
                  {isWaitingForCustomer(detail.status) && !service.approved && (
                    <div className="visit-decision-actions mt-3">
                      <button type="button" onClick={() => setChoices(current => ({ ...current, [service.serviceId]: 'accept' }))}
                        className={`btn btn-sm ${choices[service.serviceId] === 'accept' ? 'btn-primary' : 'btn-secondary'}`}>{t.accept}</button>
                      <button type="button" onClick={() => setChoices(current => ({ ...current, [service.serviceId]: 'reject' }))}
                        className={`btn btn-sm ${choices[service.serviceId] === 'reject' ? 'btn-primary' : 'btn-secondary'}`}>{t.reject}</button>
                    </div>
                  )}
                </div>
              ))}</div>}
            {pendingItems.length > 0 && (
              <div className="pt-2 border-t space-y-3" style={{ borderColor: 'var(--border)' }}>
                <div className="flex justify-between text-sm">
                  <span style={{ color: 'var(--text-3)' }}>{t.approvedServicesTotal}</span>
                  <strong className="font-mono" style={{ color: 'var(--primary)' }}>EGP {approvedTotal.toLocaleString()}</strong>
                </div>
                <button type="button" onClick={() => void submitConfirmation()}
                  disabled={submittingConfirm || decidedCount !== pendingItems.length}
                  className="btn btn-primary btn-lg w-full">
                  {submittingConfirm
                    ? 'Sending choices…'
                    : decidedCount !== pendingItems.length
                      ? `Choose accept or reject for recommendations (${decidedCount}/${pendingItems.length})`
                      : 'Send choices to service team'}
                </button>
              </div>
            )}
            {isVisitStillEntered(detail.status) && (
              <div className="pt-3 border-t" style={{ borderColor: 'var(--border)' }}>
                <button type="button" onClick={() => void cancelVisit()} disabled={cancellingVisit}
                  className="btn btn-ghost btn-sm w-full text-red-500">
                  {cancellingVisit ? t.cancellingVisit : t.cancelVisit}
                </button>
              </div>
            )}
          </div>}
        </div>
      </Modal>}
    </div>
  );
}
