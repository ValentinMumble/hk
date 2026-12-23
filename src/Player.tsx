import {useEffect, useRef, useState, type MouseEvent} from 'react';
import type {Api, PlaybackState, Playhead, SpotifyPlayer} from './api';
import {ChargeKey} from './ChargeKey';
import {Disc} from './Disc';
import {Icon} from './Icon';
import {Marquee} from './Marquee';
import {Meter} from './Meter';
import {Knob, Readout, Ticks} from './Readings';
import {IS_SCREEN, keysStyle} from './screenMode';
import {Sheet} from './Sheet';
import {formatTime, splitTitle} from './title';
import {attempt, toast} from './toast';
import type {Charge} from './useHeard';
import {usePlayback} from './usePlayback';
import {useSpotifyLists} from './useSpotifyLists';
import './Player.css';

const AFTER_ACTION_MS = 400;
const VOLUME_STEP = 5;
const DOUBLE_TAP_MS = 280;
/** How far a full turn of the disc moves the song. */
const TURN_MS = 30_000;

type PlayerProps = {
  spotify: SpotifyPlayer;
  /** Queues songs like one; only the agent can, null without one. */
  radio: Api['spotify']['radio'] | null;
  connected: boolean;
  isConnecting: boolean;
  onConnect: () => void;
  /** The session ended: ask again whether there is one. */
  onDisconnected: () => void;
  onPlayhead: (playhead: Playhead) => void;
  /** The battery of the CD player on the Pi, null without one. */
  charge: Charge | null;
  /** Shows the song's video clip; needs the agent, which finds it. */
  onClip?: () => void;
  /** Opens the settings, when no other tab does. */
  onSettings?: () => void;
  /** How often Spotify is read while nothing plays; the Pi's screen, always on, asks less often. */
  idlePollMs?: number;
};

