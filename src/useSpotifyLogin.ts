import {useCallback, useEffect, useRef, useState} from 'react';
import type {Api} from './api';
import {
  ACCOUNTS,
  cancelSignIn,
  finishSignIn,
  isSignInAnswer,
  isSignInPending,
  redirectUri,
  startSignIn,
} from './spotifyLogin';
import {attempt, toast} from './toast';

const STATE_KEY = 'hk.spotify.state';
/** Still here this long after leaving: Spotify's page opened over the app (iOS), not in its place. */
const STILL_HERE_MS = 3000;

type Handlers = {onSignedIn: () => void; onAgentConnected: () => void};

/**
 * The two ways to Spotify, both through its login page, which comes back to the app with ?code=…: `signIn` gives this
 * device its own login, and `connectAgent` gives the agent its session, when there is an agent and no login here.
 */
export const useSpotifyLogin = (agent: Api | null, {onSignedIn, onAgentConnected}: Handlers) => {
  const [isBusy, setBusy] = useState(isSignInAnswer);
  /** Spotify's answer may have landed in another browser: it can be pasted here. */
  const [isWaiting, setWaiting] = useState(() => isSignInPending() && !isSignInAnswer());
  const handlers = useRef({onSignedIn, onAgentConnected});
  handlers.current = {onSignedIn, onAgentConnected};

  // Back from Spotify's page without an answer (the back button, or the app again in front): as it was left
  useEffect(() => {
    const onReturn = () => {
      if ('visible' !== document.visibilityState || !isSignInPending() || isSignInAnswer()) return;

      setBusy(false);
      setWaiting(true);
    };
    window.addEventListener('pageshow', onReturn);
    document.addEventListener('visibilitychange', onReturn);

    return () => {
      window.removeEventListener('pageshow', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, []);

  const finish = (query: string) => {
    setBusy(true);

    return attempt(async () => {
      try {
        await finishSignIn(query);
        handlers.current.onSignedIn();
      } finally {
        setBusy(false);
        setWaiting(isSignInPending());
      }
    }, '🎧 Signed in to Spotify');
  };

  // Finish the login when we come back from Spotify
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);

    if (!params.has('state')) return;

    const isHere = isSignInAnswer();
    const {search} = window.location;
    window.history.replaceState(null, '', window.location.pathname + window.location.hash);

    if (isHere) {
      finish(search);

      return;
    }

    const code = params.get('code');
    const isForAgent = params.get('state') === window.sessionStorage.getItem(STATE_KEY);

    if (!isForAgent || !agent || !code) {
      toast('😩 Spotify answered a sign-in this app did not start, try again');

      return;
    }

    attempt(async () => {
      await agent.spotify.authorize(code, redirectUri());
      window.sessionStorage.removeItem(STATE_KEY);
      handlers.current.onAgentConnected();
    }, '🎧 Spotify connected');
  }, [agent]);

  /** Leaves for Spotify's page; a failure before that says why. */
  const leave = (action: () => Promise<void>) => {
    setBusy(true);

    return attempt(async () => {
      try {
        await action();
      } catch (error) {
        setBusy(false);
        throw error;
      }
    });
  };

  const authUrl = async (from: Api) => {
    const nonce = Math.random().toString(36).slice(2);
    const {url} = await from.spotify.authUrl(redirectUri(), nonce);

    // The agent gives the address: only Spotify's own sign-in page is opened
    if (!url.startsWith(`${ACCOUNTS}/`)) throw new Error("The agent did not give Spotify's sign-in page");

    return {nonce, url};
  };

  /** The client ID as typed, else the agent's: it is in the address of its login page. */
  const signIn = (typed: string) =>
    leave(async () => {
      const clientId = typed.trim() || (agent && new URL((await authUrl(agent)).url).searchParams.get('client_id'));

      if (!clientId) throw new Error("Paste your Spotify app's client ID");

      await startSignIn(clientId);
      window.setTimeout(() => {
        if (!isSignInPending()) return;

        setBusy(false);
        setWaiting(true);
      }, STILL_HERE_MS);
    });

  const connectAgent = useCallback(
    () =>
      leave(async () => {
        if (!agent) return;

        const {nonce, url} = await authUrl(agent);
        window.sessionStorage.setItem(STATE_KEY, nonce);
        window.location.assign(url);
      }),
    [agent],
  );

  const startOver = () => {
    cancelSignIn();
    setWaiting(false);
  };

  return {isBusy, isWaiting, signIn, finish, startOver, connectAgent};
};
