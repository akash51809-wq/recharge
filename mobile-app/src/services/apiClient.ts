import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const TOKEN_STORAGE_KEY = 'ers_mobile_session_token';
const BASE_URL_STORAGE_KEY = 'ers_mobile_api_base_url';

export interface MobileUser {
  id?: string | number;
  userId: string;
  name: string;
  businessName?: string;
  tierLabel?: string;
  role: string;
  userType?: string;
  city?: string;
  state?: string;
}

export interface RecentActivityItem {
  id: string;
  kind: 'recharge' | 'order';
  title: string;
  subtitle: string;
  amountFormatted: string;
  amountMinor: string;
  status: string;
  createdAt: string | null;
}

export interface DashboardPayload {
  ok: boolean;
  brandName: string;
  ticker: string | null;
  user: MobileUser;
  wallet: {
    balanceFormatted: string;
    balanceMinor: string;
  };
  todayStats: {
    successCount: number;
    successFormatted: string;
    pendingCount: number;
    marginFormatted: string;
  };
  unreadNotifications: number;
  recentActivity: RecentActivityItem[];
  cached?: boolean;
}

export interface LoginResult {
  requireOtp?: boolean;
  message: string;
  token?: string;
  user?: MobileUser;
}

export function getDefaultServerUrl(): string {
  if (Platform.OS === 'android') {
    return 'http://10.0.2.2:3000';
  }
  return 'http://127.0.0.1:3000';
}

export async function getStoredServerUrl(): Promise<string> {
  try {
    const saved = await SecureStore.getItemAsync(BASE_URL_STORAGE_KEY);
    if (saved && /^https?:\/\//i.test(saved.trim())) {
      return saved.trim().replace(/\/+$/, '');
    }
  } catch {
    // Fallback cleanly when SecureStore is unavailable in browser preview
  }
  return getDefaultServerUrl();
}

export async function saveServerUrl(url: string): Promise<string> {
  const cleaned = url.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/.+/i.test(cleaned)) {
    throw new Error('Please enter a valid http:// or https:// server URL.');
  }
  try {
    await SecureStore.setItemAsync(BASE_URL_STORAGE_KEY, cleaned);
  } catch {
    // Ignore on web fallback
  }
  return cleaned;
}

export async function getStoredSessionToken(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export async function saveSessionToken(token: string | null): Promise<void> {
  try {
    if (token) {
      await SecureStore.setItemAsync(TOKEN_STORAGE_KEY, token);
    } else {
      await SecureStore.deleteItemAsync(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore on web fallback
  }
}

async function parseJsonSafe(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { error: text.slice(0, 140) };
  }
}

export async function loginMobileUser(params: {
  baseUrl: string;
  userId: string;
  password: string;
  otp?: string;
}): Promise<LoginResult> {
  const endpoint = `${params.baseUrl.replace(/\/+$/, '')}/api/auth/login`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      userId: params.userId.trim(),
      password: params.password,
      otp: params.otp ? params.otp.trim() : undefined,
      portal: 'mobile',
    }),
  });

  const data = await parseJsonSafe(response);
  if (!response.ok) {
    throw new Error(String(data.error || data.message || `Login failed (${response.status})`));
  }

  if (data.requireOtp) {
    return {
      requireOtp: true,
      message: String(data.message || 'Please enter the Login OTP sent to your account.'),
    };
  }

  const token = typeof data.token === 'string' ? data.token : '';
  if (!token) {
    throw new Error('Mobile session token was not returned by the server.');
  }

  await saveSessionToken(token);
  return {
    message: String(data.message || 'Login successful.'),
    token,
    user: data.user as MobileUser,
  };
}

export async function sendUserWhatsappOtp(params: {
  baseUrl: string;
  mobile: string;
}): Promise<{ message: string; cooldownSeconds?: number }> {
  const endpoint = `${params.baseUrl.replace(/\/+$/, '')}/api/auth/user-otp/send`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      mobile: params.mobile.replace(/\D/g, '').slice(-10),
    }),
  });
  const data = await parseJsonSafe(response);
  if (!response.ok) {
    throw new Error(String(data.error || data.message || `Failed to send OTP (${response.status})`));
  }
  return {
    message: String(data.message || 'OTP sent on WhatsApp.'),
    cooldownSeconds: typeof data.cooldownSeconds === 'number' ? data.cooldownSeconds : 30,
  };
}

export async function verifyUserWhatsappOtp(params: {
  baseUrl: string;
  mobile: string;
  otp: string;
}): Promise<{ message: string; token: string; user: MobileUser; isNewUser?: boolean }> {
  const endpoint = `${params.baseUrl.replace(/\/+$/, '')}/api/auth/user-otp/verify`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      mobile: params.mobile.replace(/\D/g, '').slice(-10),
      otp: params.otp.replace(/\D/g, '').slice(0, 6),
      portal: 'mobile',
    }),
  });
  const data = await parseJsonSafe(response);
  if (!response.ok) {
    throw new Error(String(data.error || data.message || `OTP verification failed (${response.status})`));
  }
  const token = typeof data.token === 'string' ? data.token : '';
  if (!token) {
    throw new Error('Mobile session token was not returned by the server.');
  }
  await saveSessionToken(token);
  return {
    message: String(data.message || 'Verified successfully.'),
    token,
    user: data.user as MobileUser,
    isNewUser: Boolean(data.isNewUser),
  };
}

export async function fetchMobileDashboard(baseUrl: string, token: string): Promise<DashboardPayload> {
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/api/mobile/dashboard`;
  const response = await fetch(endpoint, {
    method: 'GET',
    headers: {
      accept: 'application/json',
      authorization: `Bearer ${token}`,
    },
  });

  const data = await parseJsonSafe(response);
  if (response.status === 401) {
    await saveSessionToken(null);
    throw new Error('SESSION_EXPIRED');
  }
  if (!response.ok) {
    throw new Error(String(data.error || data.message || `Failed to load dashboard (${response.status})`));
  }
  return data as unknown as DashboardPayload;
}

export async function logoutMobileSession(baseUrl: string, token: string | null): Promise<void> {
  try {
    if (token) {
      await fetch(`${baseUrl.replace(/\/+$/, '')}/api/auth/logout`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ reason: 'manual' }),
      });
    }
  } catch {
    // Best-effort server logout
  } finally {
    await saveSessionToken(null);
  }
}
