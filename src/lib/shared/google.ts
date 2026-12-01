import { loadTokens, saveTokens, type Tokens } from "./store";

export const SCOPES = [
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
];

function cfg() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri =
    process.env.GOOGLE_REDIRECT_URI ?? "http://localhost:3000/api/auth/callback";
  if (!clientId || !clientSecret) {
    throw new Error("GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET이 .env.local에 설정되지 않았습니다.");
  }
  return { clientId, clientSecret, redirectUri };
}

export function authUrl(state: string) {
  const { clientId, redirectUri } = cfg();
  const p = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
};

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse> {
  return googleJson<TokenResponse>("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  });
}

export async function exchangeCode(code: string) {
  const { clientId, clientSecret, redirectUri } = cfg();
  const r = await tokenRequest({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
  });
  const tokens: Tokens = {
    access_token: r.access_token,
    refresh_token: r.refresh_token,
    expires_at: Date.now() + r.expires_in * 1000,
  };
  await saveTokens(tokens);
}

export async function getAccessToken(): Promise<string | null> {
  const t = await loadTokens();
  if (!t) return null;
  if (t.expires_at - 60_000 > Date.now()) return t.access_token;
  if (!t.refresh_token) return null;
  const { clientId, clientSecret } = cfg();
  const r = await tokenRequest({
    refresh_token: t.refresh_token,
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: "refresh_token",
  });
  const next: Tokens = {
    access_token: r.access_token,
    refresh_token: t.refresh_token,
    expires_at: Date.now() + r.expires_in * 1000,
  };
  await saveTokens(next);
  return next.access_token;
}

export class GoogleApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// Never forward credentials to a redirect target or echo a provider/network
// error body. Such text can contain keys, tokens or submitted OAuth fields.
async function googleJson<T>(url: URL | string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, redirect: "manual", cache: "no-store" });
  } catch {
    throw new GoogleApiError(502, "Google API에 연결하지 못했습니다. 다시 시도해 주세요.");
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new GoogleApiError(res.status, `Google API 요청 실패 (${res.status})`);
  }
  try {
    return await res.json() as T;
  } catch {
    throw new GoogleApiError(502, "Google API 응답을 읽지 못했습니다. 다시 시도해 주세요.");
  }
}

const API_ORIGINS = new Set(["https://www.googleapis.com", "https://youtubeanalytics.googleapis.com"]);
const credentialParam = (name: string) => /^(?:\$?key|access_token|oauth_token)$/i.test(name);

function apiUrl(url: string): URL {
  try {
    const parsed = new URL(url);
    if (!API_ORIGINS.has(parsed.origin) || parsed.username || parsed.password) throw new Error();
    for (const name of [...parsed.searchParams.keys()]) if (credentialParam(name)) parsed.searchParams.delete(name);
    parsed.hash = "";
    return parsed;
  } catch {
    throw new GoogleApiError(400, "지원하지 않는 Google API 주소입니다.");
  }
}

/** GET a Google API URL using the OAuth token (or an API key when allowed). */
export async function gget<T>(
  url: string,
  params: Record<string, string | number | undefined>,
  opts: { allowApiKey?: boolean; preferApiKey?: boolean } = {},
): Promise<T> {
  const u = apiUrl(url);
  for (const [k, v] of Object.entries(params)) {
    if (!credentialParam(k) && v !== undefined && v !== "") u.searchParams.set(k, String(v));
  }
  const headers: Record<string, string> = {};
  // Some endpoints (comments) reject the read-only OAuth scope; a plain API key works and avoids asking for broader access.
  const useKey = opts.preferApiKey && !!process.env.YOUTUBE_API_KEY;
  let token: string | null = null;
  if (!useKey) {
    try {
      token = await getAccessToken();
    } catch {
      // A stored sign-in that Google no longer accepts (expired or revoked) must not break a read that an API key can do.
      if (!(opts.allowApiKey && process.env.YOUTUBE_API_KEY)) {
        throw new GoogleApiError(401, "Google 로그인이 만료되었거나 취소되었습니다. 다시 로그인해 주세요.");
      }
    }
  }
  if (useKey) headers["X-Goog-Api-Key"] = process.env.YOUTUBE_API_KEY!;
  else if (token) headers.Authorization = `Bearer ${token}`;
  else if (opts.allowApiKey && process.env.YOUTUBE_API_KEY) {
    headers["X-Goog-Api-Key"] = process.env.YOUTUBE_API_KEY;
  } else {
    throw new GoogleApiError(401, "YouTube 계정이 연결되지 않았습니다.");
  }
  return googleJson<T>(u, { headers });
}
