import {useRef, type CSSProperties, type PointerEvent} from 'react';
import './Readings.css';

/** The seven bars of a digit, drawn in a box of 12 by 20; the next digit starts 15 further, a colon takes 5. */
const across = (middle: number) => `M2.1 ${middle}L3.3 ${middle - 1.15}H8.7L9.9 ${middle}L8.7 ${middle + 1.15}H3.3Z`;
const down = (middle: number, from: number) => `M${middle} ${from}l1.15 1.2v5l-1.15 1.2l-1.15 -1.2v-5Z`;
const BARS: Record<string, string> = {
  a: across(1.6),
  b: down(10.4, 2.1),
  c: down(10.4, 10.5),
  d: across(18.4),
  e: down(1.6, 10.5),
  f: down(1.6, 2.1),
  g: across(10),
};
const LIT: Record<string, string> = {
  '0': 'abcdef',
  '1': 'bc',
  '2': 'abdeg',
  '3': 'abcdg',
  '4': 'bcfg',
  '5': 'acdfg',
  '6': 'acdefg',
  '7': 'abc',
  '8': 'abcdefg',
  '9': 'abcdfg',
};
const stepOf = (character: string) => (':' === character ? 5 : 15);

/** Red seven-bar digits, the bars that are off showing faintly. For counts and times, on black only. */
export const Digits = ({text, height = 20}: {text: string; height?: number}) => {
  const characters = [...text];
  const width = characters.reduce((total, character) => total + stepOf(character), 0);
  let left = 0;

  return (
    <svg
      className="digits"
      viewBox={`0 -1 ${width} 22`}
      width={(width * height) / 22}
      height={height}
      role="img"
      aria-label={text.trim()}
    >
      {characters.map((character, index) => {
        const offset = left;
        left += stepOf(character);

        return (
          <g key={index} transform={`translate(${offset} 0)`}>
            {':' === character ? (
              <path d="M-0.4 6.5a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0M-0.4 13.5a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0" />
            ) : (
              Object.entries(BARS).map(([bar, path]) => (
                <path key={bar} d={path} className={LIT[character]?.includes(bar) ? undefined : 'unlit'} />
              ))
            )}
          </g>
        );
      })}
    </svg>
  );
};

/** Digits in small black windows, one for each text, their names printed above on a thin line. */
export const Readout = ({items}: {items: {label: string; text: string}[]}) => (
  <div className="readout">
    {items.map(({label, text}) => (
      <div key={label} role="group" aria-label={label}>
        <span className="readout-label">{label}</span>
        <span className="window">
          <Digits text={text} height={19} />
        </span>
      </div>
    ))}
  </div>
);

/** A row of small bars, lit up to where `ratio` (0 to 1) is, the last one orange. */
export const Ticks = ({ratio, count = 60}: {ratio: number; count?: number}) => (
  <div
    className="ticks"
    style={{'--head': Math.round(ratio * (count - 1)), '--ticks': count} as CSSProperties}
    aria-hidden="true"
  />
);

/** A finger travels this far to turn the knob from one end to the other. */
const KNOB_TRAVEL_PX = 200;
const MARKS = Array.from({length: 11}, (_unused, index) => -135 + 27 * index);

type KnobProps = {value: number; label: string; isDisabled?: boolean; onChange: (value: number) => void};

/** A light cap in a round dish, 0 to 100, with marks lit up to where it points. Dragged up or to the right, it goes up. */
export const Knob = ({value, label, isDisabled = false, onChange}: KnobProps) => {
  const start = useRef<{x: number; y: number; value: number} | null>(null);
  const angle = -135 + 2.7 * value;
  const change = (next: number) => onChange(Math.round(Math.min(100, Math.max(0, next))));

  const turn = (event: PointerEvent) => {
    if (!start.current) return;

    const distance = event.clientX - start.current.x - (event.clientY - start.current.y);
    change(start.current.value + (distance / KNOB_TRAVEL_PX) * 100);
  };

  const release = () => {
    start.current = null;
  };

  return (
    <div
      className={`knob ${isDisabled ? 'dim' : ''}`}
      role="slider"
      tabIndex={isDisabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      aria-disabled={isDisabled}
      data-no-swipe
      onPointerDown={event => {
        if (isDisabled) return;

        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = {x: event.clientX, y: event.clientY, value};
      }}
      onPointerMove={turn}
      onPointerUp={release}
      onPointerCancel={release}
      onKeyDown={event => {
        if (isDisabled || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;

        event.preventDefault();
        change(value + ('ArrowUp' === event.key ? 5 : -5));
      }}
    >
      <svg viewBox="-50 -50 100 100" aria-hidden="true">
        {MARKS.map(mark => (
          <path
            key={mark}
            d="M0 -49V-43"
            transform={`rotate(${mark})`}
            className={mark <= angle + 0.5 ? 'mark lit' : 'mark'}
          />
        ))}
      </svg>
      <span className="dish" />
      <span className="cap" />
      <span className="pointer" style={{transform: `rotate(${angle}deg)`}} />
    </div>
  );
};
