# Spotify Lyrics — VS Code extension

Shows time-synced lyrics for the song playing on Spotify in an activity-bar
side panel (webview view `spotify-lyrics.view`). Two runtimes:

| Runtime | Entry | Bundler | Output |
|---|---|---|---|
| Extension host (Node) | `src/extension/index.ts` | esbuild (`esbuild.js`) | `out/extension.js` |
| Webview (browser, Svelte 5, legacy `export let`/`on:` syntax) | `src/main.ts` | rollup (`rollup.config.js`) | `out/compiled/bundle.{js,css}` |

## Commands
- `npm run compile` — type-check + lint + both bundles (use this to verify changes)
- `npm run watch` — esbuild + tsc + rollup watchers; F5 launches the Extension Development Host
- **Gotcha:** `tsconfig.json` *excludes* `src/extension`, so `npm run check-types` does not type-check the provider/commands. Check them with:
  `npx tsc --noEmit --strict --skipLibCheck --module esnext --moduleResolution bundler --target esnext --types node,vscode src/extension/index.ts`
- `src/test/extension.test.ts` is only the scaffold sample test.

## File index
**Extension host**
- `src/extension/index.ts` — `activate`: registers commands + webview provider.
- `src/extension/commands.ts` — command handlers (login, sync offset earlier/later/reset) and `getSyncOffset()` (reads setting).
- `src/extension/lyrics.provider.ts` — `LyricsWebviewProvider`: builds webview HTML (CSP, nonce, stylesheet links), handles webview messages, **polls Spotify** while the view is visible, compensates progress for latency, posts tracks/settings to the webview.
- `src/domains/auth/auth.service.ts` — login/logout/`isAuthenticated` (auto-refreshes expired token), emits `authStatusChanged`, URI handler for OAuth callback.
- `src/domains/auth/code.service.ts` — Spotify PKCE flow: client id, redirect URI, scopes, token exchange/refresh.
- `src/domains/spotify/spotify.service.ts` — `getPlaybackSample()`: `/me/player/currently-playing` with RTT measurement; returns `null` when nothing/non-track is playing.
- `src/domains/spotify/lyrics.service.ts` — lrclib.net lookup: `/get` by signature+duration first, then `/search` fallbacks choosing the closest-duration result; per-track cache; LRC parser (supports `[offset:]`, multiple timestamps per line).
- `src/domains/spotify/*.types.ts` — `TrackInfo`, `PlaybackSample`, `Track` (webview payload), `SyncedLyrics`, Spotify/lrclib API shapes.
- `src/store/store.ts` — SecretStorage wrapper (`ACCESS_TOKEN`, `REFRESH_TOKEN`, `TOKEN_EXPIRY`, `CODE_VERIFIER`).
- `src/info/log.ts` — prefixed `showInformation/Warning/ErrorMessage`.
- `src/constants.ts` — shared by both runtimes: `COMMANDS`, `CONFIG`, `SYNC` (poll interval, offset step), `MESSAGES`, `EVENTS`.

**Webview**
- `src/main.ts` → `src/components/app.svelte` (auth gate: Loading / Unauthenticated / Lyrics + Log Out button).
- `src/components/lyrics.svelte` — renders track + lyrics, rAF loop picks current line, auto-scrolls; swaps lyrics when `trackId` changes.
- `src/components/playback-clock.ts` — `PlaybackClock` (drift-correcting position estimate) + `findLyricIndex` (binary search). Pure TS, no DOM deps.
- `src/components/api.ts` — `acquireVsCodeApi()` store.
- `media/styles/{reset,vscode,globals}.css` — loaded by the provider's HTML before the Svelte bundle CSS. `globals.css` holds spacing/typography/transition tokens.

## Message protocol (`MESSAGES` in constants.ts)
Webview → host: `request-auth-status`, `request-log-in`, `request-log-out`, `request-current-track` (starts polling + sends settings).
Host → webview: `send-auth-status {isAuthenticated}`, `send-current-track {track: Track | null}`, `send-settings {syncOffsetMs}`.

## Lyric sync pipeline
1. Provider polls every `SYNC.POLL_INTERVAL_MS` (3s), sooner near song end so skips/new songs are picked up fast; stops when the view is hidden/disposed or the user is logged out.
2. Sample progress is corrected by `rtt/2` + time spent since the response (e.g. lyric fetch) before posting.
3. Webview `PlaybackClock.update()`: snaps on first sample / play-state change / drift > 1.5s (seek); ignores < 40ms; otherwise slews gradually (≤25% rate change, never backwards), trusting low-RTT samples more.
4. Displayed position = clock + user setting `spotifyLyrics.syncOffsetMs` (positive = earlier). Commands `spotify-lyrics.syncEarlier/Later` (also view-title buttons) nudge it by 250ms.

## Theming
Everything colors from `--vscode-*` CSS variables (side bar background/foreground, `descriptionForeground`, `textLink-foreground` for the current line, scrollbar slider vars). VS Code updates these live on theme change. High-contrast themes are handled via `body.vscode-high-contrast*` classes. Don't hardcode colors.

## Conventions
Prettier: single quotes, no trailing commas, svelte indent script/style. Services are singletons via `getInstance(context)`.
