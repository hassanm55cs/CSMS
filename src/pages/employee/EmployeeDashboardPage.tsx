import { useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import { VisitStatusBadge } from '../../components/visits/VisitStatusBadge';
import { Icon } from '../../components/ui/Icon';
import { adminApi } from '../../utils/adminApi';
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
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [visiblePasswords, setVisiblePasswords] = useState({ current: false, new: false, confirm: false });
  const [passwordError, setPasswordError] = useState('');
  const [passwordMessage, setPasswordMessage] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const todayVisits = visits.filter(visit => visit.serviceDate.slice(0, 10) === localToday());
  const pending = todayVisits.filter(visit => ['requested', 'underdiagnosis'].includes(keyOf(visit.status)));
  const waiting = todayVisits.filter(visit => keyOf(visit.status) === 'pendingcustomerconfirmation');
  const approved = todayVisits.filter(visit => keyOf(visit.status) === 'approved');
  const inProgress = todayVisits.filter(visit => keyOf(visit.status) === 'inprogress');
  const active = [...inProgress, ...approved][0];
  const openVisit = (visitId: number) => navigate(`${ROUTES.employee.visits}?visitId=${visitId}`);

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setPasswordError('');
    setPasswordMessage('');
    if (newPassword.length < 10) {
      setPasswordError(t.passwordMinLengthError);
      return;
    }
    if (!/[A-Z]/.test(newPassword)) { setPasswordError(t.passwordNeedsUppercase); return; }
    if (!/[a-z]/.test(newPassword)) { setPasswordError(t.passwordNeedsLowercase); return; }
    if (!/\d/.test(newPassword)) { setPasswordError(t.passwordNeedsNumber); return; }
    if (!/[^A-Za-z0-9]/.test(newPassword)) { setPasswordError(t.passwordNeedsSpecial); return; }
    if (newPassword !== confirmPassword) {
      setPasswordError(t.passwordsMustMatch);
      return;
    }

    setChangingPassword(true);
    try {
      await adminApi('/Employee/change-password', {
        method: 'PUT',
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMessage(t.passwordChangedSuccessfully);
    } catch (cause) {
      setPasswordError(cause instanceof Error ? cause.message : 'Could not change password.');
    } finally {
      setChangingPassword(false);
    }
  };

  const passwordField = (field: 'current' | 'new' | 'confirm', label: string, value: string, setValue: (value: string) => void) => (
    <label className="block text-xs" style={{ color: 'var(--text-3)' }}>
      {label}
      <span className="relative mt-1 block">
        <input
          className="inp"
          style={{ paddingInlineEnd: 44 }}
          type={visiblePasswords[field] ? 'text' : 'password'}
          required
          minLength={field === 'new' ? 10 : undefined}
          value={value}
          onChange={event => setValue(event.target.value)}
        />
        <button
          type="button"
          onClick={() => setVisiblePasswords(current => ({ ...current, [field]: !current[field] }))}
          className="absolute z-10 flex items-center justify-center rounded-lg p-2"
          style={{ insetInlineEnd: 4, top: 'calc(50% + 2px)', transform: 'translateY(-50%)', color: 'var(--text-3)' }}
          aria-label={visiblePasswords[field] ? (lang === 'ar' ? 'إخفاء كلمة المرور' : 'Hide password') : (lang === 'ar' ? 'إظهار كلمة المرور' : 'Show password')}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {visiblePasswords[field]
              ? <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>
              : <><path d="m3 3 18 18" /><path d="M10.6 5.1A11.7 11.7 0 0 1 12 5c6.5 0 10 7 10 7a15 15 0 0 1-3.1 3.9M6.2 6.2C3.5 8 2 12 2 12s3.5 7 10 7c1.2 0 2.3-.2 3.3-.6" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></>}
          </svg>
        </button>
      </span>
    </label>
  );

  return <div className="page-in p-4 sm:p-6 max-w-6xl mx-auto">
    <div className="flex flex-wrap items-start justify-between gap-3 mb-6">
      <div><h1 className="font-bold text-2xl" style={{ color: 'var(--text)' }}>{t.employeeDashboard}</h1><p className="text-sm mt-1" style={{ color: 'var(--text-3)' }}>{visits[0]?.branchName ? `${lang === 'ar' ? 'الفرع:' : 'Branch:'} ${translateBranchName(visits[0].branchName, lang)} · ${lang === 'ar' ? 'زيارات اليوم' : 'Today’s visits'}` : t.branchTodayVisits}</p></div>
      <div className="flex flex-wrap gap-2"><button className="btn btn-secondary btn-sm" onClick={() => void refreshVisits()} disabled={loading}>{t.refresh}</button><button className="btn btn-secondary btn-sm" onClick={() => { setShowPasswordForm(value => !value); setPasswordError(''); setPasswordMessage(''); }}>{t.changePassword}</button><button className="btn btn-primary btn-sm" onClick={() => navigate(ROUTES.employee.visits)}>{t.openVisitsAction}</button></div>
    </div>
    {error && <div className="card mb-4 flex items-center justify-between gap-3 text-sm" role="alert" style={{ color: 'var(--sos)' }}><span>{error}</span><button className="btn btn-secondary btn-sm" onClick={() => void refreshVisits()}>{t.retry}</button></div>}
    {showPasswordForm && <form onSubmit={changePassword} className="card mb-5 grid sm:grid-cols-3 gap-3">
      <h2 className="font-semibold sm:col-span-3" style={{ color: 'var(--text)' }}>{t.changePassword}</h2>
      {passwordField('current', t.currentPassword, currentPassword, setCurrentPassword)}
      {passwordField('new', t.newPassword, newPassword, setNewPassword)}
      <p className="sm:col-span-3 -mt-2 text-xs leading-relaxed" style={{ color: 'var(--text-3)' }}>{t.passwordRequirements}</p>
      {passwordField('confirm', t.confirmNewPassword, confirmPassword, setConfirmPassword)}
      {passwordError && <p className="sm:col-span-3 text-sm" role="alert" style={{ color: 'var(--sos)' }}>{passwordError}</p>}
      {passwordMessage && <p className="sm:col-span-3 text-sm" role="status" style={{ color: 'var(--s-completed)' }}>{passwordMessage}</p>}
      <div className="sm:col-span-3 flex justify-end gap-2">
        <button type="button" className="btn btn-secondary" onClick={() => setShowPasswordForm(false)}>{t.cancel}</button>
        <button type="submit" className="btn btn-primary" disabled={changingPassword}>{changingPassword ? t.updating : t.updatePassword}</button>
      </div>
    </form>}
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
