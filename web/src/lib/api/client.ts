import axios, { AxiosError, type AxiosRequestConfig } from 'axios';

/** RFC7807-style problem body the backend returns for every error. */
export interface Problem {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: string | string[] | { message?: string | string[]; reasons?: unknown[]; [k: string]: unknown };
  correlationId?: string;
}

export class ApiError extends Error {
  constructor(public readonly problem: Problem, public readonly httpStatus: number) {
    super(ApiError.messageOf(problem));
  }
  static messageOf(p: Problem): string {
    const d = p.detail;
    if (typeof d === 'string') return d;
    if (Array.isArray(d)) return d.join('\n');
    if (d && typeof d === 'object' && d.message) return Array.isArray(d.message) ? d.message.join('\n') : String(d.message);
    return p.title;
  }
  get status() { return this.httpStatus; }
  get code() { return this.problem.code; }
  get correlationId() { return this.problem.correlationId; }
  get validationMessages(): string[] {
    const d = this.problem.detail;
    return Array.isArray(d) ? d : [];
  }
  get stepUpRequired() { const d = this.problem.detail; return this.httpStatus === 403 && !!d && typeof d === 'object' && !Array.isArray(d) && d.code === 'STEP_UP_REQUIRED'; }
}

export interface Envelope<T> { data: T; meta?: { page: number; pageSize: number; total: number } }
export interface Page<T> { items: T[]; page: number; pageSize: number; total: number }

export const API_BASE = `${(import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '')}/api/v1`;

export const http = axios.create({ baseURL: API_BASE, timeout: 20_000, withCredentials: true, headers: { Accept: 'application/json' } });

export const newRequestId = () => crypto.randomUUID();

/** Auth hook points are injected by lib/auth to keep this module dependency-free. */
export interface AuthBridge {
  getToken(): string | null;
  /** Resolve a fresh access token or null when the session is gone. De-duplicated by the bridge. */
  refresh(): Promise<string | null>;
  onSessionLost(): void;
  /** Ask the user for a TOTP code and exchange it for a fresh token (null = cancelled). */
  stepUp(): Promise<string | null>;
}
let bridge: AuthBridge | null = null;
export const installAuthBridge = (b: AuthBridge) => { bridge = b; };

http.interceptors.request.use((cfg) => {
  cfg.headers.set('X-Request-Id', newRequestId());
  const t = bridge?.getToken();
  if (t && !cfg.headers.has('Authorization')) cfg.headers.set('Authorization', `Bearer ${t}`);
  return cfg;
});

type Retriable = AxiosRequestConfig & { _retried?: boolean; _stepped?: boolean; skipAuthRefresh?: boolean };
http.interceptors.response.use(
  (r) => r,
  async (err: AxiosError<Problem>) => {
    const cfg = err.config as Retriable | undefined;
    if (err.response?.status === 401 && cfg && !cfg._retried && !cfg.skipAuthRefresh && bridge) {
      cfg._retried = true;
      const t = await bridge.refresh();
      if (t) { cfg.headers = { ...cfg.headers, Authorization: `Bearer ${t}` } as never; return http.request(cfg); }
      bridge.onSessionLost();
    }
    const body = err.response?.data;
    if (err.response?.status === 403 && cfg && !cfg._stepped && bridge && new ApiError(body as Problem, 403).stepUpRequired) {
      cfg._stepped = true;
      const t = await bridge.stepUp();
      if (t) { cfg.headers = { ...cfg.headers, Authorization: `Bearer ${t}` } as never; return http.request(cfg); }
    }
    const problem: Problem = body && typeof body === 'object' && 'status' in body
      ? body
      : { type: 'about:blank', title: err.code === 'ECONNABORTED' ? 'Request timed out' : 'Network error — please check your connection', status: err.response?.status ?? 0, code: err.code ?? 'NETWORK_ERROR' };
    throw new ApiError(problem, err.response?.status ?? 0);
  },
);

/** Unwraps `{data}`; use `page()` for list endpoints. */
export async function get<T>(url: string, params?: object, cfg?: AxiosRequestConfig): Promise<T> {
  return (await http.get<Envelope<T>>(url, { params: clean(params), ...cfg })).data.data;
}
export async function page<T>(url: string, params?: object): Promise<Page<T>> {
  const r = (await http.get<Envelope<T[]>>(url, { params: clean(params) })).data;
  return { items: r.data, page: r.meta?.page ?? 1, pageSize: r.meta?.pageSize ?? r.data.length, total: r.meta?.total ?? r.data.length };
}
export async function send<T = unknown>(method: 'post' | 'put' | 'patch' | 'delete', url: string, body?: unknown, cfg?: AxiosRequestConfig): Promise<T> {
  const r = await http.request<Envelope<T>>({ method, url, data: body, ...cfg });
  return (r.data as Envelope<T> | undefined)?.data as T;
}
export const post = <T = unknown>(url: string, body?: unknown, cfg?: AxiosRequestConfig) => send<T>('post', url, body, cfg);
export const put = <T = unknown>(url: string, body?: unknown, cfg?: AxiosRequestConfig) => send<T>('put', url, body, cfg);
export const patch = <T = unknown>(url: string, body?: unknown, cfg?: AxiosRequestConfig) => send<T>('patch', url, body, cfg);
export const del = <T = unknown>(url: string, cfg?: AxiosRequestConfig) => send<T>('delete', url, undefined, cfg);

function clean(p?: object) {
  if (!p) return p;
  return Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== null && v !== ''));
}
