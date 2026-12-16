import {describe, expect, it} from 'vitest';
import {readLink} from './settings';

const HOME = 'https://home.example.ts.net';

describe('readLink', () => {
  it('takes the key of the home agent', () => {
    expect(readLink('https://hk.vumble.dev/#owner=abc123', HOME)).toEqual({agentUrl: HOME, token: 'abc123'});
  });

  it('takes another agent with its key', () => {
    expect(readLink('https://hk.vumble.dev/#agent=https://other.example/&token=abc123', HOME)).toEqual({
      agentUrl: 'https://other.example',
      token: 'abc123',
    });
  });

  it('gives nothing without a key, or without an agent to send it to', () => {
    expect(readLink('', HOME)).toBeNull();
    expect(readLink('#agent=https://other.example', HOME)).toBeNull();
    expect(readLink('#owner=abc123', '')).toBeNull();
  });
});
