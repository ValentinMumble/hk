import {useState, type FormEvent} from 'react';
import {createApi} from './api';
import {Status} from './Status';
import {toast} from './toast';
import {HOME_AGENT, readLink, type Settings} from './settings';
import {lastClientId} from './spotifyLogin';
import {useSwipeDown} from './useSwipeDown';
import './Setup.css';

type SetupProps = {
  initial: Settings | null;
  /** Signed in to Spotify on this device: the agent is then optional. */
  isSignedIn: boolean;
  isSigningIn: boolean;
  /** The agent has no Spotify app's client ID to give, or does not answer. */
  asksClientId: boolean;
  /** Left for Spotify's page, whose answer may have to be pasted here. */
  isWaiting: boolean;
  signIn: (clientId: string) => void;
  finish: (answer: string) => void;
  startOver: () => void;
  onSignOut: () => void;
  /** A Hue bridge was added or removed. */
  onHueChanged: () => void;
  /** Null goes on without an agent. */
  onSave: (settings: Settings | null) => void;
  onCancel?: () => void;
};

/** Spotify on this device, the agent, or both. */
export const Setup = ({
  initial,
  isSignedIn,
  isSigningIn,
  asksClientId,
  isWaiting,
  signIn,
  finish,
  startOver,
  onSignOut,
  onHueChanged,
  onSave,
  onCancel,
}: SetupProps) => {
  const [clientId, setClientId] = useState(lastClientId);
  const [agentUrl, setAgentUrl] = useState(initial?.agentUrl ?? HOME_AGENT);
  const [token, setToken] = useState(initial?.token ?? '');
  const [error, setError] = useState('');
  const [isChecking, setChecking] = useState(false);

  /** A whole setup link pasted in either field fills both. */
  const fill = (value: string, setField: (value: string) => void) => {
    const link = value.includes('#') ? readLink(value) : null;

    if (link) {
      setAgentUrl(link.agentUrl);
      setToken(link.token);
    } else {
      setField(value);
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

    if (!settings.token) return onSave(null);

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
  const sheetRef = useSwipeDown<HTMLDivElement>(onCancel);

  return (
    <div className={`setup ${isSheet ? 'sheet' : ''}`} ref={sheetRef}>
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
        <h1 className="name">HK</h1>
      )}
      <form id="agent-form" className="fields" onSubmit={submit}>
        <h2>Agent</h2>
        <p className="note">
          For the amp, the radio and Hue lights{isSignedIn ? '. Leave the key empty to go without' : ''}.
        </p>
        {/* the home agent's address is known: only another one shows */}
        {(!HOME_AGENT || agentUrl !== HOME_AGENT) && (
          <label className="field">
            Agent URL
            <input
              type="url"
              required={'' !== token.trim()}
              placeholder="https://mac.tailnet.ts.net"
              value={agentUrl}
              onChange={event => fill(event.target.value, setAgentUrl)}
            />
          </label>
        )}
        <label className="field">
          Owner key
          <input
            type="password"
            required={!isSignedIn}
            value={token}
            onChange={event => fill(event.target.value, setToken)}
          />
        </label>
        {error && <p className="error">{error}</p>}
        {!isSheet && (
          <button type="submit" className="key main" disabled={isChecking}>
            {isChecking ? 'Checking…' : 'Connect'}
          </button>
        )}
      </form>
      <form
        className="fields"
        onSubmit={event => {
          event.preventDefault();
          signIn(asksClientId ? clientId : '');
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
              {initial
                ? 'Sign in for the player and the lyrics without the agent. Until then, its Spotify session is used.'
                : 'Or sign in here, for the player and the lyrics only.'}
            </p>
            {asksClientId && (
              <label className="field">
                Spotify app client ID
                <input
                  type="text"
                  required
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  value={clientId}
                  onChange={event => setClientId(event.target.value)}
                />
              </label>
            )}
            <button type="submit" className="key" disabled={isSigningIn}>
              {isSigningIn ? 'Signing in…' : 'Sign in to Spotify'}
            </button>
          </>
        )}
      </form>
      {initial && <Status settings={initial} onHueChanged={onHueChanged} />}
    </div>
  );
};
