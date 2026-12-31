import {useCallback, useEffect, useMemo, useRef, useState, type TouchEvent} from 'react';
import {createApi, type AgentInfo, type Playhead} from './api';
import {ClipView} from './ClipView';
import {HandOver} from './HandOver';
import {Icon, type IconName} from './Icon';
import {Lights} from './Lights';
import {Lyrics} from './Lyrics';
import {Player} from './Player';
import {Screen} from './Screen';
import {IS_SCREEN} from './screenMode';
import {Gear} from './Gear';
import {Heard} from './Heard';
import {forgetSettings, loadSettings, saveSettings, type Settings} from './settings';
import {Setup} from './Setup';
import {Sound} from './Sound';
import {createSpotifyClient} from './spotifyClient';
import {
  answerForAnotherApp,
  forgetLogin,
  isSignInAnswer,
  isSignInPending,
  loadLogin,
  LoginExpired,
} from './spotifyLogin';
import {attempt, toast, Toaster} from './toast';
import {useChanges} from './useChanges';
import {useClip} from './useClip';
import {useGear} from './useGear';
import {heardId, heardPlayhead, heardSource, useHeard, useHeardLyrics, useHeardPosition} from './useHeard';
import {useLyrics} from './useLyrics';
import {useLyricsDelay} from './useLyricsDelay';
import {useSpotifyLogin} from './useSpotifyLogin';

type TabKey = 'spotify' | 'hk' | 'hue' | 'lyrics';

const TABS: Array<{key: TabKey; label: string; icon: IconName}> = [
  {key: 'hue', label: 'Hue', icon: 'bulb'},
  {key: 'hk', label: 'HK', icon: 'volumeUp'},
  {key: 'spotify', label: 'Spotify', icon: 'note'},
  {key: 'lyrics', label: 'Lyrics', icon: 'lines'},
];
const DEFAULT_TAB: TabKey = 'spotify';
const CD_TAB: {label: string; icon: IconName} = {label: 'CD', icon: 'disc'};

/** The tabs that need the agent. */
const HOME_TABS: TabKey[] = ['hue', 'hk'];

/** The offline tabs with `key` added or taken out. */
const withOffline = (key: TabKey, isOffline: boolean) => (current: TabKey[]) =>
  isOffline ? (current.includes(key) ? current : [...current, key]) : current.filter(item => item !== key);
const TAB_KEY = 'hk.tab';
const HUE_KEY = 'hk.hue';
const SWIPE_MIN_PX = 60;

if (IS_SCREEN) document.documentElement.classList.add('pi-screen');

const loadTab = (): TabKey => {
  try {
    const saved = window.localStorage.getItem(TAB_KEY) as TabKey | null;

    return saved && TABS.some(tab => tab.key === saved) ? saved : DEFAULT_TAB;
  } catch {
    return DEFAULT_TAB;
  }
};

/** Whether a Hue bridge was there last time, so the bar starts with the right tabs. */
const loadHasHue = (): boolean => {
  try {
    return 'yes' === window.localStorage.getItem(HUE_KEY);
  } catch {
    return false;
  }
};

export const App = () => {
  const [answer] = useState(answerForAnotherApp);

  return answer ? <HandOver answer={answer} /> : <Remote />;
};

