import { notify } from './components/ToastContainer';
import type { RoleCode, User } from '../server/types';

const TOKEN_STORAGE_KEY = 'a25_review_auth_token';
const API_BASE_URL = String(
  ((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL ?? '')
).replace(/\/+$/, '');

function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${API_BASE_URL}${path}`;
}

let onUnauthorizedCallback: (() => void) | null = null;

export function setAuthToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_STORAGE_KEY, token);
  else localStorage.removeItem(TOKEN_STORAGE_KEY);
}

export function getAuthToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setOnUnauthorized(cb: () => void) {
  onUnauthorizedCallback = cb;
}

function buildAuthHeaders(extra?: HeadersInit): HeadersInit {
  const token = getAuthToken();
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(extra ?? {}),
  };
}

export async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(resolveApiUrl(path), {
    ...options,
    headers: buildAuthHeaders(options?.headers),
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) msg = body.error;
    } catch {
      // ignore non-json error body
    }
    if (res.status === 401 && path !== '/api/auth/login') {
      setAuthToken(null);
      notify.warning('Phiên đăng nhập đã hết hạn', 'Vui lòng đăng nhập lại để tiếp tục thao tác.');
      onUnauthorizedCallback?.();
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export function formatDateVn(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: 'Asia/Ho_Chi_Minh',
    }).format(new Date(iso));
  } catch {
    return String(iso);
  }
}

export async function downloadAuthenticatedCsv(
  path: string,
  filename: string,
  successTitle: string
): Promise<void> {
  const token = getAuthToken();
  const res = await fetch(resolveApiUrl(path), {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) msg = body.error;
    } catch {
      // ignore
    }
    notify.error('Tải file CSV thất bại', msg);
    throw new Error(msg);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  notify.success(successTitle, `Đã tải xuống tệp ${filename} (UTF-8 BOM).`);
}

export interface AuthSessionPayload {
  user: User;
  roleLabels: Record<RoleCode, string>;
}
