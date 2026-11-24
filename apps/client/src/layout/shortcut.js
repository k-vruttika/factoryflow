export const isMac = () =>
  /Mac|iPhone|iPad/i.test(window.navigator.platform || window.navigator.userAgent);

/** Label for the command palette shortcut on this platform. */
export const shortcutLabel = () => (isMac() ? '⌘K' : 'Ctrl K');
