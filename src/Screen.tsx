import {useEffect, type ComponentProps} from 'react';
import {Heard} from './Heard';
import {Lyrics} from './Lyrics';
import {Player} from './Player';
import {heardPlayhead, useHeard, useHeardLyrics, useHeardPosition} from './useHeard';
import './Screen.css';

/** Nothing playing: Spotify is read every 15 seconds instead of every 2, as the screen stays on all day. */
const IDLE_POLL_MS = 15_000;
/** The Pi's meter service (screen/meter), which also keeps the screen on while a song plays. */
const SCREEN_URL = 'http://127.0.0.1:8097/screen';

type ScreenProps = {
  player: Omit<ComponentProps<typeof Player>, 'idlePollMs'>;
  lyrics: ComponentProps<typeof Lyrics>['lyrics'];
  playhead: ComponentProps<typeof Lyrics>['playhead'];
  onSeek: (positionMs: number) => void;
};

const nowhere = () => {
  // a heard song cannot be moved
};

/**
 * Laid out like the Mac app: the player on the left, the lyrics on a black screen beside it. While Spotify plays
 * nothing, a song the Pi's microphone hears (a CD, say) takes the player's place, with its lyrics.
 */
export const Screen = ({player, lyrics, playhead, onSeek}: ScreenProps) => {
  const isPlaying = playhead?.isPlaying ?? false;
  const heard = useHeard(!isPlaying);
  const heardLyrics = useHeardLyrics(heard);
  const heardAt = useHeardPosition(heard, heardLyrics.durationMs);
  const isHearing = null !== heard && null !== heardAt && !isPlaying;

  // A song playing anywhere keeps the screen on and wakes it up; stopped, it goes off after the usual time
  useEffect(() => {
    fetch(`${SCREEN_URL}?playing=${isPlaying ? 1 : 0}`).catch(() => {
      // no meter service: the screen keeps its own timeout
    });
  }, [isPlaying]);

  return (
    <main className="screen-mode">
      {/* the player stays, hidden, while a heard song shows: it is what sees Spotify start again */}
      <div className="screen-player" hidden={isHearing}>
        <Player {...player} idlePollMs={IDLE_POLL_MS} />
      </div>
      {isHearing && <Heard song={heard} positionMs={heardAt} durationMs={heardLyrics.durationMs} />}
      <div className="screen-lyrics">
        {isHearing ? (
          <Lyrics lyrics={heardLyrics} playhead={heardPlayhead(heard)} isActive onSeek={nowhere} />
        ) : playhead?.trackId ? (
          <Lyrics lyrics={lyrics} playhead={playhead} isActive onSeek={onSeek} />
        ) : (
          <div className="screen screen-idle">
            <p className="status">No lyrics without a song</p>
          </div>
        )}
      </div>
    </main>
  );
};
