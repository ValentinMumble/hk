import {describe, expect, it} from 'vitest';
import {boughtWhen, joinBought, splitBought, today, writePrice} from './gearText';

describe('when a piece was bought', () => {
  it('splits the date from the rest', () => {
    expect(splitBought('12 Mar 2020, a shop')).toEqual({when: '12 Mar 2020', where: 'a shop'});
    expect(splitBought('Mar 2020: two boxes, a shop')).toEqual({when: 'Mar 2020', where: 'two boxes, a shop'});
    expect(splitBought('2020')).toEqual({when: '2020', where: ''});
    expect(splitBought('a gift')).toEqual({when: '', where: 'a gift'});
    expect(splitBought(undefined)).toEqual({when: '', where: ''});
  });

  it('writes dates one way, however they are typed', () => {
    expect(joinBought('12/03/2020', 'a shop')).toBe('12 Mar 2020, a shop');
    expect(joinBought('3 march 2020', '')).toBe('3 Mar 2020');
    expect(joinBought('Mar 2020', 'a shop')).toBe('Mar 2020, a shop');
    expect(joinBought('', 'a gift')).toBe('a gift');
  });

  it('refuses what is not a date', () => {
    for (const when of ['last week', '12 Foo 2020', '40 Mar 2020', '12/13/2020', '12 Mar 2020 or so', '20201']) {
      expect(joinBought(when, '')).toBeNull();
    }
  });

  it('sorts by day, a month alone before its days', () => {
    const newestFirst = ['12 Mar 2020, a shop', '3 Mar 2020', 'Mar 2020', '28 Feb 2020', '2020', '2011'];
    const shuffled = [...newestFirst].reverse();
    expect(shuffled.sort((one, other) => (boughtWhen(other) ?? 0) - (boughtWhen(one) ?? 0))).toEqual(newestFirst);
    expect(boughtWhen('a gift')).toBeNull();
  });

  it('writes prices one way, and leaves words alone', () => {
    expect(['12,34', '€12.34', '12.34 €', '56', '56,7', '1 234,00', ''].map(writePrice)).toEqual([
      '€12.34',
      '€12.34',
      '€12.34',
      '€56',
      '€56.70',
      '€1234',
      '',
    ]);
    for (const price of ['about €10', '$10', '€10 for both']) expect(writePrice(price)).toBe(price);
  });

  it('writes today', () => expect(today(new Date(2020, 2, 12))).toBe('12 Mar 2020'));
});