export const Player = ({
  spotify,
  radio,
  connected,
  isConnecting,
  onConnect,
  onDisconnected,
  onPlayhead,
  charge,
  onClip,
  onSettings,
  idlePollMs,
}: PlayerProps) => {
  const {
    state,
    setState,
    progress: playingAt,
    isEnding,
    volume,
    refresh,
    act,
    togglePlay,
    seekTo,
    changeVolume,
    stepVolume,
  } = usePlayback(spotify, connected, idlePollMs);
  const track = state?.track ?? null;
  const {devices, playlists, queue, loadDevices, loadPlaylists, loadQueue} = useSpotifyLists(
    spotify,
    connected,
    track?.id ?? null,
  );
  const [isRadioBusy, setRadioBusy] = useState(false);
  const [isQueueOpen, setQueueOpen] = useState(false);
  const [isPopping, setPopping] = useState(false);
  const tapTimer = useRef<number | undefined>(undefined);
  /** Where the turned disc brings a song, until it is let go; the ref is ahead of the screen while a finger moves. */
  const [turnedTo, setTurnedTo] = useState<{trackId: string; ms: number} | null>(null);
  const latestTurn = useRef(turnedTo);
  const progress = turnedTo && turnedTo.trackId === track?.id ? turnedTo.ms : playingAt;

  // Tell the app which song plays and where (once known): the lyrics tab loads it at once and follows along
  useEffect(() => {
    if (!state) return;

    onPlayhead({
      trackId: state.track?.id ?? null,
      progressMs: state.progressMs,
      readAt: state.readAt,
      isPlaying: state.isPlaying,
      song: state.track && {
        title: state.track.name,
        artist: state.track.artists,
        lengthMs: state.track.durationMs,
      },
    });
  }, [state, onPlayhead]);

  // Finding and queueing the songs takes a few seconds: the button pulses meanwhile and further taps are ignored
  const startRadio = async () => {
    if (!track || !radio || isRadioBusy) return;

    const title = splitTitle(track.name).title;
    setRadioBusy(true);
    await attempt(async () => {
      const {queued} = await radio(track.id);
      toast(`📻 ${queued} songs like ${title} queued`);
      window.setTimeout(refresh, AFTER_ACTION_MS);
      window.setTimeout(loadQueue, AFTER_ACTION_MS);
    });
    setRadioBusy(false);
  };

  /** Like needs the library scopes; a session from before they existed is logged out so the next login asks for them. */
  const like = (liked: NonNullable<PlaybackState['track']>) =>
    attempt(
      async () => {
        const saved = !liked.saved;
        setState(current => (current?.track ? {...current, track: {...current.track, saved}} : current));

        try {
          await spotify.like(liked.id, saved);
        } catch (error) {
          if (error instanceof Error && /scope/i.test(error.message)) {
            await spotify.logout();
            onDisconnected();
            throw new Error('Reconnect Spotify to like songs');
          }
          throw error;
        }
      },
      liked.saved ? '💔 Removed from Liked Songs' : '💚 Liked',
    );

  /** One tap on the disc plays or pauses, two taps like the song. */
  const tapDisc = () => {
    if (tapTimer.current) {
      window.clearTimeout(tapTimer.current);
      tapTimer.current = undefined;

      if (track) {
        setPopping(true);
        window.setTimeout(() => setPopping(false), 600);
        like(track);
      }

      return;
    }

    tapTimer.current = window.setTimeout(() => {
      tapTimer.current = undefined;
      togglePlay();
    }, DOUBLE_TAP_MS);
  };

  const turnDisc = (degrees: number) => {
    if (!track) return;

    const from = latestTurn.current?.trackId === track.id ? latestTurn.current.ms : playingAt;
    const ms = from + (degrees / 360) * TURN_MS;
    // A second before the end: at the very end, Spotify skips to the next song
    latestTurn.current = {trackId: track.id, ms: Math.round(Math.max(0, Math.min(track.durationMs - 1000, ms)))};
    setTurnedTo(latestTurn.current);
  };

  const releaseDisc = () => {
    if (latestTurn.current && latestTurn.current.trackId === track?.id) seekTo(latestTurn.current.ms);

    latestTurn.current = null;
    setTurnedTo(null);
  };

  const seek = (event: MouseEvent<HTMLDivElement>) => {
    if (!track) return;

    const {left, width} = event.currentTarget.getBoundingClientRect();
    seekTo(Math.min(1, Math.max(0, (event.clientX - left) / width)) * track.durationMs);
  };

  /** Spotify cannot jump into its queue, so skip to the song one track at a time. */
  const skipTo = (index: number) => {
    const target = queue[index];

    if (!target) return;

    setQueueOpen(false);
    act(
      async () => {
        for (let step = 0; step <= index; step += 1) await spotify.next();
      },
      `⏭️ ${splitTitle(target.name).title}`,
    );
  };

  const openQueue = () => {
    loadQueue();
    setQueueOpen(true);
  };

  const playPlaylist = (uri: string) => {
    const playlist = playlists.find(candidate => candidate.uri === uri);

    if (playlist) act(() => spotify.play({contextUri: playlist.uri}), `▶️ ${playlist.name}`);
  };

  const transferTo = (deviceId: string) => {
    const device = devices.find(candidate => candidate.id === deviceId);

    if (!device || device.id === state?.device?.id) return;

    act(() => spotify.transfer(device.id, state?.isPlaying ?? false), `🔈 ${device.name}`);
  };

  /** The active device is always listed, even before the device list has loaded. */
  const deviceOptions =
    state?.device && !devices.some(device => device.id === state.device?.id)
      ? [{id: state.device.id, name: state.device.name, isActive: true, volume: state.device.volume}, ...devices]
      : devices;

  if (!connected) {
    return (
      <section className="panel">
        <button type="button" className="key main" disabled={isConnecting} onClick={onConnect}>
          {isConnecting ? 'Opening Spotify…' : 'Connect Spotify'}
        </button>
      </section>
    );
  }

  const duration = track?.durationMs ?? 0;
  const upNext = queue[0] ?? null;
  const [minutes, seconds] = formatTime(progress).split(':');
  /** Each window holds at least three digits, filled with zeros, as on a CD player. */
  const places = 3;
  const ratio = duration ? Math.min(1, progress / duration) : 0;

  return (
    <section className="panel">
      <div className={`deck ${state?.isPlaying ? '' : 'paused'}`}>
        <div className="disc-space">
          <span className="reader" />
          {onSettings ? (
            <button type="button" className="key square corner" aria-label="Settings" onClick={onSettings}>
              <Icon name="gear" />
            </button>
          ) : (
            <span className="dish hollow" />
          )}
          <Disc
            artwork={track?.artwork ?? null}
            isLoading={!state}
            isPopping={isPopping}
            isEnding={isEnding}
            canTurn={null !== track}
            onTap={tapDisc}
            onTurn={turnDisc}
            onRelease={releaseDisc}
          />
          {!IS_SCREEN && onClip && (
            <button
              type="button"
              className="key square clip-corner"
              aria-label="Video clip"
              disabled={!track}
              onClick={onClip}
            >
              <Icon name="clip" />
            </button>
          )}
          <Meter isPlaying={(state?.isPlaying ?? false) && !isEnding} volume={volume ?? 100} />
        </div>
        <div className="song">
          {/* a tap on the title likes the song, or takes it out of Liked Songs. Both lines always hold a line of
              text (a blank one while loading, as a skeleton bar), so nothing moves when the song arrives */}
          <Marquee
            className={`player-title ${track ? 'name' : ''} ${state ? '' : 'skeleton'}`}
            onClick={track ? () => like(track) : undefined}
          >
            {track ? splitTitle(track.name).title : state ? 'Nothing playing' : '\u00a0'}
            {track && splitTitle(track.name).extras.length > 0 && (
              <span className="title-extra">{splitTitle(track.name).extras.join(' · ')}</span>
            )}
          </Marquee>
          <div className="artist-row">
            <Marquee className={`player-artist name ${state ? '' : 'skeleton'}`}>
              {track ? (
                <a className="app-link" href="spotify:" title="Open the Spotify app">
                  {track.artists}
                </a>
              ) : (
                '\u00a0'
              )}
            </Marquee>
            {/* where the sound goes; a tap picks another device */}
            <label className="output select-wrap">
              <span className={state?.device ? 'name' : ''}>{state?.device?.name ?? 'No device'}</span>
              <Icon name="chevron" />
              <select
                value={state?.device?.id ?? ''}
                aria-label="Spotify Connect device"
                onPointerDown={loadDevices}
                onChange={event => transferTo(event.target.value)}
              >
                {!state?.device && <option value="">No device</option>}
                {deviceOptions.map(device => (
                  <option key={device.id} value={device.id}>
                    {device.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        <div className="seek" onClick={seek} role="progressbar" aria-valuenow={Math.round(ratio * 100)}>
          <Ticks ratio={ratio} />
        </div>
      </div>
      {/* its space is kept while the queue loads (it comes after the song) or is empty, so the controls stay put */}
      <button
        type="button"
        className={`up-next ${upNext ? '' : 'hidden'}`}
        aria-hidden={!upNext}
        disabled={!upNext}
        onClick={openQueue}
      >
        <span className="label">Next</span>
        <span className="name">{upNext ? `${splitTitle(upNext.name).title} · ${upNext.artists}` : '\u00a0'}</span>
      </button>
      <div className="readouts">
        <Readout
          items={[
            {label: 'Min', text: minutes.padStart(places, '0')},
            {label: 'Sec', text: seconds.padStart(places, '0')},
            {label: 'Left', text: formatTime(Math.max(0, duration - progress)).padStart(5, '0')},
          ]}
        />
        <div className="volume">
          <button
            type="button"
            className="key square"
            aria-label="Volume down"
            onClick={() => stepVolume(-VOLUME_STEP)}
          >
            <Icon name="minus" />
          </button>
          <Readout items={[{label: 'Volume', text: null === volume ? '   ' : String(volume).padStart(3, '0')}]} />
          <button type="button" className="key square" aria-label="Volume up" onClick={() => stepVolume(VOLUME_STEP)}>
            <Icon name="plus" />
          </button>
        </div>
      </div>
      <div
        className={`key-row ${charge ? 'four' : ''}`}
        style={keysStyle([radio, charge, onClip].filter(Boolean).length + 2)}
      >
        <button
          type="button"
          className={`key worded ${track?.saved ? 'orange on' : ''}`}
          aria-label="Like"
          aria-pressed={track?.saved ?? false}
          disabled={!track}
          onClick={() => track && like(track)}
        >
          <Icon name="heart" filled={track?.saved} />
          <span className="word">Like</span>
        </button>
        {radio && (
          <button
            type="button"
            className={`key worded ${isRadioBusy ? 'busy' : ''}`}
            aria-label="Queue songs like this one"
            aria-busy={isRadioBusy}
            disabled={!track || isRadioBusy}
            onClick={startRadio}
          >
            <Icon name="radio" />
            <span className="word">Radio</span>
          </button>
        )}
        <label className="key worded select-wrap">
          <Icon name="list" />
          <span className="word">Lists</span>
          <select
            value=""
            aria-label="Playlists"
            onPointerDown={loadPlaylists}
            onChange={event => playPlaylist(event.target.value)}
          >
            <option value="">Playlists…</option>
            {playlists.map(playlist => (
              <option key={playlist.id} value={playlist.uri}>
                {playlist.name}
              </option>
            ))}
          </select>
        </label>
        <ChargeKey charge={charge} />
        {IS_SCREEN && onClip && (
          <button type="button" className="key worded" aria-label="Video clip" disabled={!track} onClick={onClip}>
            <Icon name="clip" />
            <span className="word">Clip</span>
          </button>
        )}
        <div className="level">
          <Knob value={volume ?? 0} label="Spotify volume" isDisabled={null === volume} onChange={changeVolume} />
        </div>
      </div>
      <div className="key-row transport">
        <button
          type="button"
          className="key dark worded"
          aria-label="Previous"
          onClick={() => act(() => spotify.previous())}
        >
          <Icon name="previous" filled />
        </button>
        <button
          type="button"
          className="key blue worded play"
          aria-label={state?.isPlaying ? 'Pause' : 'Play'}
          onClick={togglePlay}
        >
          <Icon name={state?.isPlaying ? 'pause' : 'play'} filled />
          <span className="word">{state?.isPlaying ? 'Pause' : 'Play'}</span>
        </button>
        <button type="button" className="key dark worded" aria-label="Next" onClick={() => act(() => spotify.next())}>
          <Icon name="next" filled />
        </button>
      </div>
      {isQueueOpen && (
        <Sheet title="Up next" onClose={() => setQueueOpen(false)}>
          {queue.length > 0 ? (
            <ol className="queue">
              {queue.map((item, index) => (
                <li key={`${item.id}-${index}`}>
                  <button type="button" className="queue-item" onClick={() => skipTo(index)}>
                    {item.artwork ? <img src={item.artwork} alt="" /> : <span className="queue-cover" />}
                    <span className="queue-text">
                      <span className="queue-title">{splitTitle(item.name).title}</span>
                      <span className="queue-artist">{item.artists}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="queue-empty">Nothing queued after this song</p>
          )}
        </Sheet>
      )}
    </section>
  );
};
