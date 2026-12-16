import {existsSync, mkdtempSync} from 'node:fs';
import {createServer, type Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {createHueBridge, toScenes} from './hue.js';

describe('toScenes', () => {
  it('drops temporary scenes, names the room and sorts by name', () => {
    const scenes = {
      abc: {name: 'Relax', type: 'GroupScene', group: '1'},
      def: {name: 'Bright', type: 'GroupScene', group: '2'},
      ghi: {name: 'Tmp', type: 'LightScene', recycle: true},
      jkl: {name: 'Loose', type: 'LightScene'},
    };
    const groups = {'1': {name: 'Living room'}, '2': {name: 'Bedroom'}};

    expect(toScenes(scenes, groups)).toEqual([
      {id: 'def', name: 'Bright', room: 'Bedroom'},
      {id: 'jkl', name: 'Loose', room: null},
      {id: 'abc', name: 'Relax', room: 'Living room'},
    ]);
  });
});

describe('createHueBridge', () => {
  let server: Server | null = null;

  afterEach(() => {
    server?.close();
    server = null;
  });

  /** A bridge whose button is pressed just before the given try. */
  const fakeBridge = async (pressedAt: number) => {
    let tries = 0;
    server = createServer((request, response) => {
      const reply =
        'POST' === request.method
          ? ++tries >= pressedAt
            ? [{success: {username: 'key'}}]
            : [{error: {type: 101, description: 'link button not pressed'}}]
          : '/api/key/lights' === request.url
            ? {'1': {name: 'Lamp', state: {on: true, bri: 254}}}
            : [{error: {description: 'unauthorized user'}}];
      response.end(JSON.stringify(reply));
    });
    await new Promise<void>(resolve => server?.listen(0, '127.0.0.1', resolve));

    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  const newFile = () => join(mkdtempSync(join(tmpdir(), 'hue-')), 'hue.json');

  it('waits for the button, keeps the key for the next start, and forgets it', async () => {
    const url = await fakeBridge(3);
    const file = newFile();
    const bridge = createHueBridge({file, find: async () => [url], pauseMs: 1});

    expect(bridge.hue()).toBeNull();
    await bridge.pair();
    expect((await bridge.hue()?.lights())?.[0].name).toBe('Lamp');

    const restarted = createHueBridge({file});
    expect((await restarted.hue()?.lights())?.[0].name).toBe('Lamp');

    restarted.forget();
    expect(restarted.hue()).toBeNull();
    expect(existsSync(file)).toBe(false);
  });

  it('says what went wrong when no bridge is added', async () => {
    const url = await fakeBridge(Infinity);
    const file = newFile();
    const pairWith = (urls: string[]) =>
      createHueBridge({file, find: async () => urls, pairingMs: 30, pauseMs: 1}).pair();

    await expect(pairWith([])).rejects.toThrow('No Hue bridge found');
    await expect(pairWith([url])).rejects.toThrow('button was not pressed');
    await expect(pairWith(['http://127.0.0.1:1'])).rejects.toThrow('ECONNREFUSED');
    expect(existsSync(file)).toBe(false);
  });
});
