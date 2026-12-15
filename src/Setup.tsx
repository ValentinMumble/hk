import {useState, type FormEvent} from 'react';
import {createApi} from './api';
import {Status} from './Status';
import {toast} from './toast';
import type {Settings} from './settings';
import {lastClientId} from './spotifyLogin';
import './Setup.css';

type SetupProps = {
  initial: Settings | null;
  /** Signed in to Spotify on this device: the agent is then optional. */
  isSignedIn: boolean;
  isSigningIn: boolean;
  /** Left for Spotify's page, whose answer may have to be pasted here. */
  isWaiting: boolean;
  signIn: (clientId: string) => void;
  finish: (answer: string) => void;
  startOver: () => void;
  onSignOut: () => void;
  /** Null goes on without an agent. */
  onSave: (settings: Settings | null) => void;
  onCancel?: () => void;
};

/** Spotify on this device, the agent, or both. */
export const Setup = ({
  initial,
  isSignedIn,
  isSigningIn,
  isWaiting,
  signIn,
  finish,
  startOver,
  onSignOut,
  onSave,
  onCancel,
}: SetupProps) => {
  const [clientId, setClientId] = useState(lastClientId);
  const [agentUrl, setAgentUrl] = useState(initial?.agentUrl ?? '');
  const [token, setToken] = useState(initial?.token ?? '');
  const [error, setError] = useState('');
  const [isChecking, setChecking] = useState(false);

  /** A whole setup link (`https://hk.vumble.dev/#agent=…&token=…`) pasted in the URL field fills both fields. */
  const handleUrlChange = (value: string) => {
    const hash = value.includes('#agent=') ? value.slice(value.indexOf('#') + 1) : '';
    const params = new URLSearchParams(hash);
    const pastedAgent = params.get('agent');
    const pastedToken = params.get('token');

    if (pastedAgent && pastedToken) {
      setAgentUrl(pastedAgent);
      setToken(pastedToken);
    } else {
      setAgentUrl(value);
    }
  };

  const pasteAnswer = async () => {
    try {
      finish(await navigator.clipboard.readText());
    } catch {
      toast('😩 Nothing to read: paste the code in the field instead');
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const settings = {agentUrl: agentUrl.trim().replace(/\/+$/, ''), token: token.trim()};

    if (!settings.agentUrl) return onSave(null);

    setChecking(true);
    setError('');

    try {
      await createApi(settings).info();
      onSave(settings);
    } catch (checkError) {
      setError(checkError instanceof Error ? checkError.message : String(checkError));
    } finally {
      setChecking(false);
    }
  };

  // Opened from the app, settings are a sheet over it; the very first setup fills the screen
  const isSheet = Boolean(onCancel);

  return (
    <div className={`setup ${isSheet ? 'sheet' : ''}`}>
      {isSheet ? (
        <header className="sheet-bar">
          <span className="grabber" aria-hidden="true" />
          <button type="button" className="key sheet-action" onClick={onCancel}>
            Cancel
          </button>
          <h1>Settings</h1>
          <button type="submit" form="agent-form" className="key main sheet-action" disabled={isChecking}>
            {isChecking ? 'Checking…' : 'Save'}
          </button>
        </header>
      ) : (
        <h1>HK</h1>
      )}
      <form
        className="fields"
        onSubmit={event => {
          event.preventDefault();
          signIn(clientId);
        }}
      >
        <h2>Spotify</h2>
        {isSignedIn ? (
          <div className="signed-in">
            <span className="led on" />
            <span>Signed in on this device</span>
            <button type="button" className="key" onClick={onSignOut}>
              Sign out
            </button>
          </div>
        ) : isWaiting ? (
          <>
            <p className="note">
              Approve on Spotify's page. If it does not bring you back here, it ends on a code: copy it and paste it
              here.
            </p>
            <button type="button" className="key main" disabled={isSigningIn} onClick={pasteAnswer}>
              {isSigningIn ? 'Signing in…' : 'Paste the code'}
            </button>
            <label className="field">
              Or in this field
              <input type="text" value="" onChange={event => finish(event.target.value)} />
            </label>
            <button type="button" className="key" onClick={startOver}>
              Start over
            </button>
          </>
        ) : (
          <>
            <p className="note">
              Sign in for the player and the lyrics without the agent
              {initial ? '. Until then, its Spotify session is used' : ''}.
            </p>
            <label className="field">
              {initial ? 'Client ID (empty: asks the agent)' : 'Spotify app client ID'}
              <input
                type="text"
                required={!initial}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                value={clientId}
                onChange={event => setClientId(event.target.value)}
              />
            </label>
            <button type="submit" className="key" disabled={isSigningIn}>
              {isSigningIn ? 'Signing in…' : 'Sign in to Spotify'}
            </button>
          </>
        )}
      </form>
      <form id="agent-form" className="fields" onSubmit={submit}>
        <h2>Agent</h2>
        <p className="note">
          For the amp, the lights and the radio. Paste the setup link, or the URL and the token
          {isSignedIn ? '. Leave empty to go without' : ''}.
        </p>
        <label className="field">
          Agent URL
          <input
            type="url"
            required={!isSignedIn}
            placeholder="https://mac.tailnet.ts.net"
            value={agentUrl}
            onChange={event => handleUrlChange(event.target.value)}
          />
        </label>
        <label className="field">
          Token
          <input
            type="password"
            required={'' !== agentUrl.trim()}
            value={token}
            onChange={event => setToken(event.target.value)}
          />
        </label>
        {error && <p className="error">{error}</p>}
        {!isSheet && (
          <button type="submit" className="key main" disabled={isChecking}>
            {isChecking ? 'Checking…' : 'Connect'}
          </button>
        )}
      </form>
      {initial && <Status settings={initial} />}
    </div>
  );
};
