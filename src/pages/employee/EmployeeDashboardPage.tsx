import { useNavigate, useOutletContext } from 'react-router-dom';
import { VisitStatusBadge } from '../../components/visits/VisitStatusBadge';
import { Icon } from '../../components/ui/Icon';
import { ROUTES } from '../../routes/paths';
import type { EmployeeOutletContext } from '../../components/layout/EmployeeLayout';
import { useT } from '../../i18n/useT';
import { useTheme } from '../../context/ThemeContext';
import { translateBranchName } from '../../i18n/translations';

const keyOf = (status: string) => status.toLowerCase().replace(/[^a-z]/g, '');
const localToday = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

export default function EmployeeDashboardPage() {
  const navigate = useNavigate();
  const t = useT();
  const { lang } = useTheme();
  const { visits, loading, error, refreshVisits } = useOutletContext<EmployeeOutletContext>();
  const todayVisits = visits.filter(visit => visit.serviceDate.slice(0, 10) === localToday());
  const pending = todayVisits.filter(visit => ['requested', 'underdiagnosis'].includes(keyOf(visit.status)));
  const waiting = todayVisits.filter(visit => keyOf(visit.status) === 'pendingcustomerconfirmation');
  const approved = todayVisits.filter(visit => keyOf(visit.status) === 'approved');
  const inProgress = todayVisits.filter(visit => keyOf(visit.status) === 'inprogress');
  const active = [...inProgress, ...approved][0];
  const openVisit = (visitId: number) => navigate(`${ROUTES.employee.visits}?visitId=${visitId}`);

  return <div className="page-in p-4 sm:p-6 max-w-6xl mx-auto">
    <div className="flex flex-wrap items-start justify-between gap-3 mb-6">
      <div><h1 className="font-bold text-2xl" style={{ color: 'var(--text)' }}>{t.employeeDashboard}</h1><p className="text-sm mt-1" style={{ color: 'var(--text-3)' }}>{visits[0]?.branchName ? `${lang === 'ar' ? 'الفرع:' : 'Branch:'} ${translateBranchName(visits[0].branchName, lang)} · ${lang === 'ar' ? 'زيارات اليوم' : 'Today’s visits'}` : t.branchTodayVisits}</p></div>
      <div className="flex gap-2"><button className="btn btn-secondary btn-sm" onClick={() => void refreshVisits()} disabled={loading}>{t.refresh}</button><button className="btn btn-primary btn-sm" onClick={() => navigate(ROUTES.employee.visits)}>{t.openVisitsAction}</button></div>
    </div>
    {error && <div className="card mb-4 flex items-center justify-between gap-3 text-sm" role="alert" style={{ color: 'var(--sos)' }}><span>{error}</span><button className="btn btn-secondary btn-sm" onClick={() => void refreshVisits()}>{t.retry}</button></div>}
    {active && <button onClick={() => openVisit(active.visitId)} className="card w-full text-left card-hover mb-5 flex items-center gap-3" style={{ borderLeft: '4px solid var(--primary)' }}>
      <span className="w-11 h-11 rounded-xl flex items-center justify-center" style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}><Icon name="wrench" size={20} /></span>
      <span className="flex-1 min-w-0"><span className="block font-bold text-sm" style={{ color: 'var(--text)' }}>{t.activeWork} · {active.bookingReference}</span><span className="block text-xs mt-1" style={{ color: 'var(--text-3)' }}>{active.carCompany} {active.carModel} · {active.carLicencePlate}</span></span><VisitStatusBadge status={active.status} />
    </button>}

    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
      {[
        { label: t.needsDiagnosis, value: pending.length, icon: 'info' as const },
        { label: t.awaitingCustomerShort, value: waiting.length, icon: 'bell' as const },
        { label: t.approvedJobs, value: approved.length, icon: 'check' as const },
        { label: t.inProgress, value: inProgress.length, icon: 'wrench' as const },
      ].map(item => <div key={item.label} className="card flex items-center gap-3"><span className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}><Icon name={item.icon} size={19} /></span><span><span className="block font-bold text-xl" style={{ color: 'var(--text)' }}>{loading ? '—' : item.value}</span><span className="block text-xs" style={{ color: 'var(--text-3)' }}>{item.label}</span></span></div>)}
    </div>

    <section className="card">
      <div className="flex items-center justify-between gap-3 mb-4"><div><h2 className="font-bold" style={{ color: 'var(--text)' }}>{t.todayVisitQueue}</h2><p className="text-xs mt-1" style={{ color: 'var(--text-3)' }}>{t.scheduledToday}</p></div><span className="text-xs font-mono" style={{ color: 'var(--text-4)' }}>{todayVisits.length} {t.visitsCount}</span></div>
      {loading ? <p className="text-sm py-6 text-center" style={{ color: 'var(--text-3)' }}>{t.loadingVisitsSimple}</p>
        : todayVisits.length === 0 ? <p className="text-sm py-6 text-center" style={{ color: 'var(--text-3)' }}>{t.noVisitsToday}</p>
        : <div className="space-y-2">{todayVisits.slice(0, 6).map(visit => <button key={visit.visitId} onClick={() => openVisit(visit.visitId)} aria-label={`Open visit ${visit.bookingReference}`} className="group w-full flex items-center gap-3 p-3 rounded-xl text-left cursor-pointer border border-transparent transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--primary)] hover:shadow-md hover:bg-[var(--primary-light)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]" style={{ background: 'var(--surface-2)' }}>
          <span className="font-mono text-xs w-20 flex-shrink-0" style={{ color: 'var(--text-4)' }}>{visit.bookingReference}</span><span className="flex-1 min-w-0"><span className="block truncate text-sm font-medium" style={{ color: 'var(--text)' }}>{visit.carCompany} {visit.carModel} · {visit.carLicencePlate}</span><span className="block text-xs mt-1" style={{ color: 'var(--text-3)' }}>{translateBranchName(visit.branchName, lang)} · <bdi dir="ltr">{visit.serviceDate}</bdi> · <bdi dir="ltr">{visit.serviceCount}</bdi> {lang === 'ar' ? t.service : visit.serviceCount === 1 ? t.service : t.services}</span></span><VisitStatusBadge status={visit.status} /><span className="text-xs font-semibold whitespace-nowrap opacity-60 transition-opacity group-hover:opacity-100" style={{ color: 'var(--primary)' }}>{t.open} {lang === 'ar' ? '←' : '→'}</span>
        </button>)}</div>}
      {todayVisits.length > 6 && <button onClick={() => navigate(ROUTES.employee.visits)} className="btn btn-secondary btn-sm w-full mt-3">{t.seeAllToday} ({todayVisits.length})</button>}
    </section>
  </div>;
}
