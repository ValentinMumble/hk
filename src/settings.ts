export type Settings = {agentUrl: string; token: string};

const STORAGE_KEY = 'hk.settings';

/** The agent this copy of the app is built for, so only its key is asked; empty asks for the address too. */
export const HOME_AGENT = import.meta.env.VITE_AGENT_URL ?? '';

const normalize = ({agentUrl, token}: Settings): Settings => ({
  agentUrl: agentUrl.trim().replace(/\/+$/, ''),
  token: token.trim(),
});

/** True when launched from the home screen (iOS gives such apps their own storage, separate from Safari). */
const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as {standalone?: boolean}).standalone === true;

/** What a setup link holds: `…/#owner=<key>` for the home agent, `…/#agent=https://…&token=<key>` for any other. */
export const readLink = (link: string, homeAgent = HOME_AGENT): Settings | null => {
  const params = new URLSearchParams(link.slice(link.indexOf('#') + 1));
  const agentUrl = params.get('agent') ?? homeAgent;
  const token = params.get('token') ?? params.get('owner');

  return agentUrl && token ? normalize({agentUrl, token}) : null;
};

const savedSettings = (): Settings | null => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);

    return raw ? (JSON.parse(raw) as Settings) : null;
  } catch {
    return null;
  }
};

const dropHash = () => window.history.replaceState(null, '', window.location.pathname + window.location.search);

/**
 * Opening a setup link fills the settings on first load: handy to set a phone up without typing. In a browser the hash
 * is kept, so "Add to Home Screen" from that page carries the settings into the home-screen app; there, the hash is
 * removed once imported. A link to another agent than yours is asked about first: anyone can write one, and that agent
 * would get what you type next.
 */
export const loadSettings = (homeAgent = HOME_AGENT): Settings | null => {
  const fromHash = readLink(window.location.hash, homeAgent);
  const saved = savedSettings();

  if (!fromHash) return saved;

  const known = [homeAgent, saved?.agentUrl].filter(Boolean);
  const isNew = known.length > 0 && !known.includes(fromHash.agentUrl);

  if (isNew && !window.confirm(`This link connects HK to another agent:\n${fromHash.agentUrl}\n\nUse it?`)) {
    dropHash();

    return saved;
  }

  saveSettings(fromHash);
  if (isStandalone()) dropHash();

  return fromHash;
};

/** Goes on without an agent: only the player and the lyrics. */
export const forgetSettings = () => window.localStorage.removeItem(STORAGE_KEY);

export const saveSettings = (settings: Settings): Settings => {
  const normalized = normalize(settings);
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));

  return normalized;
};
