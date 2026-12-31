import {useEffect, type ComponentProps} from 'react';
import {Heard} from './Heard';
import {Lyrics} from './Lyrics';
import {Player} from './Player';
import {heardPlayhead, type Hearing} from './useHeard';
import type {SongLyrics} from './useLyrics';
import type {LyricsDelay} from './useLyricsDelay';
import './Screen.css';

/** Nothing playing, and an agent that cannot tell when something does: Spotify is read every 15 seconds instead of every
 * 2, as the screen stays on all day. Not with a CD player on: Spotify started again takes its place at once. */
const IDLE_POLL_MS = 15_000;
/** The Pi's meter service (screen/meter), which also keeps the screen on while a song plays. */
const SCREEN_URL = 'http://127.0.0.1:8097/screen';

type ScreenProps = {
  player: Omit<ComponentProps<typeof Player>, 'idlePollMs'>;
  lyrics: ComponentProps<typeof Lyrics>['lyrics'];
  playhead: ComponentProps<typeof Lyrics>['playhead'];
  onSeek: (positionMs: number) => void;
  /** What the Pi hears while Spotify plays nothing, null for nothing. */
  hearing: Hearing | null;
  /** A CD player is on, shown or left for Spotify. */
  isCdAround: boolean;
  heardLyrics: SongLyrics & {durationMs: number | null};
  heardAtMs: number | null;
  lyricsDelay: LyricsDelay;
};

/**
 * Laid out like the Mac app: the player on the left, the lyrics on a black screen beside it. While Spotify plays
 * nothing, the CD the Pi hears takes the player's place, with its lyrics.
 */
export const Screen = ({
  player,
  lyrics,
  playhead,
  onSeek,
  hearing,
  isCdAround,
  heardLyrics,
  heardAtMs,
  lyricsDelay,
}: ScreenProps) => {
  const isPlaying = playhead?.isPlaying ?? false;

  // A song playing anywhere keeps the screen on and wakes it up; stopped, it goes off after the usual time
  useEffect(() => {
    fetch(`${SCREEN_URL}?playing=${isPlaying ? 1 : 0}`).catch(() => {
      // no meter service: the screen keeps its own timeout
    });
  }, [isPlaying]);

  return (
    <main className="screen-mode">
      {/* the player stays, hidden, while a heard song shows: it is what sees Spotify start again */}
      <div className="screen-player" hidden={null !== hearing}>
        <Player {...player} idlePollMs={isCdAround ? undefined : IDLE_POLL_MS} />
      </div>
      {hearing && (
        <div className="screen-heard">
          <Heard
            hearing={hearing}
            spotify={player.spotify}
            charge={player.charge}
            clip={player.clip}
            positionMs={heardAtMs}
            durationMs={heardLyrics.durationMs}
          />
        </div>
      )}
      <div className="screen-lyrics">
        {hearing && null !== heardAtMs ? (
          <Lyrics lyrics={heardLyrics} playhead={heardPlayhead(hearing)} delay={lyricsDelay} isActive onSeek={null} />
        ) : !hearing && playhead?.trackId ? (
          <Lyrics lyrics={lyrics} playhead={playhead} delay={lyricsDelay} isActive onSeek={onSeek} />
        ) : (
          <div className="screen screen-idle">
            <p className="status">No lyrics without a song</p>
          </div>
        )}
      </div>
    </main>
  );
};
