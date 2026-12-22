import {describe, expect, it} from 'vitest';
import {isClosing} from './useSwipeDown';

describe('isClosing', () => {
  it('closes past a third of the sheet, however slowly', () => {
    expect(isClosing(250, 0, 700)).toBe(true);
    expect(isClosing(150, 0, 700)).toBe(false);
  });

  it('closes on a short quick flick', () => {
    expect(isClosing(60, 0.9, 700)).toBe(true);
    expect(isClosing(60, 0.2, 700)).toBe(false);
  });

  it('stays for a tap that slipped', () => {
    expect(isClosing(8, 2, 700)).toBe(false);
  });
});
