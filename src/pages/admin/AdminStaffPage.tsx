import { useCallback, useEffect, useState } from 'react';
import { adminApi, unwrapList } from '../../utils/adminApi';
type Branch = { branchId: number; name: string };
type Employee = {
  employeeId: number; fullName: string; email: string; phoneNumber: string; faculty: string;
  yearsOfExperience: number; startingWorkDate: string; salary: number; branchId: number; branchName: string;
};
type Form = { fullName: string; email: string; phoneNumber: string; facultly: string; yearsOfExperince: string; startingWorkDate: string; salary: string; branchId: string; password: string; confirmPassword: string };
const empty = (): Form => ({ fullName: '', email: '', phoneNumber: '', facultly: '', yearsOfExperince: '0', startingWorkDate: new Date().toISOString().slice(0, 10), salary: '', branchId: '', password: '', confirmPassword: '' });
export default function AdminStaffPage() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [form, setForm] = useState<Form>(empty());
  const [visiblePasswords, setVisiblePasswords] = useState({ password: false, confirmPassword: false });
  const [show, setShow] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [employeeResult, branchResult] = await Promise.all([
        adminApi('/Employees?page=1&pageSize=500'),
        adminApi('/branches?page=1&pageSize=100'),
      ]);
      setEmployees(unwrapList<Employee>(employeeResult));
      setBranches(unwrapList<Branch>(branchResult));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load employees.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const beginCreate = () => {
    setEditingId(null);
    setForm(empty());
    setVisiblePasswords({ password: false, confirmPassword: false });
    setError('');
    setMessage('');
    setShow(true);
  };

  const beginEdit = (employee: Employee) => {
    setEditingId(employee.employeeId);
    setForm({
      fullName: employee.fullName,
      email: employee.email,
      phoneNumber: employee.phoneNumber,
      facultly: employee.faculty,
      yearsOfExperince: String(employee.yearsOfExperience),
      startingWorkDate: employee.startingWorkDate,
      salary: String(employee.salary),
      branchId: String(employee.branchId),
      password: '',
      confirmPassword: '',
    });
    setError('');
    setMessage('');
    setShow(true);
  };

  const saveEmployee = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setMessage('');
    if (editingId === null) {
      if (form.password.length < 10) {
        setError('Temporary password must be at least 10 characters.');
        return;
      }
      if (!/[A-Z]/.test(form.password) || !/[a-z]/.test(form.password) || !/\d/.test(form.password) || !/[^A-Za-z0-9]/.test(form.password)) {
        setError('Temporary password must include an uppercase letter, a lowercase letter, a number, and a special character such as ! or #.');
        return;
      }
      if (form.password !== form.confirmPassword) {
        setError('Temporary password and confirmation do not match.');
        return;
      }
    }
    setSaving(true);
    const body = {
      fullName: form.fullName.trim(),
      email: form.email.trim(),
      phoneNumber: form.phoneNumber.trim(),
      facultly: form.facultly.trim(),
      yearsOfExperince: Number(form.yearsOfExperince),
      startingWorkDate: form.startingWorkDate,
      salary: Number(form.salary),
      branchId: Number(form.branchId),
    };

    try {
      if (editingId !== null) {
        await adminApi(`/Employees/${editingId}`, { method: 'PUT', body: JSON.stringify(body) });
        setMessage(`Updated ${body.fullName}.`);
      } else {
        const response = await adminApi<any>('/auth/register/employee', {
          method: 'POST',
          body: JSON.stringify({ ...body, password: form.password, confirmPassword: form.confirmPassword }),
        });
        setMessage(response?.message ?? response?.Message ?? 'Employee registered.');
      }
      setShow(false);
      setEditingId(null);
      setForm(empty());
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : editingId !== null ? 'Could not update employee.' : 'Could not register employee.');
    } finally {
      setSaving(false);
    }
  };

  const field = (key: keyof Form, label: string, type = 'text', required = true) => (
    <label className="text-xs" style={{ color: 'var(--text-3)' }}>
      {label}
      <input className="inp mt-1" type={type} required={required} min={type === 'number' ? 0 : undefined}
        step={key === 'salary' ? '0.01' : type === 'number' ? '1' : undefined}
        value={form[key]} onChange={event => setForm(current => ({ ...current, [key]: event.target.value }))} />
    </label>
  );

  const passwordField = (key: 'password' | 'confirmPassword', label: string) => {
    const visible = visiblePasswords[key];
    return (
      <label className="text-xs" style={{ color: 'var(--text-3)' }}>
        {label}
        <span className="relative mt-1 block">
          <input
            className="inp pr-10"
            type={visible ? 'text' : 'password'}
            required
            minLength={10}
            value={form[key]}
            onChange={event => setForm(current => ({ ...current, [key]: event.target.value }))}
          />
          <button
            type="button"
            onClick={() => setVisiblePasswords(current => ({ ...current, [key]: !current[key] }))}
            className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center justify-center rounded-lg p-2"
            style={{ color: 'var(--text-3)' }}
            aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
            title={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {visible
                ? <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>
                : <><path d="m3 3 18 18" /><path d="M10.6 5.1A11.7 11.7 0 0 1 12 5c6.5 0 10 7 10 7a15 15 0 0 1-3.1 3.9M6.2 6.2C3.5 8 2 12 2 12s3.5 7 10 7c1.2 0 2.3-.2 3.3-.6" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></>}
            </svg>
          </button>
        </span>
      </label>
    );
  };

  return <div className="page-in p-4 sm:p-6">
    <div className="flex items-center justify-between gap-3 mb-5">
      <div>
        <h1 className="font-bold text-xl" style={{ color: 'var(--text)' }}>Employee Directory</h1>
        <p className="text-sm" style={{ color: 'var(--text-3)' }}>Manage employee details, salary, and branch assignment.</p>
      </div>
      <button className="btn btn-primary btn-sm flex-shrink-0" onClick={beginCreate}>Add Employee</button>
    </div>

    {error && <div className="card mb-3 text-sm" role="alert" style={{ color: 'var(--sos)' }}>{error}</div>}
    {message && <div className="card mb-3 text-sm" role="status" style={{ color: 'var(--s-completed)' }}>{message}</div>}

    {show && <form onSubmit={saveEmployee} className="card mb-5 grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
      <h2 className="font-semibold sm:col-span-2 lg:col-span-3">{editingId === null ? 'Register employee' : `Edit employee #${editingId}`}</h2>
      {field('fullName', 'Full name')}
      {field('email', 'Email', 'email')}
      {field('phoneNumber', 'Phone', 'tel')}
      {field('facultly', 'Faculty')}
      {field('yearsOfExperince', 'Years of experience', 'number')}
      {field('startingWorkDate', 'Starting work date', 'date')}
      {field('salary', 'Salary', 'number')}
      <label className="text-xs" style={{ color: 'var(--text-3)' }}>
        Branch
        <select className="inp mt-1" required value={form.branchId} onChange={event => setForm(current => ({ ...current, branchId: event.target.value }))}>
          <option value="">Select branch</option>
          {branches.map(branch => <option key={branch.branchId} value={branch.branchId}>{branch.name}</option>)}
        </select>
      </label>
      {editingId === null && <>
        {passwordField('password', 'Temporary password')}{passwordField('confirmPassword', 'Confirm password')}
        <p className="sm:col-span-2 lg:col-span-3 text-xs" style={{ color: 'var(--text-3)' }}>Use at least 10 characters, including uppercase and lowercase letters, a number, and a special character such as ! or #.</p>
      </>}
      <div className="sm:col-span-2 lg:col-span-3 flex justify-end gap-2">
        <button type="button" className="btn btn-secondary" onClick={() => { setShow(false); setEditingId(null); }}>Cancel</button>
        <button className="btn btn-primary" disabled={saving}>
          {saving ? editingId === null ? 'Registering…' : 'Saving…' : editingId === null ? 'Register Employee' : 'Save changes'}
        </button>
      </div>
    </form>}

    {loading ? <div className="card text-sm">Loading employees…</div>
      : employees.length === 0 ? <div className="card text-sm" style={{ color: 'var(--text-3)' }}>No employees found.</div>
      : <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {employees.map(employee => <article key={employee.employeeId} className="card min-w-0">
          <div className="flex items-start justify-between gap-3 mb-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm text-white flex-shrink-0" style={{ background: 'var(--primary)' }}>
                {employee.fullName.split(' ').map(part => part[0]).join('').slice(0, 2)}
              </div>
              <div className="min-w-0">
                <h2 className="font-semibold text-sm truncate" style={{ color: 'var(--text)' }}>{employee.fullName}</h2>
                <p className="text-xs" style={{ color: 'var(--text-3)' }}>Employee #{employee.employeeId}</p>
              </div>
            </div>
            <button type="button" className="btn btn-secondary btn-sm flex-shrink-0" onClick={() => beginEdit(employee)}>Edit</button>
          </div>
          <dl className="text-xs space-y-1 break-words" style={{ color: 'var(--text-3)' }}>
            <div>{employee.branchName}</div>
            <div>{employee.email}</div>
            <div>{employee.phoneNumber}</div>
            <div>{employee.faculty} · {employee.yearsOfExperience} years experience</div>
            <div>Salary: EGP {employee.salary.toLocaleString()}</div>
            <div>Started {employee.startingWorkDate}</div>
          </dl>
        </article>)}
      </div>}
  </div>;
}
