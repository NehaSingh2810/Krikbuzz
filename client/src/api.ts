import type {
  LeaderboardEntry,
  MatchInfo,
  PredictionRecord,
  PredictionSlot,
  User,
} from './types';

const TOKEN_KEY = 'krikbuzz_auth_token';
const USER_KEY = 'krikbuzz_auth_user';

export const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

export function getWsBaseUrl(): string {
  const configured = (import.meta.env.VITE_WS_URL || '').replace(/\/+$/, '');
  if (configured) return configured.endsWith('/ws') ? configured : `${configured}/ws`;
  if (API_BASE_URL) {
    const wsOrigin = API_BASE_URL.replace(/^http/i, 'ws');
    return `${wsOrigin}/ws`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

export function getStoredAuth(): { token: string | null; user: User | null } {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const rawUser = localStorage.getItem(USER_KEY);
    return { token, user: rawUser ? JSON.parse(rawUser) : null };
  } catch {
    return { token: null, user: null };
  }
}

export function setStoredAuth(token: string, user: User) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearStoredAuth() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE_URL}${path}`, { ...options, headers });
  let data: Record<string, unknown> = {};
  try {
    data = await res.json();
  } catch {
    // Non-JSON response
  }
  if (!res.ok) {
    throw new ApiError(
      String(data.error || `Request failed (${res.status})`),
      res.status,
      data
    );
  }
  return data as T;
}

export const api = {
  health: () => request<{ status: string; pubsub: string }>('/api/health'),

  signup: (email: string, password: string, name: string) =>
    request<{ token: string; user: User }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, name }),
    }),

  login: (email: string, password: string) =>
    request<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  me: (token: string) => request<{ user: User }>('/api/auth/me', {}, token),

  listMatches: () => request<{ matches: MatchInfo[] }>('/api/matches'),

  getMatch: (matchId: string) =>
    request<{
      match: MatchInfo;
      scoreboard: MatchInfo['scoreboard'];
      simulatorRunning: boolean;
    }>(`/api/matches/${encodeURIComponent(matchId)}`),

  submitPrediction: (
    matchId: string,
    payload: { innings: number; over: number; bucket: '0-5' | '6-10' | '11+' },
    token: string
  ) =>
    request<{ prediction: PredictionRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      { method: 'POST', body: JSON.stringify(payload) },
      token
    ),

  getMyPredictions: (matchId: string, token: string) =>
    request<{ cycle: number; predictionSlot: PredictionSlot | null; predictions: PredictionRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
      {},
      token
    ),

  getLeaderboard: (matchId: string) =>
    request<{ leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`
    ),

  sendChat: (matchId: string, text: string, token: string) =>
    request<{ message: { id: string; text: string; userName: string; createdAt: string } }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      { method: 'POST', body: JSON.stringify({ text }) },
      token
    ),

  askMatch: (matchId: string, question: string, token?: string | null) =>
    request<{
      answer: string;
      grounded: boolean;
      refused?: boolean;
      source?: string;
      sources?: string[];
    }>(
      `/api/matches/${encodeURIComponent(matchId)}/ask`,
      { method: 'POST', body: JSON.stringify({ question }) },
      token
    ),

  simulate: (
    matchId: string,
    payload: { action?: string; event?: string | number; count?: number },
    token: string
  ) =>
    request<{ simulated?: number; status?: string; simulatorRunning: boolean }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      { method: 'POST', body: JSON.stringify(payload) },
      token
    ),

  getPushPublicKey: () =>
    request<{ publicKey: string; vapidEnabled: boolean; persistent: boolean }>(
      '/api/push/public-key'
    ),

  subscribePush: (subscription: { endpoint: string; keys?: Record<string, string> }, token?: string | null) =>
    request<{ subscribed: boolean }>(
      '/api/push/subscribe',
      { method: 'POST', body: JSON.stringify(subscription) },
      token
    ),
};
