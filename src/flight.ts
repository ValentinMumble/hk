/**
 * The way a hand takes the disc off the deck by the top and puts the next one on from there, never twice the same: how
 * much to a side it goes, how far up it is tipped by its edge, how close it comes. `Flight.swift` is the same for the Mac.
 */

/** How far the disc is from lying on the deck, all zeros. Its place is in radii of the disc, its angles in degrees. */
export type Pose = {
  x: number;
  y: number;
  height: number;
  tiltX: number;
  tiltY: number;
  twist: number;
  growth: number;
  /** 1 is out of sight: only for who asked for less motion, else the disc stays solid. */
  gone: number;
};

export type Flight = {ms: number; poses: Pose[]};

/** How far the disc goes, in radii, to be out of the page in a direction (an angle in radians, 0 is right, y down). */
export type ReachOf = (direction: number) => number;

export const ON_DECK: Pose = {x: 0, y: 0, height: 0, tiltX: 0, tiltY: 0, twist: 0, growth: 0, gone: 0};
const FRAME_MS = 1000 / 60;
/** The last bit, let go over the hub, then the wobble of the click. */
const DROP_MS = 130;
const SETTLE_MS = 350;

export const between = (min: number, max: number) => min + Math.random() * (max - min);
const eitherWay = (value: number) => (Math.random() < 0.5 ? -value : value);
const clamp = (value: number) => Math.max(0, Math.min(1, value));

/** A hand's move from 0 to 1: it starts and ends gently. */
const ease = (value: number) => {
  const part = clamp(value);

  return part ** 3 * (10 - 15 * part + 6 * part ** 2);
};

const plus = (pose: Pose, rest: Pose, share: number) => {
  const sum = {...pose};
  for (const key of Object.keys(sum) as (keyof Pose)[]) sum[key] += rest[key] * share;

  return sum;
};

const sample = (ms: number, poseAt: (time: number) => Pose): Flight => {
  const count = Math.ceil(ms / FRAME_MS);

  return {ms, poses: Array.from({length: count + 1}, (_, index) => poseAt((index / count) * ms))};
};

export const poseAt = ({ms, poses}: Flight, time: number) =>
  poses[Math.round(clamp(time / ms) * (poses.length - 1))] ?? ON_DECK;

/** One hand: the pose of the disc it holds, `far` on its way out (0 to 1) and `tipped` up by the edge it holds. */
const takeHand = (reachOf: ReachOf) => {
  // Out by the top, up to 20 degrees to a side
  const direction = -Math.PI / 2 + between(-Math.PI / 9, Math.PI / 9);
  const [toX, toY] = [Math.cos(direction), Math.sin(direction)];
  const reach = reachOf(direction);
  const tip = between(8, 46);
  const bend = between(-0.25, 0.25);
  const twist = eitherWay(between(15, 45));
  const closeness = between(0.05, 0.4);

  return (far: number, tipped: number, height: number): Pose => {
    const tilt = tip * tipped;
    // Tipped, the other edge stays where it is
    const along = far * reach - (1 - Math.cos((tilt * Math.PI) / 180));
    const aside = Math.sin(Math.PI * far) * bend;

    return {
      x: toX * along - toY * aside,
      y: toY * along + toX * aside,
      height,
      tiltX: toY * tilt,
      tiltY: -toX * tilt,
      twist: twist * far,
      growth: 0.15 * height + closeness * far,
      gone: 0,
    };
  };
};

/** Off the deck and out of the page, from where the disc is. */
export const flyOff = (from: Pose, reachOf: ReachOf, isStill: boolean): Flight => {
  const ms = between(750, 950);

  if (isStill) return sample(ms, time => ({...ON_DECK, gone: Math.max(from.gone, ease(time / ms))}));

  const hold = takeHand(reachOf);

  return sample(ms, time => {
    const part = time / ms;
    const pose = hold(ease((part - 0.16) / 0.84), ease(part / 0.6), ease(part / 0.55));

    return plus(pose, from, 1 - ease(part / 0.5));
  });
};

/** From out of the page, or from where the disc is, to just over the hub, a little off; then it drops on it and settles. */
export const flyOn = (from: Pose | null, reachOf: ReachOf, isStill: boolean): Flight => {
  const moveMs = between(1000, 1300);

  if (isStill) return sample(moveMs, time => ({...ON_DECK, gone: (from?.gone ?? 1) * (1 - ease(time / moveMs))}));

  const hold = takeHand(reachOf);
  const lean = between(0, 2) * Math.PI;
  const wobble = between(2, 4);
  const [missX, missY] = [between(-0.05, 0.05), between(-0.06, 0.03)];

  return sample(moveMs + DROP_MS + SETTLE_MS, time => {
    const part = clamp(time / moveMs);
    const far = from ? 0 : 1 - ease(part / 0.86);
    const near = from ? ease(part * 2) : 1 - far;
    const fallen = clamp((time - moveMs) / DROP_MS);
    const above = 1 - fallen ** 2;
    const settling = Math.max(0, time - moveMs - DROP_MS) / 1000;
    const tilt = wobble * (near * above + 0.5 * Math.exp(-11 * settling) * Math.sin(38 * settling));
    const pose = hold(far, from ? 0 : 1 - ease((part - 0.35) / 0.65), (0.2 * near + far) * above);
    const aside = {
      ...ON_DECK,
      x: missX * near * above,
      y: missY * near * above,
      tiltX: Math.cos(lean) * tilt,
      tiltY: Math.sin(lean) * tilt,
    };

    return plus(plus(pose, aside, 1), from ?? ON_DECK, 1 - ease(part / 0.86));
  });
};

/** The flight on the page: the disc, and its shadow, which spreads and softens as it goes up. */
export const framesOf = ({poses}: Flight, radius: number) => ({
  disc: poses.map(({x, y, tiltX, tiltY, twist, growth, gone}) => ({
    transform: `perspective(${radius * 8.5}px) translate(${x * radius}px, ${y * radius}px) rotateX(${tiltX}deg) rotateY(${tiltY}deg) rotate(${twist}deg) scale(${1 + growth})`,
    opacity: 1 - gone,
  })),
  shadow: poses.map(({x, y, height, tiltX, tiltY, growth, gone}) => {
    const flat = (tilt: number) => Math.cos((tilt * Math.PI) / 180) * (1 + growth);

    return {
      transform: `translate(${(x + 0.02 + 0.15 * height) * radius}px, ${(y + 0.06 + 0.3 * height) * radius}px) scale(${flat(tiltY)}, ${flat(tiltX)})`,
      filter: `blur(${(0.05 + 0.16 * height) * radius}px)`,
      opacity: (0.5 - 0.15 * height) * (1 - gone),
    };
  }),
});
