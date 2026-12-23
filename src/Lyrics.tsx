import {useEffect, useRef, useState, type ReactNode} from 'react';
import {Marquee} from './Marquee';
import type {Playhead} from './api';
import {IS_SCREEN} from './screenMode';
import {currentLine, LEAD_MS, type SongLyrics} from './useLyrics';
import type {LyricsDelay} from './useLyricsDelay';
import './Lyrics.css';

const TICK_MS = 250;
/** Widths of the placeholder lines shown while the lyrics are found. */
const SKELETON_LINES = ['70%', '85%', '55%', '78%', '62%', '80%'];
/** After a scroll by hand, the lyrics stay where they were put for this long. */
const MANUAL_SCROLL_MS = 4000;

const positionOf = (playhead: Playhead, now: number) =>
  playhead.isPlaying ? playhead.progressMs + now - playhead.readAt : playhead.progressMs;

type LyricsProps = {
  lyrics: SongLyrics;
  playhead: Playhead | null;
  /** How far the time-coded lines were moved, for this song only. */
  delay: LyricsDelay;
  isActive: boolean;
  /** Moves the song to the line tapped; null when it cannot be moved (a CD): the lyrics move to the song instead. */
  onSeek: ((positionMs: number) => void) | null;
};

/** In the place of the words; on the Pi's screen in the middle of the black panel, whose top has the next song. */
const Notice = ({children}: {children: ReactNode}) => {
  const words = <p className="status">{children}</p>;

  return IS_SCREEN ? <div className="screen screen-idle">{words}</div> : words;
};

/** The words of the playing song. With time-coded lines, the current one lights up and stays in the middle. */
export const Lyrics = ({lyrics: {shown, error}, playhead, delay, isActive, onSeek}: LyricsProps) => {
  const [now, setNow] = useState(() => Date.now());
  const scrollRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<Array<HTMLSpanElement | null>>([]);
  /** The line last brought to the middle, -1 when the next scroll should jump there at once. */
  const centredLine = useRef(-1);
  const touchedAt = useRef(0);

  // A new song starts at the top
  useEffect(() => {
    scrollRef.current?.scrollTo({top: 0});
    centredLine.current = -1;
  }, [shown]);

  const synced = shown?.synced ?? null;
  const correctedS = playhead?.correctedS ?? 0;
  /** Seconds the lines are moved forward (or back, below 0). Once put in step by hand, they stay so, whatever Shazam says. */
  const shift = null === delay.delayS ? 0 : delay.delayS - correctedS;

  // The clock only runs while time-coded lines are on screen
  useEffect(() => {
    if (!synced || !isActive) return;

    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);

    return () => window.clearInterval(timer);
  }, [synced, isActive]);

  const current = synced && playhead ? currentLine(synced, positionOf(playhead, now) + LEAD_MS + shift * 1000) : -1;

  // Keep the current line in the middle: at once when the tab opens, smoothly after that
  useEffect(() => {
    if (!isActive) {
      centredLine.current = -1;

      return;
    }

    const container = scrollRef.current;
    const line = lineRefs.current[current];

    if (!container || !line || current === centredLine.current) return;
    if (Date.now() - touchedAt.current < MANUAL_SCROLL_MS) return;

    container.scrollTo({
      top: line.offsetTop - (container.clientHeight - line.offsetHeight) / 2,
      behavior: -1 === centredLine.current ? 'auto' : 'smooth',
    });
    centredLine.current = current;
  }, [current, isActive]);

  const dimmed = playhead?.isPlaying ? '' : 'paused';
  /** To a tenth: a tapped line rarely falls on a whole second. */
  const roundedShift = Math.round(shift * 10) / 10;

  const markTouched = () => {
    touchedAt.current = Date.now();
  };

  const tapLine = (timeMs: number) => {
    // a tap is not a scroll by hand: the tapped line comes to the middle
    touchedAt.current = 0;
    if (onSeek) onSeek(Math.max(0, timeMs - shift * 1000));
    else if (playhead) delay.setDelay((timeMs - positionOf(playhead, Date.now())) / 1000 + correctedS);
  };

  /** Puts lyrics whose times are off back in step; the line being sung comes to the middle again. */
  const move = (seconds: number) => {
    touchedAt.current = 0;
    delay.setDelay(shift + seconds + correctedS);
  };

  return (
    <section className="panel">
      <header className="panel-header lyrics-header">
        <div className="track">
          {shown && (
            <>
              <Marquee className="track-name">{shown.title}</Marquee>
              <Marquee className="track-artist">{shown.artist}</Marquee>
            </>
          )}
        </div>
        {shown && (
          <a className="status name" href={shown.url} target="_blank" rel="noreferrer">
            {shown.source} ↗
          </a>
        )}
      </header>
      {!shown && !error ? (
        <div className="screen lyrics-screen" role="status" aria-label="Finding lyrics">
          <div className="lyrics-skeleton">
            {SKELETON_LINES.map((width, index) => (
              <span key={index} className="skeleton" style={{width}} />
            ))}
          </div>
        </div>
      ) : !shown ? (
        <Notice>😶 {error}</Notice>
      ) : shown.instrumental ? (
        <Notice>🎻 Instrumental</Notice>
      ) : synced ? (
        <div className="screen lyrics-screen timed">
          <div className={`lyrics synced ${dimmed}`} ref={scrollRef} onTouchStart={markTouched} onWheel={markTouched}>
            {synced.map((line, index) => (
              <span
                key={index}
                ref={element => {
                  lineRefs.current[index] = element;
                }}
                className={`line ${index === current ? 'current' : ''}`}
                onClick={() => tapLine(line.timeMs)}
              >
                {line.text || '♪'}
              </span>
            ))}
          </div>
          <div className="lyrics-shift">
            <button type="button" aria-label="Lyrics 1 second back" onClick={() => move(-1)}>
              <svg viewBox="0 0 8 14" aria-hidden="true">
                <path d="M7 1 1 7l6 6" />
              </svg>
            </button>
            <output className={0 === roundedShift ? undefined : 'moved'}>
              {`${roundedShift > 0 ? '+' : ''}${roundedShift} s`}
            </output>
            <button type="button" aria-label="Lyrics 1 second forward" onClick={() => move(1)}>
              <svg viewBox="0 0 8 14" aria-hidden="true">
                <path d="m1 1 6 6-6 6" />
              </svg>
            </button>
          </div>
        </div>
      ) : (
        <div className="screen lyrics-screen">
          <div className={`lyrics ${dimmed}`} ref={scrollRef}>
            {shown.lyrics.split('\n').map((line, index) =>
              /^\[.*\]$/.test(line.trim()) ? (
                <span key={index} className="marker">
                  {line.trim().slice(1, -1)}
                </span>
              ) : (
                <span key={index}>
                  {line}
                  {'\n'}
                </span>
              ),
            )}
          </div>
        </div>
      )}
    </section>
  );
};
