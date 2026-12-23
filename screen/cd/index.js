'use strict';

const {spawn} = require('child_process');
const http = require('http');
const {createInterface} = require('readline');
// Volumio's own copies: this plugin has no node_modules
const libQ = require('/volumio/node_modules/kew');
const WebSocket = require('/volumio/node_modules/ws');

const NAME = 'hk_cd';
/** HK's meter service: what the CD plays (hear.py), and its keys. */
const METER = 'http://127.0.0.1:8097';
/** Volumio's Spotify player, which says when it is about to play. */
const SPOTIFY_EVENTS = 'ws://127.0.0.1:9879/events';
const SPOTIFY_RESUME = 'http://127.0.0.1:9879/player/resume';
/** Its log: the only place where it says that the output was taken when it resumed. */
const SPOTIFY_LOG = ['-u', 'go-librespot-daemon', '-f', '-n', '0', '-o', 'cat'];
const REFUSED = /failed starting playback.*busy/;
const TICK_MS = 1000;
const TELL_EVERY_MS = 10000;
const RESTART_MS = 5000;
/** The player that was stopped for the CD may still say it plays. */
const TAKEN_MS = 3000;
/** cd.py leaves the output in this long. */
const LEFT_MS = 150;
/** Spotify refused again this soon after the CD gave way: the output was not free yet. */
const GAVE_WAY_MS = 2000;

const ask = (method, path, body) =>
  new Promise((resolve, reject) => {
    const asked = http.request(METER + path, {method, timeout: 3000}, response => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', part => (text += part));
      response.on('end', () => (response.statusCode < 300 ? resolve(text) : reject(new Error(response.statusCode))));
    });
    asked.on('timeout', () => asked.destroy(new Error('timed out')));
    asked.on('error', reject);
    asked.end(body);
  });

/**
 * Plays the CD of an EP/BC-1 on Volumio's output, as one of its players: whoever starts last has the speakers. cd.py does
 * the sound; this takes over from the player before it, shows the song in Volumio, and leaves when another one starts.
 */
class HkCd {
  constructor(context) {
    this.commandRouter = context.coreCommand;
    this.logger = context.logger;
    this.isOn = false;
    this.isPlaying = false;
    this.takenAt = 0;
    this.gaveWayAt = 0;
    this.shown = {text: '', at: 0};
    this.told = {volume: undefined, at: 0};
  }

  /** Made by Volumio after its plugins: not there yet when this one starts. */
  get machine() {
    return this.commandRouter.stateMachine;
  }

  onVolumioStart() {
    return libQ.resolve();
  }

  onStart() {
    this.isOn = true;
    this.startSound();
    this.followSpotify();
    this.followRefusals();
    this.ticking = setInterval(() => this.tick().catch(error => this.logger.error(`${NAME}: ${error.stack}`)), TICK_MS);

    return libQ.resolve();
  }

  onStop() {
    this.isOn = false;
    clearInterval(this.ticking);
    this.leave();
    if (this.sound) this.sound.kill();
    if (this.spotify) this.spotify.terminate();
    if (this.refusals) this.refusals.kill();
    ask('POST', '/volume', 'null').catch(() => {});

    return libQ.resolve();
  }

  getConfigurationFiles() {
    return ['config.json'];
  }

  getUIConfig() {
    return libQ.resolve({sections: []});
  }

  startSound() {
    const sound = spawn('/usr/bin/python3', [`${__dirname}/cd.py`]);
    this.sound = sound;
    sound.stdin.on('error', () => {});
    sound.stderr.on('data', text => this.logger.error(`${NAME}: ${String(text).trim()}`));
    sound.stdout.on('data', text => {
      for (const word of String(text).split('\n')) {
        if ('sound' === word) this.safely(() => this.take());
        if ('quiet' === word) this.safely(() => this.leave());
      }
    });
    sound.on('exit', () => {
      this.safely(() => this.leave());
      if (this.isOn) setTimeout(() => this.isOn && this.startSound(), RESTART_MS);
    });
    sound.on('error', error => this.logger.error(`${NAME}: ${error.message}`));
  }

  /** The plugin runs inside Volumio: an error here must not take it down. */
  safely(action) {
    try {
      action();
    } catch (error) {
      this.logger.error(`${NAME}: ${error.stack}`);
    }
  }

  tell(order) {
    if (this.sound && this.sound.stdin.writable) this.sound.stdin.write(`${order}\n`);
  }

  /** The CD started: the player before it stops, and the CD has the output. */
  take() {
    const {status, service} = this.machine.getState();
    this.logger.info(`${NAME}: the CD starts${'play' === status ? `, instead of ${service}` : ''}`);
    if ('play' === status) this.commandRouter.volumioStop();

    this.isPlaying = true;
    this.takenAt = Date.now();
    this.shown = {text: '', at: 0};
    this.machine.setConsumeUpdateService(undefined);
    this.machine.setVolatile({service: NAME, callback: () => this.safely(() => this.giveWay())});
    this.show({isPlaying: true, song: null});
    this.tell('go');
  }

