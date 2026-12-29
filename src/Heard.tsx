import {useCallback, useState} from 'react';
import type {SpotifyPlayer} from './api';
import {CdPicker} from './CdPicker';
import {ChargeKey} from './ChargeKey';
import {ClipKey} from './ClipKey';
import {Disc} from './Disc';
import {Icon} from './Icon';
import {Marquee} from './Marquee';
import {Meter} from './Meter';
import {Knob, Readout, Ticks} from './Readings';
import {Sheet} from './Sheet';
import {IS_SCREEN, keysStyle} from './screenMode';
import {formatTime, releaseDate, splitTitle} from './title';
import type {ClipControl} from './useClip';
import type {Charge, Hearing} from './useHeard';
import {VOLUME_STEP} from './usePlayback';
import {useLike} from './useLike';

type HeardProps = {
  hearing: Hearing;
  /** Where the CD's songs are liked. */
  spotify: SpotifyPlayer | null;
  charge: Charge | null;
  /** Shows the song's video clip; needs the agent, which finds it. */
  clip?: ClipControl;
  positionMs: number | null;
  durationMs: number | null;
};

/** The CD player's name, as printed on it. */
const PLAYER = 'EP/BC-1';
/** How high the bars play along when the volume is not known: the CD player's own are rarely full. */
const QUIET_VOLUME = 50;

const nothing = () => {
  // a heard song cannot be moved from here
};

/**
 * In the player's place while the Pi hears a CD (or its microphone a song) and Spotify plays nothing: the cover on the
 * disc, the name, where it is, and the CD player's keys. Same boxes as the player, so it is laid out the same way, on the
 * Pi's screen too.
 */
