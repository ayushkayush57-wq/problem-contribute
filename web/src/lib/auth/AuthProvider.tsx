import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { get, http, post } from '@/lib/api/client';
import { adoptTokenResponse, getPrincipal, getToken, logout as doLogout, onSessionLost, refresh, subscribe, type Principal } from './session';

export interface StaffMe { id: string; email: string; fullName: string; roles: string[]; permissions: string[]; mfaAt: number | null }
type Status = 'loading' | 'authenticated' | 'anonymous';
interface AuthCtx {
  status: Status; principal: Principal | null; staff: StaffMe | null;
  can: (perm: string | string[]) => boolean;
  /** Staff: step 1. Returns the MFA challenge. */
  staffLogin: (email: string, password: string) => Promise<{ mfaToken: string; mfa: 'ENROLL' | 'VERIFY' | 'NONE' }>;
  staffMfaEnroll: (mfaToken: string) => Promise<{ secret: string; otpauthUrl: string }>;
  staffMfaVerify: (mfaToken: string, code: string) => Promise<void>;
  portalLogin: (email: string, password: string) => Promise<void>;
  /** Lender / insurer portal step 1; continue with staffMfaEnroll / staffMfaVerify (same TOTP endpoints). */
  partnerLogin: (email: string, password: string) => Promise<{ mfaToken: string; mfa: 'ENROLL' | 'VERIFY' }>;
  /** SMS channel: { phone }. Email channel: { phone, email } to sign in / sign up, or { email } alone. */
  customerOtpRequest: (id: CustomerOtpIdentity) => Promise<{ expiresInSeconds: number; channel?: 'sms' | 'email'; sentTo?: string }>;
  customerOtpVerify: (id: CustomerOtpIdentity, code: string, name?: string) => Promise<{ isNew: boolean }>;
  logout: () => Promise<void>;
}
export interface CustomerOtpIdentity { phone?: string; email?: string }
const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const principal = useSyncExternalStore(subscribe, getPrincipal);
  const token = useSyncExternalStore(subscribe, getToken);
  const [booted, setBooted] = useState(false);
  const [staffRaw, setStaffRaw] = useState<StaffMe | null>(null);

  useEffect(() => {
    onSessionLost(() => { qc.clear(); setStaffRaw(null); });
    void refresh({ boot: true }).finally(() => setBooted(true));
  }, [qc]);

  // Staff permissions come from GET /admin/me (added to the backend for this UI). Never trusted for security, only for UX.
  useEffect(() => {
    if (principal?.type !== 'STAFF') return;
    let live = true;
    get<StaffMe>('/admin/me').then((m) => { if (live) setStaffRaw(m); }).catch(() => { if (live) setStaffRaw(null); });
    return () => { live = false; };
  }, [principal?.id, principal?.type]);
  // Only expose the profile that belongs to the current session (guards against a stale value after account switch).
  const staff = principal?.type === 'STAFF' && staffRaw?.id === principal.id ? staffRaw : null;

  const status: Status = !booted ? 'loading' : token && principal ? 'authenticated' : 'anonymous';
  const perms = useMemo(() => new Set(staff?.permissions ?? []), [staff]);
  const can = useCallback((p: string | string[]) => {
    if (perms.has('*')) return true;
    return (Array.isArray(p) ? p : [p]).every((x) => perms.has(x));
  }, [perms]);

  const value = useMemo<AuthCtx>(() => ({
    status, principal, staff, can,
    staffLogin: async (email, password) => {
      const d = (await http.post('/auth/login', { email, password }, { skipAuthRefresh: true } as never)).data;
      // Local dev servers started with DEV_STAFF_PASSWORD_ONLY answer with tokens directly (never in production).
      if (d.accessToken) { qc.clear(); adoptTokenResponse(d); return { mfaToken: '', mfa: 'NONE' as const }; }
      return d;
    },
    staffMfaEnroll: async (mfaToken) => (await http.post('/auth/mfa/enroll', { mfaToken }, { skipAuthRefresh: true } as never)).data,
    staffMfaVerify: async (mfaToken, code) => { qc.clear(); adoptTokenResponse((await http.post('/auth/mfa/verify', { mfaToken, code }, { skipAuthRefresh: true } as never)).data); },
    portalLogin: async (email, password) => { qc.clear(); adoptTokenResponse((await http.post('/portal/auth/login', { email, password }, { skipAuthRefresh: true } as never)).data); },
    partnerLogin: async (email, password) => (await http.post('/partner/auth/login', { email, password }, { skipAuthRefresh: true } as never)).data,
    customerOtpRequest: (id) => post('/customer/auth/otp/request', id),
    customerOtpVerify: async (id, code, name) => {
      qc.clear();
      const r = (await http.post('/customer/auth/otp/verify', { ...id, code, ...(name ? { name } : {}) }, { skipAuthRefresh: true } as never)).data;
      adoptTokenResponse(r);
      return { isNew: !!r.data?.customer?.isNew };
    },
    logout: async () => { await doLogout(); qc.clear(); setStaffRaw(null); },
  }), [status, principal, staff, can, qc]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useAuth = () => { const c = useContext(Ctx); if (!c) throw new Error('useAuth outside AuthProvider'); return c; };
