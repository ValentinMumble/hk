import {SPOTIFY_SCOPES} from '../agent/src/spotify-replies';
import {Unreachable} from './api';
import {timeoutSignal} from './timeout';

/**
 * This device's own Spotify login, so the player works without the agent. It is made on Spotify's page with PKCE, which
 * needs the Spotify app's client ID but not its secret. It stays in this browser's storage, which every tab of the app
 * reads: one tab's renewal is the others' too.
 */
export type SpotifyLogin = {clientId: string; accessToken: string; refreshToken: string; expiresAt: number};

/** A sign-in on its way: what Spotify's answer is checked against, and traded with. */
type PendingSignIn = {state: string; verifier: string; clientId: string; startedAt: number};

export const ACCOUNTS = 'https://accounts.spotify.com';
const LOGIN_KEY = 'hk.spotify.login';
const PENDING_KEY = 'hk.spotify.sign-in';
/** Kept after a sign-out, so signing in again takes one tap. */
const CLIENT_KEY = 'hk.spotify.client';
const TIMEOUT_MS = 15_000;
/** Spotify's codes last this long, so a sign-in does too. */
const PENDING_MS = 10 * 60_000;
/** Marks the sign-ins of a device, against the agent's. */
const STATE_PREFIX = 'device-';

/** Spotify no longer accepts the login: only a new sign-in helps. */
export class LoginExpired extends Error {
  constructor() {
    super('Spotify signed this device out, sign in again in the settings');
  }
}

const read = <T>(key: string): T | null => {
  try {
    const raw = window.localStorage.getItem(key);

    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
};

const write = (key: string, value: unknown) => window.localStorage.setItem(key, JSON.stringify(value));

export const loadLogin = () => read<SpotifyLogin>(LOGIN_KEY);
export const forgetLogin = () => window.localStorage.removeItem(LOGIN_KEY);
export const lastClientId = () => read<string>(CLIENT_KEY) ?? '';

/** The app's own address, registered as a redirect URI in the Spotify app's settings. */
export const redirectUri = () => `${window.location.origin}/`;

const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

const randomText = () => base64Url(crypto.getRandomValues(new Uint8Array(48)));

/** The proof sent to Spotify's page; the verifier itself only goes with the code. Exported for tests. */
export const challengeFor = async (verifier: string) =>
  base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));

const requestToken = async (form: Record<string, string>, clientId: string, previousRefreshToken?: string) => {
  let response: Response;

  try {
    response = await fetch(`${ACCOUNTS}/api/token`, {
      method: 'POST',
      body: new URLSearchParams({...form, client_id: clientId}),
      signal: timeoutSignal(TIMEOUT_MS),
    });
  } catch {
    throw new Unreachable('Spotify unreachable: check the connection');
  }

  const reply = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  const refreshToken = reply.refresh_token ?? previousRefreshToken;

  if ('invalid_grant' === reply.error && previousRefreshToken) throw new LoginExpired();
  if (!response.ok || !reply.access_token || !refreshToken) {
    throw new Error(`Spotify login failed: ${reply.error_description ?? reply.error ?? `HTTP ${response.status}`}`);
  }

  return {
    clientId,
    accessToken: reply.access_token,
    refreshToken,
    expiresAt: Date.now() + (reply.expires_in ?? 3600) * 1000,
  };
};

/** Goes to Spotify's page, which comes back to the app with an answer for `finishSignIn`. */
export const startSignIn = async (clientId: string) => {
  const pending: PendingSignIn = {
    state: `${STATE_PREFIX}${randomText()}`,
    verifier: randomText(),
    clientId,
    startedAt: Date.now(),
  };
  write(PENDING_KEY, pending);
  write(CLIENT_KEY, clientId);
  window.location.assign(
    `${ACCOUNTS}/authorize?${new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: redirectUri(),
      scope: SPOTIFY_SCOPES.join(' '),
      state: pending.state,
      code_challenge_method: 'S256',
      code_challenge: await challengeFor(pending.verifier),
    })}`,
  );
};

const pendingSignIn = () => {
  const pending = read<PendingSignIn>(PENDING_KEY);

  return pending && Date.now() - pending.startedAt < PENDING_MS ? pending : null;
};

/** Whether a sign-in started here still waits for Spotify's answer. */
export const isSignInPending = () => null !== pendingSignIn();
export const cancelSignIn = () => window.localStorage.removeItem(PENDING_KEY);

/** Whether the page was opened by Spotify's answer to a sign-in started here. */
export const isSignInAnswer = () => {
  const state = new URLSearchParams(window.location.search).get('state');

  return null !== state && pendingSignIn()?.state === state;
};

/** Spotify's answer to a sign-in of another app on this device (see HandOver), or null. */
export const answerForAnotherApp = () => {
  const {search} = window.location;
  const params = new URLSearchParams(search);

  return params.has('code') && params.get('state')?.startsWith(STATE_PREFIX) && !isSignInAnswer() ? search : null;
};

/** Trades Spotify's answer for a login: the query of the page's address, or the same text pasted. */
export const finishSignIn = async (query: string) => {
  const answer = new URLSearchParams(query.trim());
  const pending = pendingSignIn();

  if (!pending || answer.get('state') !== pending.state) {
    throw new Error('That is not the code of this sign-in, start again');
  }

  // A code works once
  cancelSignIn();

  const code = answer.get('code');

  if (!code) throw new Error(`Spotify sign-in stopped: ${answer.get('error') ?? 'no code received'}`);

  write(
    LOGIN_KEY,
    await requestToken(
      {grant_type: 'authorization_code', code, redirect_uri: redirectUri(), code_verifier: pending.verifier},
      pending.clientId,
    ),
  );
};

/** One renewal at a time, in all the tabs: each gives a new refresh token and ends the previous one. */
const alone = <T>(task: () => Promise<T>): Promise<T> =>
  navigator.locks ? (navigator.locks.request('hk.spotify.renewal', task) as Promise<T>) : task();

let renewal: Promise<SpotifyLogin> | null = null;

/** A login with a fresh access token, in place of `stale`; the kept one when it was renewed meanwhile. */
export const renewLogin = (stale: SpotifyLogin): Promise<SpotifyLogin> => {
  renewal ??= alone(async () => {
    const login = loadLogin();

    if (!login) throw new LoginExpired();
    if (login.accessToken !== stale.accessToken) return login;

    const {clientId, refreshToken} = login;
    const next = await requestToken({grant_type: 'refresh_token', refresh_token: refreshToken}, clientId, refreshToken);

    // Signed out while Spotify was answering: the login stays forgotten
    if (!loadLogin()) throw new LoginExpired();

    write(LOGIN_KEY, next);

    return next;
  }).finally(() => {
    renewal = null;
  });

  return renewal;
};
