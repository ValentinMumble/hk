import {Disc} from './Disc';
import {Marquee} from './Marquee';
import {Meter} from './Meter';
import {Readout, Ticks} from './Readings';
import {formatTime, splitTitle} from './title';
import type {HeardSong} from './useHeard';

type HeardProps = {song: HeardSong; positionMs: number; durationMs: number | null};

const nothing = () => {
  // a heard song cannot be played, paused or moved from here
};

/**
 * In the player's place on the Pi's screen while the microphone hears a song (a CD, say) and Spotify plays nothing: its
 * cover on the disc, its name, where it is, and the L and R bars following the microphone. Same boxes as the player, so
 * the screen's grid lays it out the same way.
 */
export const Heard = ({song, positionMs, durationMs}: HeardProps) => {
  const [minutes, seconds] = formatTime(positionMs).split(':');
  const left = durationMs ? formatTime(Math.max(0, durationMs - positionMs)).padStart(5, '0') : '     ';
  const ratio = durationMs ? Math.min(1, positionMs / durationMs) : 0;
  const {title, extras} = splitTitle(song.title);

  return (
    <div className="screen-heard">
      <Disc
        artwork={song.artwork}
        isLoading={false}
        isPopping={false}
        isEnding={false}
        canTurn={false}
        onTap={nothing}
        onTurn={nothing}
        onRelease={nothing}
      />
      <Meter isPlaying volume={100} />
      <div className="song">
        <Marquee className="player-title name">
          {title}
          {extras.length > 0 && <span className="title-extra">{extras.join(' · ')}</span>}
        </Marquee>
        <div className="artist-row">
          <Marquee className="player-artist name">{song.artist}</Marquee>
          <p className="heard-from">heard{song.album ? ` · ${song.album}` : ''}</p>
        </div>
      </div>
      <div className="seek">
        <Ticks ratio={ratio} />
      </div>
      <div className="readouts">
        <Readout
          items={[
            {label: 'Min', text: minutes.padStart(3, '0')},
            {label: 'Sec', text: seconds.padStart(3, '0')},
            {label: 'Left', text: left},
          ]}
        />
      </div>
    </div>
  );
};