const Remote = () => {
  const [settings, setSettings] = useState<Settings | null>(loadSettings);
  // A sign-in under way goes on in the settings
  const [isEditing, setEditing] = useState(() => isSignInPending() && !isSignInAnswer());
  const [info, setInfo] = useState<AgentInfo | null>(null);
  const [playhead, setPlayhead] = useState<Playhead | null>(null);
  const [hasHue, setHasHue] = useState(loadHasHue);

  const [tab, setTab] = useState<TabKey>(loadTab);
  /** Tabs whose device does not answer: their button fades. */
  const [offlineTabs, setOfflineTabs] = useState<TabKey[]>([]);
  const reportHue = useCallback((isReachable: boolean) => setOfflineTabs(withOffline('hue', !isReachable)), []);
  const reportHk = useCallback((isReachable: boolean) => setOfflineTabs(withOffline('hk', !isReachable)), []);
  const touchStart = useRef<{x: number; y: number} | null>(null);

  const api = useMemo(() => (settings ? createApi(settings) : null), [settings]);
  const changes = useChanges(api);
  // Only the home agent's key opens the gear: the server says so
  const {gear, markSold, savePiece, removePiece} = useGear(settings?.token ?? null);
  const [isShowingGear, setShowingGear] = useState(false);

  // Signed in on this device, the player and the lyrics go straight to Spotify and LRCLIB, with or without an agent
  const [isSignedIn, setSignedIn] = useState(() => null !== loadLogin());
  const direct = useMemo(
    () =>
      isSignedIn
        ? createSpotifyClient(() => {
            setSignedIn(false);
            toast(`😩 ${new LoginExpired().message}`);
          })
        : null,
    [isSignedIn],
  );
  const spotify = direct ?? api?.spotify ?? null;

  // A tapped lyric line: the lyrics move there at once, the player catches up on its next read
  const seekTo = useCallback(
    (positionMs: number) => {
      if (!spotify) return;

      setPlayhead(current => current && {...current, progressMs: positionMs, readAt: Date.now()});
      attempt(() => spotify.seek(positionMs));
    },
    [spotify],
  );
  // Loaded here, so a new song's lyrics are ready before the Lyrics tab opens
  const asksAgent = !direct && Boolean(info?.lyrics?.configured);
  const readLyrics = useMemo(() => {
    if (!direct) return api && asksAgent ? api.lyrics : null;

    return async () => {
      const found = await direct.lyrics();

      if (found) return found;

      // The agent may have them from Genius
      try {
        if (api) return await api.lyrics();
      } catch {
        // Not there either, or no agent to ask
      }

      throw new Error('No lyrics found for this song');
    };
  }, [api, direct, asksAgent]);
  const lyrics = useLyrics(readLyrics, playhead?.trackId ?? null);

  // The CD on the Pi, while Spotify plays nothing. A song the microphone heard that is over is not shown any more
  const hearsFrom = useMemo(() => heardSource(api), [api]);
  const {hearing: heard, charge, isAround} = useHeard(hearsFrom, changes, !playhead?.isPlaying);
  const heardLyrics = useHeardLyrics(heard?.song ?? null);
  const heardAtMs = useHeardPosition(heard, heardLyrics.durationMs);
  const hearing = heard && (heard.isCd || null !== heardAtMs) ? heard : null;
  const clipPlayhead = hearing ? heardPlayhead(hearing) : playhead;
  const clipSong = hearing
    ? hearing.song && {title: hearing.song.title, artist: hearing.song.artist, lengthMs: heardLyrics.durationMs}
    : (playhead?.song ?? null);
  const {found, refuse, close, ...clipOf} = useClip(api?.clip ?? null, clipSong, clipPlayhead?.isPlaying ?? false);
  const clipView = clipOf.isOpen && clipPlayhead && (
    <ClipView found={found} song={clipSong} playhead={clipPlayhead} onRefused={refuse} onClose={close} />
  );
  const clip = api ? clipOf : undefined;

  const loadInfo = useCallback(() => {
    if (!api) return;

    // Quiet when the agent is out of reach: each tab's header shows it offline
    (async () => {
      try {
        const next = await api.info();
        setInfo(next);
        setHasHue(false !== next.hue?.configured);
      } catch {
        setInfo(null);
      }
    })();
  }, [api]);

  useEffect(() => {
    setInfo(null);
    loadInfo();
  }, [loadInfo]);

  const {isBusy, connectAgent, ...signInSteps} = useSpotifyLogin(api, {
    onSignedIn: () => {
      setSignedIn(true);
      setEditing(false);
    },
    onAgentConnected: loadInfo,
  });

  const signOut = () => {
    forgetLogin();
    setSignedIn(false);
    // Without an agent the first setup takes over the screen
    if (!api) setEditing(false);
  };

  // A setup link pasted into a tab that already shows the app only changes the hash, without a reload
  useEffect(() => {
    const onHashChange = () => {
      const next = loadSettings();

      if (next) {
        setSettings(next);
        setEditing(false);
      }
    };
    window.addEventListener('hashchange', onHashChange);

    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(TAB_KEY, tab);
      window.localStorage.setItem(HUE_KEY, hasHue ? 'yes' : 'no');
    } catch {
      // storage can be unavailable in private mode
    }
  }, [tab, hasHue]);

  // Until the agent answers, every tab shows (the panels as skeletons), so the bar does not jump when it does
  const hasLyrics = isSignedIn || !info || Boolean(info.lyrics?.configured);
  const tabs = useMemo(
    () =>
      TABS.filter(
        candidate =>
          (hasLyrics || 'lyrics' !== candidate.key) &&
          (hasHue || 'hue' !== candidate.key) &&
          (api || !HOME_TABS.includes(candidate.key)),
      ),
    [hasLyrics, hasHue, api],
  );
  const index = Math.max(
    0,
    tabs.findIndex(candidate => candidate.key === tab),
  );
  /** The kept tab, or the first one when it is not there. */
  const shownTab = tabs[index].key;
  const lyricsDelay = useLyricsDelay(
    api,
    changes,
    hearing ? heardId(hearing) : (playhead?.trackId ?? null),
    (IS_SCREEN || 'lyrics' === shownTab) && Boolean((hearing ? heardLyrics : lyrics).shown?.synced),
  );
  const moveTab = useCallback(
    (delta: number) => setTab(tabs[(index + delta + tabs.length) % tabs.length].key),
    [index, tabs],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ('ArrowLeft' === event.key) moveTab(-1);
      if ('ArrowRight' === event.key) moveTab(1);
    };
    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, [moveTab]);

  const onTouchStart = (event: TouchEvent) => {
    const touch = event.touches[0];
    touchStart.current = {x: touch.clientX, y: touch.clientY};
  };

  const onTouchEnd = (event: TouchEvent) => {
    const start = touchStart.current;
    touchStart.current = null;

    const target = event.target as HTMLElement;

    // Sliders and sideways-scrolling rows keep their own horizontal drags
    if (!start || 'range' === target.getAttribute?.('type') || target.closest?.('[data-no-swipe]')) return;

    const touch = event.changedTouches[0];
    const deltaX = touch.clientX - start.x;
    const deltaY = touch.clientY - start.y;

    if (Math.abs(deltaX) > SWIPE_MIN_PX && Math.abs(deltaY) < SWIPE_MIN_PX) moveTab(deltaX < 0 ? 1 : -1);
  };

  const save = (next: Settings | null) => {
    if (next) {
      setSettings(saveSettings(next));
    } else {
      forgetSettings();
      setSettings(null);
    }
    setEditing(false);
  };

  const setup = {
    initial: settings,
    isSignedIn,
    isSigningIn: isBusy,
    asksClientId: !info?.spotify.configured,
    ...signInSteps,
    onSignOut: signOut,
    onHueChanged: loadInfo,
    onSave: save,
  };

  if (!spotify) {
    return (
      <>
        <Setup {...setup} />
        <Toaster />
      </>
    );
  }

  if (IS_SCREEN) {
    return (
      <>
        <Screen
          player={{
            spotify,
            radio: api?.spotify.radio ?? null,
            connected: isSignedIn || (info?.spotify.connected ?? true),
            changes,
            isConnecting: isBusy,
            onConnect: connectAgent,
            onDisconnected: loadInfo,
            onPlayhead: setPlayhead,
            charge,
            clip,
          }}
          lyrics={lyrics}
          playhead={playhead}
          onSeek={seekTo}
          hearing={hearing}
          isCdAround={isAround}
          heardLyrics={heardLyrics}
          heardAtMs={heardAtMs}
          lyricsDelay={lyricsDelay}
        />
        {clipView}
        <Toaster />
      </>
    );
  }

  return (
    <>
      <main onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {/* every tab stays mounted and keeps its state; only the active one is shown */}
        {api && (
          <>
            {hasHue && (
              <div className="tab-panel" hidden={'hue' !== shownTab}>
                <Lights api={api} onReachable={reportHue} />
              </div>
            )}
            <div className="tab-panel" hidden={'hk' !== shownTab}>
              <Sound
                api={api}
                sources={info?.sources ?? []}
                isMock={info?.mock ?? false}
                onSettings={() => setEditing(true)}
                onGear={gear && settings ? () => setShowingGear(true) : undefined}
                onReachable={reportHk}
              />
            </div>
          </>
        )}
        {/* the CD takes the player's place, which stays, hidden: it is what sees Spotify start again */}
        {hearing && (
          <div className="tab-panel" hidden={'spotify' !== shownTab}>
            <Heard
              hearing={hearing}
              spotify={spotify}
              charge={charge}
              clip={clip}
              positionMs={heardAtMs}
              durationMs={heardLyrics.durationMs}
            />
          </div>
        )}
        <div className="tab-panel" hidden={'spotify' !== shownTab || null !== hearing}>
          {/* the player shows its own skeleton until the agent answers, laid out like the loaded player */}
          {isSignedIn || !info || info.spotify.configured ? (
            <Player
              spotify={spotify}
              radio={api?.spotify.radio ?? null}
              connected={isSignedIn || (info?.spotify.connected ?? true)}
              changes={changes}
              isConnecting={isBusy}
              onConnect={connectAgent}
              onDisconnected={loadInfo}
              onPlayhead={setPlayhead}
              charge={charge}
              clip={clip}
              onSettings={api ? undefined : () => setEditing(true)}
            />
          ) : (
            <section className="panel">
              <p className="status">Spotify is not configured on the agent</p>
            </section>
          )}
        </div>
        {hasLyrics && (
          <div className="tab-panel" hidden={'lyrics' !== shownTab}>
            <Lyrics
              lyrics={hearing ? heardLyrics : lyrics}
              playhead={hearing ? heardPlayhead(hearing) : playhead}
              delay={lyricsDelay}
              isActive={'lyrics' === shownTab}
              onSeek={hearing ? null : seekTo}
            />
          </div>
        )}
      </main>
      <nav
        className="tabbar"
        style={{'--index': index, '--count': tabs.length} as React.CSSProperties}
        aria-label="Sections"
      >
        <span className="tab-glow" aria-hidden="true" />
        {/* the CD in the player's place names its tab too */}
        {tabs
          .map(tab => ('spotify' === tab.key && hearing?.isCd ? {...tab, ...CD_TAB} : tab))
          .map(candidate => (
            <button
              key={candidate.key}
              type="button"
              className={`tab ${candidate.key === shownTab ? 'active' : ''} ${offlineTabs.includes(candidate.key) ? 'offline' : ''}`}
              aria-label={candidate.label}
              aria-current={candidate.key === shownTab ? 'page' : undefined}
              onClick={() => setTab(candidate.key)}
            >
              <Icon name={candidate.icon} />
              <span>{candidate.label}</span>
            </button>
          ))}
      </nav>
      {clipView}
      {isShowingGear && gear && settings && (
        <Gear
          gear={gear}
          token={settings.token}
          onSold={markSold}
          onSave={savePiece}
          onRemove={removePiece}
          onClose={() => setShowingGear(false)}
        />
      )}
      {isEditing && (
        <>
          <div className="sheet-backdrop" onClick={() => setEditing(false)} />
          <Setup {...setup} onCancel={() => setEditing(false)} />
        </>
      )}
      <Toaster />
    </>
  );
};
