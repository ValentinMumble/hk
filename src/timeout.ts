/** `AbortSignal.timeout(ms)`, which Chrome only has since 103: the Pi's screen runs Chromium 92. */
export const timeoutSignal = (ms: number): AbortSignal => {
  if ('function' === typeof AbortSignal.timeout) return AbortSignal.timeout(ms);

  const controller = new AbortController();
  window.setTimeout(() => controller.abort(), ms);

  return controller.signal;
};
