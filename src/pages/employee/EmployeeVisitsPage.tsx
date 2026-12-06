import { useEffect, useState } from 'react';
import { useLocation, useOutletContext, useSearchParams } from 'react-router-dom';
import { Icon } from '../../components/ui/Icon';
import { EmptyState } from '../../components/ui/EmptyState';
import { VisitStatusBadge } from '../../components/visits/VisitStatusBadge';
import { adminApi, unwrapList } from '../../utils/adminApi';
import type { EmployeeOutletContext, EmployeeVisit } from '../../components/layout/EmployeeLayout';
import { ROUTES } from '../../routes/paths';
import { useT } from '../../i18n/useT';
import { useTheme } from '../../context/ThemeContext';
import { translateBranchName } from '../../i18n/translations';

type BranchProduct = { productId: number; name: string; price: number; quantity: number; warrantyMonths?: number };
type ProductPage = { page?: number; Page?: number; totalPages?: number; TotalPages?: number; data?: BranchProduct[]; Data?: BranchProduct[] };
type ServiceItem = { serviceId: number; serviceDate: string; product?: { productId: number; name: string; price: number } | null; statusService: string; description: string; approved: boolean };
type DiagnosisDraft = { localId: number; productId: number; description: string; severity: 'critical' | 'warning' | 'normal' };
type StockFilter = 'available' | 'outOfStock';
const normalizeStatus = (status: string) => status.toLowerCase().replace(/[^a-z]/g, '');
const localToday = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};
const apiError = (cause: unknown, fallback: string) => cause instanceof Error ? cause.message : fallback;
const displayServiceDescription = (value: string) => value
  .replace(/(?:^|[;,]\s*)Preferred time slot:\s*\d{1,2}:\d{2}/i, '')
  .replace(/^[\s·,;]+|[\s·,;]+$/g, '')
  .trim();

