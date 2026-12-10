const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) || 'https://localhost:7260').replace(/\/$/, '');

export function expireSession() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('csms:session-expired'));
}

export async function authorizedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, init);
  if (response.status === 401) expireSession();
  return response;
}

function fieldLabel(field: string): string {
  const known: Record<string, string> = {
    ConfirmPassword: 'Password confirmation',
    NewPassword: 'New password',
    CurrentPassword: 'Current password',
    PhoneNumber: 'Phone number',
    FullName: 'Full name',
    BranchId: 'Branch',
  };
  if (known[field]) return known[field];
  return field.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, character => character.toUpperCase());
}

function friendlyValidationMessage(message: string, field?: string): string {
  const normalized = message.toLowerCase();
  const label = field ? fieldLabel(field) : 'Password';
  if (normalized.includes('only letters, numbers') || normalized.includes('invalidpasswordformat')) {
    return `${label} must be at least 8 characters, include @, #, or !, and use only letters, numbers, and those symbols.`;
  }
  if (normalized.includes('non alphanumeric') || normalized.includes('non-alphanumeric') || normalized.includes('special character')) {
    return `${label} must include a special character, such as ! or #.`;
  }
  if (normalized.includes('at least one digit') || normalized.includes('one number')) {
    return `${label} must include at least one number.`;
  }
  if (normalized.includes('at least one uppercase')) {
    return `${label} must include at least one uppercase letter.`;
  }
  if (normalized.includes('at least one lowercase')) {
    return `${label} must include at least one lowercase letter.`;
  }
  if (normalized.includes('do not match') || normalized.includes('does not match')) {
    return 'The new password and confirmation do not match.';
  }
  if (normalized.includes('current password is incorrect') || normalized.includes('incorrect current password')) {
    return 'The current password is incorrect. Check it and try again.';
  }
  if (normalized.includes('invalid email or password') || normalized.includes('invalid credentials')) {
    return 'The email or password is incorrect. Check your details and try again.';
  }
  if (/^(invalid input(?: data)?|invalid data|validation failed|bad request)[.!]?$/i.test(message.trim())) {
    return 'Some information is missing or invalid. Review the form and try again.';
  }
  if (normalized.includes('does not match the regular expression') || normalized.includes('regular expression')) {
    return `${field ? fieldLabel(field) : 'This value'} is not in the expected format. Check it and try again.`;
  }
  if (normalized.includes('must be a valid date') || normalized.includes('not a valid date')) {
    return `${field ? fieldLabel(field) : 'This value'} must be a valid date.`;
  }
  if (normalized.includes('must be a number') || normalized.includes('not a valid number')) {
    return `${field ? fieldLabel(field) : 'This value'} must be a valid number.`;
  }
  if (normalized.includes('one or more validation errors occurred')) return '';
  if (/required/.test(normalized)) return `${label} is required.`;
  if (normalized.includes('valid email')) return 'Enter a valid email address.';
  const minLength = normalized.match(/minimum length of ['\"]?(\d+)/) ?? normalized.match(/at least (\d+) characters?/);
  if (minLength) return `${label} must be at least ${minLength[1]} characters.`;
  const maxLength = normalized.match(/maximum length of ['\"]?(\d+)/) ?? normalized.match(/no more than (\d+) characters?/);
  if (maxLength) return `${label} must be no more than ${maxLength[1]} characters.`;
  return message.trim();
}

function validationMessages(value: unknown, field?: string): string[] {
  if (typeof value === 'string') {
    if (!value.trim()) return [];
    const message = friendlyValidationMessage(value.trim(), field);
    return message ? [message] : [];
  }
  if (Array.isArray(value)) return value.flatMap(item => validationMessages(item, field));
  if (!value || typeof value !== 'object') return [];

  const record = value as Record<string, unknown>;
  const message = record.errorMessage ?? record.ErrorMessage ?? record.message ?? record.Message;
  if (typeof message === 'string' && message.trim()) {
    const friendly = friendlyValidationMessage(message.trim(), field);
    return friendly ? [friendly] : [];
  }
  const nested = record.errors ?? record.Errors;
  return nested === undefined ? [] : validationMessages(nested, field);
}

export function formatApiError(body: any, status?: number, fallback?: string): string {
  if (typeof body === 'string' && body.trim()) {
    const raw = body.trim();
    const technical = /(?:Exception| at [\w.]+\(|<html|<!doctype|stack trace)/i.test(raw);
    if (!technical) {
      const friendly = friendlyValidationMessage(raw);
      if (friendly) return friendly;
    }
    return fallback ?? statusFallback(status);
  }
  const errors = body?.errors ?? body?.Errors;
  if (Array.isArray(errors)) {
    const messages = validationMessages(errors);
    if (messages.length) return messages.join(' · ');
  } else if (errors && typeof errors === 'object') {
    const messages = Object.entries(errors).flatMap(([field, value]) =>
      validationMessages(value, field).map(message =>
        message.toLowerCase().startsWith(fieldLabel(field).toLowerCase()) ? message : `${fieldLabel(field)}: ${message}`,
      ),
    );
    if (messages.length) return messages.join(' · ');
  }

  // Some endpoints return ModelState directly instead of wrapping it in ProblemDetails.errors.
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const reserved = new Set(['type', 'title', 'status', 'traceid', 'detail', 'instance']);
    const modelStateMessages = Object.entries(body)
      .filter(([field]) => !reserved.has(field.toLowerCase()))
      .flatMap(([field, value]) => validationMessages(value, field).map(message =>
        message.toLowerCase().startsWith(fieldLabel(field).toLowerCase()) ? message : `${fieldLabel(field)}: ${message}`,
      ));
    if (modelStateMessages.length) return modelStateMessages.join(' · ');
  }

  const message = body?.message ?? body?.Message ?? body?.detail ?? body?.title;
  if (typeof message === 'string' && message.trim()) {
    const friendly = friendlyValidationMessage(message.trim());
    if (friendly) return friendly;
  }
  return fallback ?? statusFallback(status);
}

function statusFallback(status?: number): string {
  if (status === 400 || status === 422) return 'Some information is missing or invalid. Review the form and try again.';
  if (status === 401) return 'Your sign-in details are incorrect or your session has expired. Sign in again.';
  if (status === 403) return 'You do not have permission to do that.';
  if (status === 404) return 'The requested information could not be found. Refresh the page and try again.';
  if (status === 409) return 'This information has changed or is already in use. Refresh the page and try again.';
  if (status && status >= 500) return 'The service could not save your changes. Please try again in a moment.';
  return 'Something went wrong. Please review your information and try again.';
}

export async function readApiError(response: Response, fallback?: string): Promise<string> {
  const raw = await response.text();
  let body: unknown = raw;
  if (raw) {
    try { body = JSON.parse(raw); } catch { /* Keep the plain-text response. */ }
  }
  return formatApiError(body, response.status, fallback);
}

export async function adminApi<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem('csms.token');
  if (!token) {
    expireSession();
    throw new Error('Your session has expired. Sign in again.');
  }

  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

  const response = await authorizedFetch(`${API_BASE}${path}`, { ...init, headers });
  const raw = await response.text();
  let body: any = null;
  if (raw) {
    try { body = JSON.parse(raw); } catch { body = raw; }
  }
  if (!response.ok) {
    throw new Error(formatApiError(body, response.status));
  }
  return body as T;
}

export function unwrapList<T>(value: any): T[] {
  const candidate = value?.data ?? value?.Data ?? value;
  return Array.isArray(candidate) ? candidate as T[] : [];
}

export function unwrapReport<T>(value: any): T[] {
  const candidate = value?.data ?? value?.Data ?? value;
  return Array.isArray(candidate) ? candidate as T[] : [];
}
