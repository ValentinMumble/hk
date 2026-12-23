import type {CSSProperties} from 'react';

/** Opened with `?screen`: the copy shown on the Pi's 800x480 touchscreen. */
export const IS_SCREEN = new URLSearchParams(window.location.search).has('screen');

/** The number of keys in a row, for Screen.css to place them. */
export const keysStyle = (count: number) => ({'--keys': count}) as CSSProperties;
