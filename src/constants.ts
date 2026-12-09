export const EXT_INFO = {
  name: 'Spotify Lyrics',
  id: 'spotify-lyrics',
  description: 'View lyrics for the currently playing Spotify track.'
};

export const COMMANDS = {
  TEST: 'spotify-lyrics.test',
  LOGIN: 'spotify-lyrics.login',
  SYNC_EARLIER: 'spotify-lyrics.syncEarlier',
  SYNC_LATER: 'spotify-lyrics.syncLater',
  SYNC_RESET: 'spotify-lyrics.syncReset'
} as const;

// user settings (contributes.configuration in package.json)
export const CONFIG = {
  SECTION: 'spotifyLyrics',
  SYNC_OFFSET_MS: 'syncOffsetMs'
} as const;

// lyric sync tuning
export const SYNC = {
  // how often to resample Spotify while the view is visible
  POLL_INTERVAL_MS: 3000,
  // step used by the earlier/later commands
  OFFSET_STEP_MS: 250
} as const;

export const WEBVIEW_VIEW_ID = 'spotify-lyrics.view';

export const MESSAGES = {
  REQ_AUTH_STATUS: 'request-auth-status',
  SEND_AUTH_STATUS: 'send-auth-status',
  REQ_LOG_IN: 'request-log-in',
  REQ_LOG_OUT: 'request-log-out',
  REQ_TRACK: 'request-current-track',
  SEND_TRACK: 'send-current-track',
  SEND_SETTINGS: 'send-settings'
} as const;

export const EVENTS = {
  AUTH_STATUS_CHANGED: 'authStatusChanged'
} as const;

export const BUTTONS = {
  LOG_IN: 'Log in'
} as const;
