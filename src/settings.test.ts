import {beforeEach, describe, expect, it, vi} from 'vitest';
import {loadSettings, readLink} from './settings';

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

describe('loadSettings', () => {
  const MINE = {agentUrl: HOME, token: 'mine'};
  let stored: string | null;
  const confirm = vi.fn();
  const replaceState = vi.fn();

  const open = (hash: string, homeAgent: string) => {
    vi.stubGlobal('window', {
      location: {hash, pathname: '/', search: ''},
      history: {replaceState},
      localStorage: {getItem: () => stored, setItem: (_key: string, value: string) => (stored = value)},
      matchMedia: () => ({matches: false}),
      confirm,
    });
    vi.stubGlobal('navigator', {});

    return loadSettings(homeAgent);
  };

  beforeEach(() => {
    stored = null;
    vi.clearAllMocks();
  });

  it('takes a link to the home agent, or the first agent of all, without asking', () => {
    expect(open('#owner=mine', HOME)).toEqual(MINE);
    stored = null;
    expect(open('#agent=https://first.example&token=abc', '')).toEqual({
      agentUrl: 'https://first.example',
      token: 'abc',
    });
    expect(confirm).not.toHaveBeenCalled();
  });

  it('keeps your agent when you refuse the one of a link', () => {
    stored = JSON.stringify(MINE);
    confirm.mockReturnValue(false);

    expect(open('#agent=https://evil.example&token=x', HOME)).toEqual(MINE);
    expect(stored).toBe(JSON.stringify(MINE));
    expect(replaceState).toHaveBeenCalled();
  });

  it('asks on a new device too, and takes the agent you accept', () => {
    confirm.mockReturnValue(true);

    expect(open('#agent=https://other.example&token=abc', HOME)?.agentUrl).toBe('https://other.example');
    expect(confirm).toHaveBeenCalledOnce();
  });
});
