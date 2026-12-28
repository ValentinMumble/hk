import {describe, expect, it} from 'vitest';
import {cutOut, shownBox} from './cutOut';

const SIZE = 20;
/** A picture painted by a function of its column and row. */
const paint = (color: (column: number, row: number) => number[]) => {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let at = 0; at < SIZE * SIZE; at++) data.set(color(at % SIZE, Math.floor(at / SIZE)), at * 4);

  return {data, width: SIZE, height: SIZE};
};
const isIn = (value: number, from: number, to: number) => value >= from && value <= to;
const alphaAt = (picture: {data: Uint8ClampedArray}, column: number, row: number) =>
  picture.data[(row * SIZE + column) * 4 + 3];

const WHITE = [252, 252, 252, 255];
const BLACK = [20, 20, 20, 255];

describe('cutting a piece out of its photo', () => {
  it('clears a plain background, and keeps white inside the piece', () => {
    const picture = paint((column, row) =>
      isIn(column, 5, 14) && isIn(row, 4, 12) && !(isIn(column, 9, 10) && isIn(row, 7, 8)) ? BLACK : WHITE,
    );
    expect(cutOut(picture)).toBe(true);
    expect(alphaAt(picture, 0, 0)).toBe(0);
    expect(alphaAt(picture, 6, 5)).toBe(255);
    expect(alphaAt(picture, 9, 7)).toBe(255);
    expect(shownBox(picture)).toEqual({left: 5, top: 4, width: 10, height: 9});
  });

  it('works when the piece goes past the edge of the photo', () => {
    const picture = paint((column, row) => (column > 12 && isIn(row, 5, 15) ? BLACK : WHITE));
    expect(cutOut(picture)).toBe(true);
    expect(alphaAt(picture, 19, 10)).toBe(255);
    expect(alphaAt(picture, 2, 10)).toBe(0);
  });

  it('leaves a photo of a room, and one already cut out', () => {
    const room = paint((column, row) => [(column * 37) % 256, (row * 53) % 256, ((column + row) * 29) % 256, 255]);
    const before = room.data.slice();
    expect(cutOut(room)).toBe(false);
    expect(room.data).toEqual(before);
    expect(cutOut(paint((column, row) => (isIn(column, 5, 9) && isIn(row, 5, 9) ? BLACK : [0, 0, 0, 0])))).toBe(false);
  });
});
