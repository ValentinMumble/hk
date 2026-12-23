import {Icon} from './Icon';
import {IS_SCREEN} from './screenMode';
import type {ClipControl} from './useClip';

/** Shows the song's video clip; off without a song, or when it has none. On the Pi's screen, one of the worded keys. */
export const ClipKey = ({clip: {isNone, open}, hasSong}: {clip: ClipControl; hasSong: boolean}) => (
  <button
    type="button"
    className={IS_SCREEN ? 'key worded' : 'key square clip-corner'}
    aria-label={isNone ? 'No video clip' : 'Video clip'}
    disabled={!hasSong || isNone}
    onClick={open}
  >
    <Icon name="clip" />
    {IS_SCREEN && <span className="word">Clip</span>}
  </button>
);
