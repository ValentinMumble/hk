import {request} from 'node:http';
import {listenTo} from './socket.js';

/** go-librespot, Volumio's Spotify player: it hears of what the account plays on every device, not only on the Pi. */
const PLAYER = 'http://127.0.0.1:9879';
/** Gone, it may be restarting; then it may not be there at all. */
const RETRY_MS = 5000;
const MAX_RETRY_MS = 60_000;
const CHECK_MS = 60_000;
const TIMEOUT_MS = 4000;
/** What the player does itself, it says before Spotify knows: told again once Spotify has had its time. */
const SETTLED_MS = 2000;
/** The meter service writes at least every 15 seconds. */
const SILENCE_MS = 40_000;

export type Watch = {
  onChange: () => void;
  /** Whether changes are heard of now. */
  onFollowed: (isFollowed: boolean) => void;
};

/** Connects again each time it closes, less and less often while it does not open. */
const keepOpen = (connect: (onOpen: () => void, onClose: () => void) => void) => {
  let wait = RETRY_MS;
  const open = () =>
    connect(
      () => (wait = RETRY_MS),
      () => {
        setTimeout(open, wait);
        wait = Math.min(MAX_RETRY_MS, wait * 2);
      },
    );

  open();
};

/** The account the player is signed in to, null when it is not or does not say. */
const playerAccount = (player: string): Promise<string | null> =>
  new Promise(resolve => {
    const asked = request(`${player}/status`, {timeout: TIMEOUT_MS}, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => (body += chunk));
      response.on('end', () => {
        try {
          resolve((JSON.parse(body) as {username?: string}).username ?? null);
        } catch {
          resolve(null);
        }
      });
    });

    asked.on('timeout', () => asked.destroy(new Error('timed out')));
    asked.on('error', () => resolve(null));
    asked.end();
  });

/** News of the whole account, which comes from Spotify; every other message is about the player itself. */
const isFromSpotify = (message: string): boolean => {
  try {
    return 'cluster' === (JSON.parse(message) as {type?: string}).type;
  } catch {
    return false;
  }
};

/**
 * Follows what Spotify plays, on any device. The player keeps the account of whoever picked it last: only `account`'s
 * changes count, so each event and each minute checks whose it is.
 */
export const followPlayer = (account: () => Promise<string>, {onChange, onFollowed}: Watch, player = PLAYER) => {
  keepOpen((onOpen, onClose) => {
    let isOpen = false;
    let isOurs = false;
    let settling: NodeJS.Timeout | undefined;
    const check = async () => {
      const [theirs, ours] = await Promise.all([playerAccount(player), account().catch(() => null)]);

      if (!isOpen) return;

      isOurs = null !== ours && theirs?.toLowerCase() === ours.toLowerCase();
      onFollowed(isOurs);
    };
    const checking = setInterval(check, CHECK_MS);

    listenTo(`${player.replace(/^http/, 'ws')}/events`, {
      onOpen: () => {
        isOpen = true;
        onOpen();
        check();
      },
      onMessage: message => {
        if (isOurs) onChange();
        if (isOurs && !isFromSpotify(message)) {
          clearTimeout(settling);
          settling = setTimeout(onChange, SETTLED_MS);
        }
        check();
      },
      onClose: () => {
        isOpen = false;
        clearInterval(checking);
        clearTimeout(settling);
        onFollowed(false);
        onClose();
      },
    });
  });
};

/** Follows what the Pi hears: the meter service says when its answer changes. An older one, or none, is not followed. */
export const followMeter = (meter: string, {onChange, onFollowed}: Watch) => {
  keepOpen((onOpen, onClose) => {
    let isClosed = false;
    const close = () => {
      if (isClosed) return;

      isClosed = true;
      asked.destroy();
      onFollowed(false);
      onClose();
    };
    const asked = request(`${meter}/changes`, {timeout: SILENCE_MS}, response => {
      response.on('error', close);
      response.on('close', close);

      if (200 !== response.statusCode) return close();

      onOpen();
      onFollowed(true);
      response.setEncoding('utf8');
      response.on('data', (text: string) => {
        if (text.includes('data:')) onChange();
      });
    });

    asked.on('timeout', close);
    asked.on('error', close);
    asked.end();
  });
};