export default function EmployeeVisitsPage() {
  const t = useT();
  const { lang } = useTheme();
  const location = useLocation();
  const isHistory = location.pathname === ROUTES.employee.history;
  const [searchParams, setSearchParams] = useSearchParams();
  const { visits, historyVisits, loading, error: listError, refreshVisits } = useOutletContext<EmployeeOutletContext>();
  const [selected, setSelected] = useState<EmployeeVisit | null>(null);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [branchProducts, setBranchProducts] = useState<BranchProduct[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [drafts, setDrafts] = useState<DiagnosisDraft[]>([]);
  const [selectedProductIds, setSelectedProductIds] = useState<number[]>([]);
  const [productSeverities, setProductSeverities] = useState<Record<number, DiagnosisDraft['severity']>>({});
  const [productSearch, setProductSearch] = useState('');
  const [productStockFilter, setProductStockFilter] = useState<StockFilter>('available');
  const [productPage, setProductPage] = useState(1);
  const [productTotalPages, setProductTotalPages] = useState(1);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [description, setDescription] = useState('');
  const [completedServiceIds, setCompletedServiceIds] = useState<number[]>([]);
  const [finalKm, setFinalKm] = useState('');
  const [completionNotes, setCompletionNotes] = useState('');

  const loadProducts = async (visit: EmployeeVisit, page: number, search: string, stockStatus: StockFilter = productStockFilter) => {
    setLoadingProducts(true);
    try {
      const query = new URLSearchParams({ page: String(page), pageSize: '25', stockStatus, branchId: String(visit.branchId) });
      if (search.trim()) query.set('search', search.trim());
      const response = await adminApi<ProductPage>(`/products?${query.toString()}`);
      const products = unwrapList<any>(response).map(item => {
        const stockRows = item.branchQuantities ?? item.BranchQuantities ?? [];
        const branchStock = stockRows.find((stock: any) => Number(stock.branchId ?? stock.BranchId) === visit.branchId);
        return {
          productId: Number(item.productId ?? item.ProductId),
          name: item.name ?? item.Name,
          price: Number(item.price ?? item.Price ?? 0),
          quantity: Number(branchStock?.quantity ?? branchStock?.Quantity ?? 0),
          warrantyMonths: item.warrantyMonths ?? item.WarrantyMonths,
        } satisfies BranchProduct;
      });
      setBranchProducts(products);
      setProductPage(response.page ?? response.Page ?? page);
      setProductTotalPages(response.totalPages ?? response.TotalPages ?? 1);
    } catch (cause) {
      setError(apiError(cause, 'Could not load branch products.'));
      setBranchProducts([]);
    } finally { setLoadingProducts(false); }
  };

  const openVisit = async (visit: EmployeeVisit) => {
    setSelected(visit); setServices([]); setBranchProducts([]); setDrafts([]); setSelectedProductIds([]); setProductSeverities({}); setProductSearch(''); setProductStockFilter('available'); setProductPage(1); setProductTotalPages(1); setError(''); setSuccess('');
    setLoadingDetail(true);
    let claimingVisit = false;
    try {
      let currentVisit = visit;
      if (!visit.employeeId) {
        claimingVisit = true;
        currentVisit = await adminApi<EmployeeVisit>(`/visits/${visit.visitId}/assignment`, { method: 'PUT' });
        claimingVisit = false;
        setSelected(currentVisit);
        await refreshVisits();
      }
      const servicesResult = await adminApi<any>(`/visits/${visit.visitId}/services`);
      setServices(unwrapList<ServiceItem>(servicesResult));
      if (!isHistory) await loadProducts(visit, 1, '', 'available');
    } catch (cause) {
      if (claimingVisit) {
        setSelected(null);
        const params = new URLSearchParams(searchParams);
        params.delete('visitId');
        setSearchParams(params, { replace: true });
        await refreshVisits();
        setError('This visit was just claimed by another employee and is no longer in your open list.');
      } else {
        setError(apiError(cause, 'Could not open this visit.'));
      }
    } finally { setLoadingDetail(false); }
  };

  useEffect(() => {
    const rawVisitId = searchParams.get('visitId');
    const visitId = rawVisitId ? Number(rawVisitId) : null;
    if (!visitId) {
      if (selected) {
        setSelected(null); setServices([]); setBranchProducts([]); setError(''); setSuccess('');
        setCompletedServiceIds([]); setFinalKm(''); setCompletionNotes('');
      }
      return;
    }
    if (loading) return;
    const visit = (isHistory ? historyVisits : visits).find(item => item.visitId === visitId && (isHistory || item.serviceDate.slice(0, 10) === localToday()));
    if (visit && selected?.visitId !== visitId) void openVisit(visit);
  }, [searchParams, loading, visits, historyVisits, isHistory, selected?.visitId]);

  const addDiagnosisItems = () => {
    if (selectedProductIds.length === 0 || !description.trim()) return;
    const chosenProducts = branchProducts.filter(item => selectedProductIds.includes(item.productId));
    const alreadyAdded = new Set([...drafts.map(item => item.productId), ...services.map(item => item.product?.productId).filter((id): id is number => typeof id === 'number')]);
    const newItems = chosenProducts.filter(item => !alreadyAdded.has(item.productId)).map((item, index) => ({
      localId: Date.now() + index,
      productId: item.productId,
      description: description.trim(),
      severity: productSeverities[item.productId] ?? 'normal',
    }));
    setDrafts(items => [...items, ...newItems]);
    setSelectedProductIds([]); setProductSeverities({}); setDescription(''); setError('');
  };

  const submitDiagnosis = async () => {
    if (!selected || drafts.length === 0) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const result = await adminApi<{ status?: string; Status?: string; skippedItemCount?: number; SkippedItemCount?: number }>(`/visits/${selected.visitId}/diagnosis`, {
        method: 'PUT',
        body: JSON.stringify({
          description: drafts.map(item => item.description).join('; '),
          items: drafts.map(item => ({
            productId: item.productId,
            description: item.description,
            severity: item.severity,
            estimatedCost: branchProducts.find(product => product.productId === item.productId)?.price ?? 0,
          })),
        }),
      });
      const status = result.status ?? result.Status ?? 'PendingCustomerConfirmation';
      const skipped = result.skippedItemCount ?? result.SkippedItemCount ?? 0;
      setSelected({ ...selected, status });
      setDrafts([]);
      const updatedServices = await adminApi<any>(`/visits/${selected.visitId}/services`);
      setServices(unwrapList<ServiceItem>(updatedServices));
      setSuccess(skipped > 0 ? `Diagnosis sent. ${skipped} item(s) were skipped by the backend.` : 'Diagnosis sent to the customer. A notification was created by the backend.');
      await refreshVisits();
    } catch (cause) { setError(apiError(cause, 'Could not submit the diagnosis.')); }
    finally { setBusy(false); }
  };

  const startWork = async () => {
    if (!selected) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const result = await adminApi<EmployeeVisit>(`/visits/${selected.visitId}/status`, { method: 'PUT', body: JSON.stringify({ status: 'InProgress' }) });
      setSelected({ ...selected, status: result.status ?? (result as any).Status ?? 'InProgress' });
      setSuccess('Work started.');
      await refreshVisits();
    } catch (cause) { setError(apiError(cause, 'Could not start this job.')); }
    finally { setBusy(false); }
  };

  const completeJob = async () => {
    if (!selected || !finalKm || completedServiceIds.length !== services.filter(item => item.approved).length) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const car = await adminApi<{ currentKm?: number; CurrentKm?: number }>(`/cars/${encodeURIComponent(selected.carLicencePlate)}`);
      const databaseKm = Number(car.currentKm ?? car.CurrentKm);
      if (!Number.isFinite(databaseKm)) {
        throw new Error('Could not verify the vehicle’s current mileage. The visit was not completed.');
      }
      if (Number(finalKm) < databaseKm) {
        setError(`Final odometer must be at least ${databaseKm.toLocaleString()} km, the current mileage recorded in the database.`);
        return;
      }

      const result = await adminApi<{ status?: string; Status?: string }>(`/visits/${selected.visitId}/complete`, {
        method: 'PUT',
        body: JSON.stringify({ finalKm: Number(finalKm), completedServiceIds, completionNotes: completionNotes.trim() || null }),
      });
      setSelected({ ...selected, status: result.status ?? result.Status ?? 'Completed' });
      setSuccess('Visit completed and the vehicle mileage was updated.');
      await refreshVisits();
    } catch (cause) { setError(apiError(cause, 'Could not complete this job.')); }
    finally { setBusy(false); }
  };

  const cancelSelectedVisit = async () => {
    if (!selected || normalizeStatus(selected.status) === 'cancelled' || !window.confirm(t.cancelVisitConfirm)) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const result = await adminApi<EmployeeVisit>(`/visits/${selected.visitId}/cancel`, { method: 'POST' });
      const nextStatus = result.status ?? (result as any).Status ?? 'Cancelled';
      setSelected(current => current ? { ...current, status: nextStatus } : null);
      setSuccess(t.visitCancelled);
      setDrafts([]);
      await refreshVisits();
    } catch (cause) {
      setError(apiError(cause, 'Could not cancel this visit.'));
    } finally { setBusy(false); }
  };

  const openVisitFromList = (visitId: number) => {
    const params = new URLSearchParams(searchParams);
    params.set('visitId', String(visitId));
    setSearchParams(params);
  };
  const closeVisit = () => {
    const params = new URLSearchParams(searchParams);
    params.delete('visitId');
    setSearchParams(params, { replace: true });
    setSelected(null); setError(''); setSuccess(''); setServices([]); setBranchProducts([]); setCompletedServiceIds([]); setFinalKm(''); setCompletionNotes('');
  };
  const status = normalizeStatus(selected?.status ?? '');
  const approvedServices = services.filter(item => item.approved);
  const customerResponded = ['approved', 'customerconfirmed', 'rejected', 'inprogress', 'completed'].includes(status);
  const rejectedServices = customerResponded ? services.filter(item => !item.approved) : [];
  const rejectedProductIds = new Set(rejectedServices.map(item => item.product?.productId).filter((id): id is number => typeof id === 'number'));
  const serviceDecision = (item: ServiceItem) => item.approved
    ? t.acceptedByCustomer
    : customerResponded ? t.rejectedByCustomer : t.waitingForCustomer;
  const diagnosisStage = status === 'underdiagnosis' || status === 'requested' || status === 'rejected';
  const awaitingCustomer = status === 'pendingcustomerconfirmation';
  const approvedStage = status === 'approved' || status === 'customerconfirmed';
  const workStage = status === 'inprogress';
  const completedStage = status === 'completed' || status === 'cancelled';
  const filteredProducts = branchProducts;
  const customerSelectedProductIds = new Set(services.filter(item => item.approved).map(item => item.product?.productId).filter((id): id is number => typeof id === 'number'));

  if (selected) return <div key={`visit-detail-${selected.visitId}`} className="page-in visit-detail-view w-full min-w-0 p-3 sm:p-6 max-w-5xl mx-auto overflow-x-hidden">
    <div className="flex flex-wrap items-start gap-3 mb-5 min-w-0"><button onClick={closeVisit} className="btn btn-secondary btn-sm flex-shrink-0">← {isHistory ? t.backToHistory : t.backToOpenVisits}</button><div className="flex-1 min-w-0"><h1 className="font-bold text-xl break-words" style={{ color: 'var(--text)' }}>{selected.bookingReference}</h1><p className="text-sm mt-1 break-words" style={{ color: 'var(--text-3)' }}>{selected.carCompany} {selected.carModel} · {selected.carLicencePlate} · {selected.serviceDate}</p></div><VisitStatusBadge status={selected.status} />{status !== 'cancelled' && <button type="button" onClick={() => void cancelSelectedVisit()} disabled={busy || loadingDetail} className="btn btn-ghost btn-sm text-red-500">{busy ? t.cancellingVisit : t.cancelVisit}</button>}</div>
    {error && <div className="card mb-4 text-sm" role="alert" style={{ color: 'var(--sos)' }}>{error}</div>}
    {success && <div className="card mb-4 text-sm" role="status" style={{ color: 'var(--s-completed)' }}>{success}</div>}
    {loadingDetail ? <div className="card min-w-0 text-sm" style={{ color: 'var(--text-3)' }}>{t.loadingVisitProducts}</div> : <div className="grid min-w-0 grid-cols-1 lg:grid-cols-5 gap-4">
      <section className="card min-w-0 lg:col-span-2"><h2 className="font-bold mb-3" style={{ color: 'var(--text)' }}>{t.visitInformation}</h2><div className="space-y-2 text-sm"><div className="flex justify-between gap-2 min-w-0"><span className="flex-shrink-0" style={{ color: 'var(--text-3)' }}>{t.vehicle}</span><span className="min-w-0 break-words text-right" style={{ color: 'var(--text)' }}>{selected.carCompany} {selected.carModel}</span></div><div className="flex justify-between gap-2 min-w-0"><span className="flex-shrink-0" style={{ color: 'var(--text-3)' }}>{t.plate}</span><span className="min-w-0 break-all font-mono text-right" style={{ color: 'var(--text)' }}>{selected.carLicencePlate}</span></div><div className="flex justify-between gap-2 min-w-0"><span className="flex-shrink-0" style={{ color: 'var(--text-3)' }}>{t.branch}</span><span className="min-w-0 break-words text-right" style={{ color: 'var(--text)' }}>{translateBranchName(selected.branchName, lang)}</span></div><div className="flex justify-between gap-2"><span style={{ color: 'var(--text-3)' }}>{t.servicesLabel}</span><span style={{ color: 'var(--text)' }}>{services.length}</span></div></div>
        <h3 className="font-semibold text-sm mt-5 mb-2">{t.customerDecisions}</h3>{services.length === 0 ? <p className="text-xs" style={{ color: 'var(--text-3)' }}>{t.noAttachedServices}</p> : <div className="space-y-2">{services.map(item => <div key={item.serviceId} className="rounded-xl p-3" style={{ background: 'var(--surface-2)' }}><div className="flex justify-between gap-2"><span className="text-sm font-medium" style={{ color: 'var(--text)' }}>{item.product?.name ?? item.description}</span><span className="text-xs font-mono" style={{ color: 'var(--primary)' }}>EGP {item.product?.price ?? 0}</span></div><div className="text-xs mt-1" style={{ color: 'var(--text-3)' }}>{displayServiceDescription(item.description) && <>{displayServiceDescription(item.description)} · </>}{item.statusService}</div><span className="inline-block mt-2 rounded-full px-2 py-0.5 text-xs font-semibold" style={item.approved ? { background: 'var(--s-completed-bg)', color: 'var(--s-completed)' } : customerResponded ? { background: 'rgba(220,38,38,0.1)', color: 'var(--sos)' } : { background: 'rgba(217,119,6,0.13)', color: '#B45309' }}>{serviceDecision(item)}</span></div>)}</div>}
      </section>

      <section className="card min-w-0 lg:col-span-3">
        {diagnosisStage && <>
          <h2 className="font-bold mb-1" style={{ color: 'var(--text)' }}>{status === 'rejected' ? t.reviseDiagnosis : t.submitDiagnosis}</h2><p className="text-sm mb-4" style={{ color: 'var(--text-3)' }}>{status === 'rejected' ? t.diagnosisRejectedHelp : `${t.addRecommendations} (${translateBranchName(selected.branchName, lang)})`}</p>
          <div className="mb-4">
            <div className="flex items-center justify-between gap-2 mb-2">
              <label htmlFor="diagnosis-product-search" className="text-xs font-medium" style={{ color: 'var(--text-3)' }}>{t.branchProducts}</label>
              <span className="text-xs" style={{ color: 'var(--text-4)' }}>{selectedProductIds.length} {t.selected} · {t.page} {productPage} / {productTotalPages}</span>
            </div>
            <div className="flex gap-2 mb-3" role="group" aria-label={t.filterProductsAvailability}>
              {([{ value: 'available', label: t.available }, { value: 'outOfStock', label: lang === 'ar' ? 'غير متوفر' : 'Out of stock' }] as const).map(option => <button key={option.value} type="button" aria-pressed={productStockFilter === option.value} className={`btn btn-sm ${productStockFilter === option.value ? 'btn-primary' : 'btn-secondary'}`} onClick={() => { setProductStockFilter(option.value); setProductPage(1); if (selected) void loadProducts(selected, 1, productSearch, option.value); }}>{option.label}</button>)}
            </div>
            <form className="flex gap-2 mb-2" onSubmit={event => { event.preventDefault(); if (selected) void loadProducts(selected, 1, productSearch, productStockFilter); }}>
              <input id="diagnosis-product-search" className="inp w-full" type="search" value={productSearch} onChange={event => setProductSearch(event.target.value)} placeholder={t.searchProducts} aria-label={t.searchProducts} />
              <button className="btn btn-secondary btn-sm" disabled={loadingProducts}>{t.search}</button>
            </form>
            {loadingProducts ? <p className="card text-sm" style={{ color: 'var(--text-3)' }}>{t.loadingProductsShort}</p> : branchProducts.length === 0 ? <p className="card text-sm" style={{ color: 'var(--text-3)' }}>{t.noMatchingProducts}</p> : <>
              <div className="max-h-64 overflow-y-auto rounded-xl border divide-y" style={{ borderColor: 'var(--border)', background: 'var(--surface-2)' }}>
                {filteredProducts.map(item => {
                  const selectedProduct = selectedProductIds.includes(item.productId);
                  const alreadyAdded = drafts.some(draft => draft.productId === item.productId);
                  const customerSelected = customerSelectedProductIds.has(item.productId);
                  const customerRejected = rejectedProductIds.has(item.productId);
                  return <div key={item.productId} className="flex items-center gap-3 px-3 py-2.5" style={{ opacity: alreadyAdded || customerSelected || customerRejected ? 0.6 : 1 }}>
                    <input type="checkbox" checked={selectedProduct} disabled={alreadyAdded || customerSelected || customerRejected || item.quantity <= 0} onChange={() => setSelectedProductIds(current => selectedProduct ? current.filter(id => id !== item.productId) : [...current, item.productId])} aria-label={`${lang === 'ar' ? 'اختر' : 'Select'} ${item.name}`} />
                    <span className="flex-1 min-w-0"><span className="block truncate text-sm font-medium" style={{ color: 'var(--text)' }}>{item.name}{customerRejected ? ` · ${t.rejectedByCustomer}` : customerSelected ? ` · ${t.acceptedByCustomer}` : alreadyAdded ? ` · ${t.added}` : ''}</span><span className="block text-xs font-mono" style={{ color: 'var(--text-3)' }}>EGP {item.price} · {item.quantity > 0 ? `${item.quantity} ${t.inStock}` : (lang === 'ar' ? 'غير متوفر' : 'Out of stock')}</span></span>
                    {selectedProduct && <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-3)' }}><span className="hidden sm:inline">{t.severity}</span><select className="inp" value={productSeverities[item.productId] ?? 'normal'} onChange={event => setProductSeverities(current => ({ ...current, [item.productId]: event.target.value as DiagnosisDraft['severity'] }))}><option value="normal">{t.normal}</option><option value="warning">{t.warning}</option><option value="critical">{t.critical}</option></select></label>}
                  </div>;
                })}
              </div>
              <div className="flex items-center justify-between gap-2 mt-2"><span className="text-xs" style={{ color: 'var(--text-4)' }}>25 {t.products} / {t.page} · {productStockFilter === 'available' ? t.availableSelectable : t.outOfStockViewOnly}</span><div className="flex gap-2"><button type="button" className="btn btn-secondary btn-sm" disabled={loadingProducts || productPage <= 1} onClick={() => selected && void loadProducts(selected, productPage - 1, productSearch, productStockFilter)}>{t.previous}</button><button type="button" className="btn btn-secondary btn-sm" disabled={loadingProducts || productPage >= productTotalPages} onClick={() => selected && void loadProducts(selected, productPage + 1, productSearch, productStockFilter)}>{t.nextPage}</button></div></div>
            </>}
          <p className="text-xs mt-2" style={{ color: 'var(--text-4)' }}>{lang === 'ar' ? 'يُضاف كل منتج مختار كبند خدمة مستقل بدرجة خطورة خاصة به.' : 'Each selected product becomes its own service line with its own severity.'}</p>
          </div>
          <label className="block text-xs mb-3" style={{ color: 'var(--text-3)' }}>{t.recommendation}<textarea className="inp mt-1 w-full" rows={2} value={description} onChange={event => setDescription(event.target.value)} placeholder={t.describeIssue} /></label>
          <button type="button" className="btn btn-secondary btn-sm" disabled={selectedProductIds.length === 0 || !description.trim()} onClick={addDiagnosisItems}>{t.addSelectedProducts}</button>
          {drafts.length > 0 && <div className="space-y-2 mt-4">{drafts.map(item => { const product = branchProducts.find(row => row.productId === item.productId); return <div key={item.localId} className="flex items-start gap-3 p-3 rounded-xl" style={{ background: 'var(--surface-2)' }}><div className="flex-1"><div className="font-semibold text-sm" style={{ color: 'var(--text)' }}>{product?.name} · EGP {product?.price}</div><div className="text-sm mt-1" style={{ color: 'var(--text-2)' }}>{item.description}</div><div className="text-xs mt-1 capitalize" style={{ color: 'var(--text-3)' }}>{t[item.severity]}</div></div><button className="btn btn-ghost btn-sm" aria-label={t.removeRecommendation} onClick={() => setDrafts(current => current.filter(draft => draft.localId !== item.localId))}>{t.removeRecommendation}</button></div>; })}</div>}
          <button className="btn btn-primary w-full mt-4" disabled={busy || drafts.length === 0} onClick={() => void submitDiagnosis()}>{busy ? t.submitting : t.submitDiagnosisNotify}</button>
          {approvedServices.length > 0 && <div className="mt-4 pt-4 border-t" style={{ borderColor: 'var(--border)' }}>
            <p className="text-xs mb-2" style={{ color: 'var(--text-3)' }}>{t.optionalProductsHelp}</p>
            <button type="button" className="btn btn-secondary w-full" disabled={busy} onClick={() => void startWork()}>{busy ? t.starting : t.noExtraProductsStart}</button>
          </div>}
        </>}

        {awaitingCustomer && <div className="rounded-xl p-4" style={{ background: 'var(--primary-light)' }}><h2 className="font-bold" style={{ color: 'var(--text)' }}>{t.waitingCustomerDecision}</h2><p className="text-sm mt-1" style={{ color: 'var(--text-3)' }}>{t.diagnosisSentHelp}</p></div>}

        {approvedStage && <><h2 className="font-bold mb-2" style={{ color: 'var(--text)' }}>{t.decisionsReceived}</h2><p className="text-sm mb-4" style={{ color: 'var(--text-3)' }}>{approvedServices.length} {lang === 'ar' ? 'خدمة مقبولة جاهزة للتنفيذ' : t.readyForWork}{rejectedServices.length ? `؛ ${rejectedServices.length} ${t.rejectedExcluded}` : ''}. {lang === 'ar' ? 'ابدأ العمل لتسجيل الخدمات المقبولة كمكتملة.' : 'Start work to mark accepted items complete.'}</p><button className="btn btn-primary" disabled={busy || approvedServices.length === 0} onClick={() => void startWork()}>{busy ? t.starting : t.startAcceptedWork}</button></>}

        {workStage && <><div className="flex items-start justify-between gap-3 mb-4"><div><h2 className="font-bold" style={{ color: 'var(--text)' }}>{t.workInProgress}</h2><p className="text-sm mt-1" style={{ color: 'var(--text-3)' }}>{t.markServiceComplete}</p></div><span className="text-xs font-mono" style={{ color: 'var(--text-3)' }}>{completedServiceIds.length}/{approvedServices.length} {t.servicesComplete}</span></div>
          <div className="space-y-2 mb-4">{approvedServices.map(item => { const done = completedServiceIds.includes(item.serviceId); return <button key={item.serviceId} type="button" onClick={() => setCompletedServiceIds(current => done ? current.filter(id => id !== item.serviceId) : [...current, item.serviceId])} className="w-full flex items-center gap-3 p-3 rounded-xl text-left" style={{ background: done ? 'var(--s-completed-bg)' : 'var(--surface-2)', border: `1px solid ${done ? 'var(--s-completed)' : 'var(--border)'}` }}><span className="w-5 h-5 rounded border-2 flex items-center justify-center" style={{ background: done ? 'var(--s-completed)' : 'transparent', borderColor: done ? 'var(--s-completed)' : 'var(--border)' }}>{done && <Icon name="check" size={14} />}</span><span className="flex-1 text-sm" style={{ color: 'var(--text)' }}>{item.product?.name ?? item.description}</span><span className="text-xs font-mono" style={{ color: 'var(--text-3)' }}>EGP {item.product?.price ?? 0}</span></button>; })}</div>
          <div className="grid sm:grid-cols-2 gap-3 mb-3"><label className="text-xs" style={{ color: 'var(--text-3)' }}>{t.finalOdometer}<input className="inp mt-1" type="number" min="0" step="1" value={finalKm} onChange={event => setFinalKm(event.target.value)} /></label><label className="text-xs" style={{ color: 'var(--text-3)' }}>{t.completionNotes}<input className="inp mt-1" value={completionNotes} onChange={event => setCompletionNotes(event.target.value)} /></label></div>
          <button className="btn btn-primary w-full" disabled={busy || !finalKm || completedServiceIds.length !== approvedServices.length} onClick={() => void completeJob()}>{busy ? t.completing : t.completeVisit}</button>
        </>}

        {completedStage && <div className="rounded-xl p-4" style={{ background: 'var(--s-completed-bg)', color: 'var(--s-completed)' }}><h2 className="font-bold">{t.visitClosed}</h2><p className="text-sm mt-1">{t.visitReadOnly}</p></div>}
        {!diagnosisStage && !awaitingCustomer && !approvedStage && !workStage && !completedStage && <div className="card text-sm" style={{ color: 'var(--text-3)' }}>{t.notEmployeeAction}</div>}
      </section>
    </div>}
  </div>;

  const listVisits = isHistory ? historyVisits : visits.filter(visit => visit.serviceDate.slice(0, 10) === localToday());
  const sortedVisits = [...listVisits].sort((a, b) => new Date(b.serviceDate).getTime() - new Date(a.serviceDate).getTime());
  return <div className="page-in p-4 sm:p-6 max-w-6xl mx-auto">
    <div className="flex flex-wrap items-end justify-between gap-3 mb-5"><div><h1 className="font-bold text-2xl" style={{ color: 'var(--text)' }}>{isHistory ? t.visitHistory : t.todaysVisits}</h1><p className="text-sm mt-1" style={{ color: 'var(--text-3)' }}>{isHistory ? t.completedAssignedVisits : t.branchScheduledCustomers}</p></div><button className="btn btn-secondary btn-sm" onClick={() => void refreshVisits()} disabled={loading}>{t.refreshVisits}</button></div>
    {error && <div className="card mb-4 text-sm" role="status" style={{ color: 'var(--text-2)' }}>{error}</div>}
    {listError && <div className="card mb-4 text-sm" role="alert" style={{ color: 'var(--sos)' }}>{listError}</div>}
    {loading ? <div className="card text-sm" style={{ color: 'var(--text-3)' }}>{t.loadingVisitsSimple}</div>
      : sortedVisits.length === 0 ? <div className="card"><EmptyState icon="" title={isHistory ? t.noCompletedVisits : t.noVisitsScheduled} desc={isHistory ? t.completedVisitsAppear : t.todaysVisitsAppear} /></div>
      : <div className="grid md:grid-cols-2 gap-3">{sortedVisits.map(visit => <button key={visit.visitId} type="button" onClick={() => openVisitFromList(visit.visitId)} className="card card-hover text-left" disabled={loadingDetail}>
        <div className="flex items-start gap-3"><span className="w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}><Icon name="car" size={21} /></span><span className="flex-1 min-w-0"><span className="flex items-center justify-between gap-2"><span className="font-bold text-sm truncate" style={{ color: 'var(--text)' }}>{visit.bookingReference}</span><VisitStatusBadge status={visit.status} /></span><span className="block text-sm mt-2" style={{ color: 'var(--text)' }}>{visit.carCompany} {visit.carModel}</span><span className="block text-xs mt-1 font-mono" style={{ color: 'var(--text-3)' }}>{visit.carLicencePlate} · {visit.serviceDate}</span><span className="block text-xs mt-1" style={{ color: 'var(--text-3)' }}>{translateBranchName(visit.branchName, lang)} · <bdi dir="ltr">{visit.serviceCount}</bdi> {t.services}{!visit.employeeId ? ` · ${t.unassigned}` : ''}</span></span><Icon name="info" size={17} /></div>
      </button>)}</div>}
  </div>;
}
