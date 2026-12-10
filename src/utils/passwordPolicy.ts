const PASSWORD_POLICY = /^(?=.*[@#!])[\p{L}\p{Nd}@#!]{8,}$/u;

export function isPasswordAllowed(password: string): boolean {
  return PASSWORD_POLICY.test(password);
}

export function passwordPolicyError(password: string, messages: {
  minimum: string;
  allowedCharacters: string;
  specialRequired: string;
}): string {
  if (/[^\p{L}\p{Nd}@#!]/u.test(password)) return messages.allowedCharacters;
  if (password.length < 8) return messages.minimum;
  if (!/[@#!]/.test(password)) return messages.specialRequired;
  return '';
}
