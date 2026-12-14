const TOKEN_KEY = 'calendar-builder:auth-tokens';
const PKCE_KEY = 'calendar-builder:pkce';
const PENDING_HASH_KEY = 'calendar-builder:pending-hash';
const PENDING_GEN_KEY = 'calendar-builder:pending-generate';

function base64UrlEncode(bytes) {
  let str = '';
  for (const b of bytes) str += String.fromCharCode(b);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomString(byteLength = 32) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

async function sha256Base64Url(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return base64UrlEncode(new Uint8Array(digest));
}

export function decodeJwtPayload(token) {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const pad = '='.repeat((4 - (base64.length % 4)) % 4);
    const json = atob(base64 + pad);
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export async function loadCloudConfig() {
  try {
    const res = await fetch('./config.json', { cache: 'no-store' });
    if (!res.ok) return null;
    const cfg = await res.json();
    if (!cfg || !cfg.apiUrl || !cfg.cognitoDomain || !cfg.cognitoClientId) return null;
    return {
      apiUrl: cfg.apiUrl.replace(/\/$/, ''),
      cognitoDomain: cfg.cognitoDomain.replace(/\/$/, ''),
      cognitoClientId: cfg.cognitoClientId,
      redirectUri: cfg.redirectUri || (window.location.origin + window.location.pathname),
    };
  } catch {
    return null;
  }
}

function readStoredTokens() {
  try {
    const raw = localStorage.getItem(TOKEN_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeStoredTokens(tokens) {
  try {
    if (!tokens) localStorage.removeItem(TOKEN_KEY);
    else localStorage.setItem(TOKEN_KEY, JSON.stringify(tokens));
  } catch { /* storage may be restricted */ }
}

export function getSignedInUser() {
  const tokens = readStoredTokens();
  if (!tokens?.idToken) return null;
  const payload = decodeJwtPayload(tokens.idToken);
  if (!payload) return null;
  return {
    email: payload.email || 'Signed in',
    groups: Array.isArray(payload['cognito:groups']) ? payload['cognito:groups'] : [],
  };
}

export async function handleAuthCallback(config) {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const state = params.get('state');
  const err = params.get('error');
  const errDesc = params.get('error_description');

  if (!code && !err) return { handled: false };

  const cleanUrl = window.location.pathname + (sessionStorage.getItem(PENDING_HASH_KEY) || window.location.hash || '');
  sessionStorage.removeItem(PENDING_HASH_KEY);
  window.history.replaceState({}, document.title, cleanUrl);

  if (err) {
    sessionStorage.removeItem(PKCE_KEY);
    sessionStorage.removeItem(PENDING_GEN_KEY);
    return { handled: true, error: errDesc || `Sign-in failed (${err}).` };
  }

  let pkce;
  try {
    pkce = JSON.parse(sessionStorage.getItem(PKCE_KEY) || 'null');
  } catch {
    pkce = null;
  }
  sessionStorage.removeItem(PKCE_KEY);

  if (!pkce || !pkce.verifier || pkce.state !== state) {
    sessionStorage.removeItem(PENDING_GEN_KEY);
    return { handled: true, error: 'Sign-in session expired. Please try again.' };
  }

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: config.cognitoClientId,
    code,
    redirect_uri: config.redirectUri,
    code_verifier: pkce.verifier,
  });

  const res = await fetch(`${config.cognitoDomain}/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) {
    sessionStorage.removeItem(PENDING_GEN_KEY);
    return { handled: true, error: 'Could not complete sign-in. Please try again.' };
  }
  const data = await res.json();
  writeStoredTokens({
    idToken: data.id_token,
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000,
  });

  const pendingGenerate = sessionStorage.getItem(PENDING_GEN_KEY);
  sessionStorage.removeItem(PENDING_GEN_KEY);
  return { handled: true, pendingGenerate };
}

export async function getValidIdToken(config) {
  const tokens = readStoredTokens();
  if (!tokens?.idToken) return null;

  // Still valid with 60s buffer
  if (tokens.expiresAt && Date.now() < tokens.expiresAt - 60_000) {
    return tokens.idToken;
  }

  if (!tokens.refreshToken) {
    writeStoredTokens(null);
    return null;
  }

  try {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: config.cognitoClientId,
      refresh_token: tokens.refreshToken,
    });
    const res = await fetch(`${config.cognitoDomain}/oauth2/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      writeStoredTokens(null);
      return null;
    }
    const data = await res.json();
    const updated = {
      idToken: data.id_token || tokens.idToken,
      accessToken: data.access_token || tokens.accessToken,
      refreshToken: data.refresh_token || tokens.refreshToken,
      expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000,
    };
    writeStoredTokens(updated);
    return updated.idToken;
  } catch {
    return null;
  }
}

export async function startLogin(config, pendingCalendarId = null) {
  const verifier = randomString(32);
  const state = randomString(16);
  const challenge = await sha256Base64Url(verifier);
  sessionStorage.setItem(PKCE_KEY, JSON.stringify({ verifier, state }));
  sessionStorage.setItem(PENDING_HASH_KEY, window.location.hash || '#/');
  if (pendingCalendarId) sessionStorage.setItem(PENDING_GEN_KEY, pendingCalendarId);

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: config.cognitoClientId,
    redirect_uri: config.redirectUri,
    scope: 'openid email profile',
    code_challenge_method: 'S256',
    code_challenge: challenge,
    state,
  });
  window.location.assign(`${config.cognitoDomain}/oauth2/authorize?${params.toString()}`);
}

export function clearTokens() {
  writeStoredTokens(null);
}

export function signOut(config) {
  writeStoredTokens(null);
  const params = new URLSearchParams({
    client_id: config.cognitoClientId,
    logout_uri: config.redirectUri,
  });
  window.location.assign(`${config.cognitoDomain}/logout?${params.toString()}`);
}
