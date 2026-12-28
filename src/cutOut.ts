/** RGBA pixels, as a canvas gives them. */
type Pixels = {data: Uint8ClampedArray; width: number; height: number};

/** How far a pixel may be from the background's colour and still be background (0 to 255, on its furthest channel). */
const SAME = 14;
/** From here on a pixel at the edge is all object: between the two it fades. */
const OTHER = 70;
/** This share of the picture's border must be one colour for the background to be plain. */
const PLAIN_SHARE = 0.6;

/**
 * Clears a plain background (a shop's white one) from the picture's border inwards, so a piece stands on the case
 * itself. False, and nothing changed, when the background is not plain or the picture is already cut out.
 */
export const cutOut = ({data, width, height}: Pixels): boolean => {
  const border: number[] = [];
  for (let column = 0; column < width; column++) border.push(column, (height - 1) * width + column);
  for (let row = 1; row < height - 1; row++) border.push(row * width, row * width + width - 1);
  if (border.some(at => data[at * 4 + 3] < 250)) return false;

  // The border's most common colour, by steps of 16, then its average
  const byColor = new Map<number, number[]>();
  for (const at of border) {
    const color = ((data[at * 4] >> 4) << 8) | ((data[at * 4 + 1] >> 4) << 4) | (data[at * 4 + 2] >> 4);
    const others = byColor.get(color);
    if (others) others.push(at);
    else byColor.set(color, [at]);
  }
  const most = [...byColor.values()].reduce((one, other) => (other.length > one.length ? other : one));
  const back = [0, 1, 2].map(channel => most.reduce((sum, at) => sum + data[at * 4 + channel], 0) / most.length);
  const distance = (at: number) => Math.max(...back.map((value, channel) => Math.abs(data[at * 4 + channel] - value)));

  const starts = border.filter(at => distance(at) <= SAME);
  if (starts.length < border.length * PLAIN_SHARE) return false;

  const isBack = new Uint8Array(width * height);
  const toVisit = [...starts];
  for (const at of starts) isBack[at] = 1;
  const around = (at: number) => {
    const column = at % width;

    return [
      column > 0 ? at - 1 : -1,
      column < width - 1 ? at + 1 : -1,
      at - width,
      at + width < width * height ? at + width : -1,
    ].filter(next => next >= 0);
  };
  for (let at = toVisit.pop(); undefined !== at; at = toVisit.pop()) {
    for (const next of around(at)) {
      if (isBack[next] || distance(next) > SAME) continue;
      isBack[next] = 1;
      toVisit.push(next);
    }
  }

  // The object's edge is mixed with the background: it fades by how much of it is left, in its own colour
  for (let at = 0; at < isBack.length; at++) {
    if (isBack[at] || !around(at).some(next => isBack[next])) continue;
    const share = Math.min(1, distance(at) / OTHER);
    for (const channel of [0, 1, 2]) {
      const pixel = at * 4 + channel;
      data[pixel] = back[channel] + (data[pixel] - back[channel]) / share;
    }
    data[at * 4 + 3] = Math.round(255 * share);
  }
  for (let at = 0; at < isBack.length; at++) if (isBack[at]) data[at * 4 + 3] = 0;

  return true;
};

/** The smallest box round what shows, or null when nothing does. */
export const shownBox = ({data, width, height}: Pixels) => {
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let at = 0; at < width * height; at++) {
    if (data[at * 4 + 3] < 8) continue;
    const column = at % width;
    const row = Math.floor(at / width);
    [left, top] = [Math.min(left, column), Math.min(top, row)];
    [right, bottom] = [Math.max(right, column), Math.max(bottom, row)];
  }

  return right < 0 ? null : {left, top, width: right - left + 1, height: bottom - top + 1};
};