export const Heard = ({hearing, spotify, charge, clip, positionMs, durationMs}: HeardProps) => {
  const {isCd, isPlaying, isStarting = false, isUnknown, volume = null, press, setVolume, leave} = hearing;
  const [sheet, setSheet] = useState<'tracks' | 'cds' | null>(null);
  const closeSheet = useCallback(() => setSheet(null), []);
  const turnBy = (step: number) => setVolume(Math.min(100, Math.max(0, (volume ?? 0) + step)));
  // over, though nothing else was heard yet: the next one may be on
  const song = null === positionMs ? null : hearing.song;
  // known for the CDs of the owner's collection
  const disc = hearing.song?.disc ?? null;
  const album = song && (disc?.title ?? song.album);
  const upNext = disc?.tracks[disc.at + 1];
  const playTrack = (index: number) => {
    closeSheet();
    if (index !== disc?.at) press(`track/${index}`);
  };
  const pickDisc = (id: string) => {
    closeSheet();
    press(`disc/${id}`);
  };
  const liking = useLike(spotify, song?.title, song?.artist, album ?? undefined);
  // a search in Spotify until the album is found, or when it is not
  const albumLink =
    liking?.albumUri ?? `spotify:search:${encodeURIComponent([song?.artist, album].filter(Boolean).join(' '))}`;
  const likeClass = liking?.isLiked ? 'orange on' : '';
  const position = positionMs ?? 0;
  const [minutes, seconds] = song ? formatTime(position).split(':') : ['   ', '   '];
  const left = song && durationMs ? formatTime(Math.max(0, durationMs - position)).padStart(5, '0') : '     ';
  const ratio = song && durationMs ? Math.min(1, position / durationMs) : 0;
  const {title, extras} = splitTitle(song?.title ?? (isUnknown ? 'Unknown track' : isPlaying ? 'Listening…' : 'CD'));
  // in the corner the disc leaves free; the Pi's screen has it with the names, as Spotify's output
  const mark = isCd && (
    <p className="cd-mark">
      <span className={`led ${isPlaying ? 'on' : ''}`} />
      {PLAYER}
    </p>
  );

  return (
    <section className="panel">
      <div className={`deck ${isPlaying ? '' : 'paused'}`}>
        <div className="disc-space">
          <span className="reader" />
          {/* the row of keys has no room for one more on a phone; the Pi's screen has */}
          {IS_SCREEN ? (
            <span className="dish hollow" />
          ) : (
            <button
              type="button"
              className={`key square corner ${likeClass}`}
              aria-label="Like"
              aria-pressed={liking?.isLiked ?? false}
              disabled={!liking}
              onClick={liking?.toggle}
            >
              <Icon name="heart" filled={liking?.isLiked} />
            </button>
          )}
          <Disc
            artwork={song?.artwork ?? null}
            isLoading={false}
            isPopping={false}
            isEnding={false}
            canTurn={false}
            onTap={isCd ? () => press('play') : nothing}
            onTurn={nothing}
            onRelease={nothing}
          />
          {!IS_SCREEN && clip && <ClipKey clip={clip} hasSong={Boolean(song)} />}
          <Meter isPlaying={isPlaying} volume={volume ?? QUIET_VOLUME} />
          {!IS_SCREEN && mark}
        </div>
        <div className="song">
          {/* a tap on the title likes the song, as in the Spotify player */}
          <Marquee className={`player-title ${song ? 'name' : ''}`} onClick={liking?.toggle}>
            {title}
            {extras.length > 0 && <span className="title-extra">{extras.join(' · ')}</span>}
          </Marquee>
          <div className="artist-row">
            <Marquee className="player-artist name">{song?.artist ?? '\u00a0'}</Marquee>
            <p className="heard-from">
              {!isCd && (album ? 'heard · ' : 'heard')}
              {/* the Pi has no Spotify app to open */}
              {album && !IS_SCREEN ? (
                <a className="app-link" href={albumLink} title="Show the album in Spotify">
                  {album}
                </a>
              ) : (
                album
              )}
            </p>
            {IS_SCREEN && mark}
          </div>
        </div>
        <div className="seek">
          <Ticks ratio={ratio} />
        </div>
      </div>
      {/* its place is kept while the next song is not known, so the disc does not move */}
      {isCd && (
        <button type="button" className={`up-next ${upNext ? '' : 'hidden'}`} onClick={() => setSheet('tracks')}>
          <span className="label">Next</span>
          <span className="name">{upNext && `${splitTitle(upNext.title).title} · ${upNext.artist}`}</span>
        </button>
      )}
      <div className="readouts">
        <Readout
          items={[
            {label: 'Min', text: minutes.padStart(3, '0')},
            {label: 'Sec', text: seconds.padStart(3, '0')},
            {label: 'Left', text: left},
          ]}
        />
        {/* only while the Pi plays the CD's sound: the player's own knob is for its own outputs */}
        {null !== volume && (
          <div className="volume">
            <button type="button" className="key square" aria-label="Volume down" onClick={() => turnBy(-VOLUME_STEP)}>
              <Icon name="minus" />
            </button>
            <Readout items={[{label: 'Volume', text: String(volume).padStart(3, '0')}]} />
            <button type="button" className="key square" aria-label="Volume up" onClick={() => turnBy(VOLUME_STEP)}>
              <Icon name="plus" />
            </button>
          </div>
        )}
      </div>
      {isCd && (
        <>
          <div
            className={`key-row ${charge ? 'four' : ''}`}
            style={keysStyle([charge, clip].filter(Boolean).length + 4)}
          >
            {IS_SCREEN && (
              <button
                type="button"
                className={`key worded ${likeClass}`}
                aria-label="Like"
                aria-pressed={liking?.isLiked ?? false}
                disabled={!liking}
                onClick={liking?.toggle}
              >
                <Icon name="heart" filled={liking?.isLiked} />
                <span className="word">Like</span>
              </button>
            )}
            <button type="button" className="key worded" aria-label="Back to Spotify" onClick={leave}>
              <Icon name="note" />
              <span className="word">Spotify</span>
            </button>
            {/* a wrong song, or the last one still shown; nothing to ask again while it already listens */}
            <button
              type="button"
              className="key worded"
              aria-label="Name the song again"
              disabled={!isPlaying || (!hearing.song && !isUnknown)}
              onClick={() => press('recheck')}
            >
              <Icon name="again" />
              <span className="word">Recheck</span>
            </button>
            <ChargeKey charge={charge} />
            {/* its tracks once the disc is known, else the owner's CDs, to say which one it is */}
            {disc ? (
              <button type="button" className="key worded" onClick={() => setSheet('tracks')}>
                <Icon name="list" />
                <span className="word">Tracks</span>
              </button>
            ) : (
              <button type="button" className="key worded" aria-label="Pick a CD" onClick={() => setSheet('cds')}>
                <Icon name="disc" />
                <span className="word">Pick CD</span>
              </button>
            )}
            {IS_SCREEN && clip && <ClipKey clip={clip} hasSong={Boolean(song)} />}
            {null !== volume && (
              <div className="level">
                <Knob value={volume} label="CD volume" onChange={setVolume} />
              </div>
            )}
          </div>
          <div className="key-row transport">
            <button
              type="button"
              className="key dark worded"
              aria-label="Previous track"
              onClick={() => press('previous')}
            >
              <Icon name="previous" filled />
            </button>
            {/* a second press while the disc starts would pause it */}
            <button
              type="button"
              className={`key blue worded play ${isStarting ? 'busy' : ''}`}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              disabled={isStarting}
              onClick={() => press('play')}
            >
              <Icon name={isPlaying ? 'pause' : 'play'} filled />
              <span className="word">{isPlaying ? 'Pause' : 'Play'}</span>
            </button>
            <button type="button" className="key dark worded" aria-label="Stop" onClick={() => press('stop')}>
              <Icon name="stop" filled />
            </button>
            <button type="button" className="key dark worded" aria-label="Next track" onClick={() => press('next')}>
              <Icon name="next" filled />
            </button>
          </div>
        </>
      )}
      {'cds' === sheet && <CdPicker read={hearing.discs} onPick={pickDisc} onClose={closeSheet} />}
      {'tracks' === sheet && disc && (
        <Sheet title={disc.title} detail={releaseDate(disc.released)} isName onClose={closeSheet}>
          <ol className="tracks">
            {disc.tracks.map((track, index) => (
              <li key={index} aria-current={index === disc.at || undefined}>
                <button type="button" className="cd-track" onClick={() => playTrack(index)}>
                  <span className="track-number">{String(index + 1).padStart(2, '0')}</span>
                  <span className="track-title">{track.title}</span>
                  {track.artist !== disc.artist && <span className="track-artist">{track.artist}</span>}
                </button>
              </li>
            ))}
          </ol>
          <button type="button" className="key worded other-cd" onClick={() => setSheet('cds')}>
            <Icon name="disc" />
            <span className="word">Another CD</span>
          </button>
        </Sheet>
      )}
    </section>
  );
};