  /**
   * The CD is stopped, or another player has the output: Volumio goes back to its queue. Never through a "stop" state,
   * which Volumio takes for the end of a song: it would start the next one of its queue.
   */
  leave() {
    if (!this.isPlaying) return;

    this.isPlaying = false;
    if (this.machine.volatileService !== NAME) return;

    this.machine.volatileCallback = undefined;
    this.machine.unSetVolatile();
    this.machine.currentStatus = 'stop';
    this.machine.pushState();
  }

  /** Another player starts: the output is free at once, and the disc stops. */
  giveWay() {
    if (!this.isPlaying) return;

    this.logger.info(`${NAME}: another player starts, the CD stops`);
    this.gaveWayAt = Date.now();
    this.tell('stop');
    this.leave();
    this.press('stop');
  }

  async tick() {
    if (!this.machine) return;

    this.tellVolume();
    if (!this.isPlaying) return;

    const {status, service} = this.machine.getState();
    if ('play' === status && NAME !== service && Date.now() - this.takenAt > TAKEN_MS) return this.giveWay();

    const heard = await this.read();
    if (heard && this.isPlaying) this.show(heard);
  }

  read() {
    return ask('GET', '/heard')
      .then(text => JSON.parse(text).heard)
      .catch(() => null);
  }

  /** The song on Volumio's page. */
  show({isPlaying, isUnknown, song}) {
    const text = [isPlaying, isUnknown, song && song.key, song && song.heardAt].join(' ');
    if (text === this.shown.text && Date.now() - this.shown.at < TELL_EVERY_MS) return;

    this.shown = {text, at: Date.now()};
    const position = song ? song.positionS + (isPlaying ? (Date.now() - song.heardAt) / 1000 : 0) : 0;
    this.commandRouter.servicePushState(
      {
        status: isPlaying ? 'play' : 'pause',
        service: NAME,
        title: song ? song.title : isUnknown ? 'Unknown track' : 'CD',
        artist: song ? song.artist : '',
        album: (song && song.album) || '',
        albumart: (song && song.artwork) || '/albumart',
        uri: '',
        trackType: 'cd',
        seek: Math.max(0, Math.round(position * 1000)),
        duration: 0,
        samplerate: '44.1 kHz',
        bitdepth: '16 bit',
        channels: 2,
      },
      NAME,
    );
  }

  /** Volumio's volume, for HK's CD view: only known, and shown there, while this plugin plays the CD's sound. */
  tellVolume() {
    const {volume, disableVolumeControl} = this.machine.getState();
    const known = disableVolumeControl || !Number.isFinite(volume) ? null : volume;
    if (known === this.told.volume && Date.now() - this.told.at < TELL_EVERY_MS) return;

    this.told = {volume: known, at: Date.now()};
    ask('POST', '/volume', JSON.stringify(known)).catch(() => {});
  }

  /** Spotify needs the output before it says it plays: the CD leaves as it is about to. */
  followSpotify() {
    const spotify = new WebSocket(SPOTIFY_EVENTS);
    this.spotify = spotify;
    spotify.on('error', () => {});
    spotify.on('message', message => {
      try {
        if ('will_play' === JSON.parse(String(message)).type) this.giveWay();
      } catch (error) {
        // not for us
      }
    });
    spotify.on('close', () => setTimeout(() => this.isOn && this.followSpotify(), RESTART_MS));
  }

  /** A paused song resumed says nothing before it needs the output, and is refused while the CD has it. */
  followRefusals() {
    const refusals = spawn('journalctl', SPOTIFY_LOG);
    this.refusals = refusals;
    createInterface({input: refusals.stdout}).on('line', line => {
      if (REFUSED.test(line)) this.safely(() => this.letSpotifyIn());
    });
    refusals.on('exit', () => setTimeout(() => this.isOn && this.followRefusals(), RESTART_MS));
    refusals.on('error', error => this.logger.error(`${NAME}: ${error.message}`));
  }

  /** The CD gives way, and Spotify gets the play it was refused. */
  letSpotifyIn() {
    this.giveWay();
    // someone else than the CD has the output
    if (Date.now() - this.gaveWayAt > GAVE_WAY_MS) return;

    setTimeout(() => {
      const asked = http.request(SPOTIFY_RESUME, {method: 'POST', timeout: 3000}, response => response.resume());
      asked.on('error', error => this.logger.error(`${NAME}: Spotify: ${error.message}`));
      asked.end();
    }, LEFT_MS);
  }

  // The keys of Volumio's page, passed to the CD player

  press(key) {
    return ask('POST', `/cd/${key}`).catch(error => this.logger.error(`${NAME}: ${key}: ${error.message}`));
  }

  async play() {
    const heard = await this.read();
    if (heard && heard.isCd && !heard.isPlaying) await this.press('play');
  }

  async pause() {
    const heard = await this.read();
    if (heard && heard.isCd && heard.isPlaying) await this.press('play');
  }

  /** Asked by Volumio's page, and by Volumio itself before it plays something else. */
  stop() {
    this.giveWay();

    return libQ.resolve();
  }

  next() {
    return this.press('next');
  }

  previous() {
    return this.press('previous');
  }
}

module.exports = HkCd;
