import {useState} from 'react';
import {ChargeKey} from './ChargeKey';
import {Disc} from './Disc';
import {Icon} from './Icon';
import {Marquee} from './Marquee';
import {Meter} from './Meter';
import {Knob, Readout, Ticks} from './Readings';
import {Sheet} from './Sheet';
import {IS_SCREEN} from './screenMode';
import {formatTime, releaseDate, splitTitle} from './title';
import type {Charge, Hearing} from './useHeard';

type HeardProps = {hearing: Hearing; charge: Charge | null; positionMs: number | null; durationMs: number | null};

/** The CD player's name, as printed on it. */
const PLAYER = 'EP/BC-1';
/** One tap on a volume key. */
const VOLUME_STEP = 5;

const nothing = () => {
  // a heard song cannot be moved from here
};

/**
 * In the player's place while the Pi hears a CD (or its microphone a song) and Spotify plays nothing: the cover on the
 * disc, the name, where it is, and the CD player's keys. Same boxes as the player, so it is laid out the same way, on the
 * Pi's screen too.
 */
export const Heard = ({hearing, charge, positionMs, durationMs}: HeardProps) => {
  const {isCd, isPlaying, isStarting = false, isUnknown, volume = null, press, setVolume, leave} = hearing;
  const [isListOpen, setListOpen] = useState(false);
  const turnBy = (step: number) => setVolume(Math.min(100, Math.max(0, (volume ?? 0) + step)));
  // over, though nothing else was heard yet: the next one may be on
  const song = null === positionMs ? null : hearing.song;
  // known for the CDs of the owner's collection
  const disc = hearing.song?.disc ?? null;
  const album = song && (disc?.title ?? song.album);
  const upNext = disc?.tracks[disc.at + 1];
  const playTrack = (index: number) => {
    setListOpen(false);
    if (index !== disc?.at) press(`track/${index}`);
  };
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
          <span className="dish hollow" />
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
          <Meter isPlaying={isPlaying} volume={100} />
          {!IS_SCREEN && mark}
        </div>
        <div className="song">
          <Marquee className={`player-title ${song ? 'name' : ''}`}>
            {title}
            {extras.length > 0 && <span className="title-extra">{extras.join(' · ')}</span>}
          </Marquee>
          <div className="artist-row">
            <Marquee className="player-artist name">{song?.artist ?? '\u00a0'}</Marquee>
            <p className="heard-from">{[!isCd && 'heard', album].filter(Boolean).join(' · ')}</p>
            {IS_SCREEN && mark}
          </div>
        </div>
        <div className="seek">
          <Ticks ratio={ratio} />
        </div>
      </div>
      {/* its place is kept while the next song is not known, so the disc does not move */}
      {isCd && (
        <button type="button" className={`up-next ${upNext ? '' : 'hidden'}`} onClick={() => setListOpen(true)}>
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
          <div className={`key-row ${charge ? 'four' : ''}`}>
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
            <button type="button" className="key worded" disabled={!disc} onClick={() => setListOpen(true)}>
              <Icon name="list" />
              <span className="word">Tracks</span>
            </button>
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
      {isListOpen && disc && (
        <Sheet title={disc.title} detail={releaseDate(disc.released)} isName onClose={() => setListOpen(false)}>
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
        </Sheet>
      )}
    </section>
  );
};
