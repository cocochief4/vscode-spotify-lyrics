import * as vscode from 'vscode';
import {
  BUTTONS,
  COMMANDS,
  CONFIG,
  EVENTS,
  MESSAGES,
  SYNC,
  WEBVIEW_VIEW_ID
} from '../constants';
import { AuthService } from '../domains/auth/auth.service';
import { SpotifyService } from '../domains/spotify/spotify.service';
import { LyricsService } from '../domains/spotify/lyrics.service';
import type { Track } from '../domains/spotify/spotify.types';
import { getSyncOffset } from './commands';
import { getNonce } from '../utils/nonce';
import { showWarningMessage } from '../info/log';

export const registerLyricsWebview = (context: vscode.ExtensionContext) => {
  const provider = new LyricsWebviewProvider(context);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      LyricsWebviewProvider.viewType,
      provider
    )
  );
};

class LyricsWebviewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = WEBVIEW_VIEW_ID;

  private _view?: vscode.WebviewView;
  private _authService: AuthService;
  private _spotifyService: SpotifyService;
  private _lyricsService: LyricsService;

  // polling state
  private _pollTimer?: NodeJS.Timeout;
  private _polling = false;
  private _pollInFlight = false;

  constructor(private readonly _context: vscode.ExtensionContext) {
    this._authService = AuthService.getInstance(_context);
    this._spotifyService = SpotifyService.getInstance(_context);
    this._lyricsService = LyricsService.getInstance(_context);
  }

  // init method to set up the webview
  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ) {
    this.initWebview(webviewView);
    this.setupListeners(webviewView);
    // check initial auth status
    this.checkAuthentication();
  }

  private initWebview(webview: vscode.WebviewView) {
    this._view = webview;

    webview.webview.options = {
      enableScripts: true,
      localResourceRoots: [this._context.extensionUri]
    };

    webview.webview.html = this._getHtmlForWebview(webview.webview);
  }

  private setupListeners(webview: vscode.WebviewView) {
    webview.webview.onDidReceiveMessage(
      async (message) => {
        switch (message.type) {
          // if the webview asks to check user auth
          case MESSAGES.REQ_AUTH_STATUS:
            await this.sendAuthStatus();
            break;
          // login from webview button
          case MESSAGES.REQ_LOG_IN:
            await vscode.commands.executeCommand(COMMANDS.LOGIN);
            break;
          case MESSAGES.REQ_LOG_OUT:
            await this._authService.logout();
            break;
          case MESSAGES.REQ_TRACK:
            this.checkAuthentication();
            this.sendSettings();
            this.startPolling();
            break;
        }
      },
      undefined,
      this._context.subscriptions
    );

    // only poll Spotify while the panel is actually visible
    webview.onDidChangeVisibility(
      () => (webview.visible ? this.startPolling() : this.stopPolling()),
      undefined,
      this._context.subscriptions
    );
    webview.onDidDispose(
      () => {
        this.stopPolling();
        this._view = undefined;
      },
      undefined,
      this._context.subscriptions
    );

    // push manual offset changes to the webview immediately
    this._context.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration(CONFIG.SECTION)) {
          this.sendSettings();
        }
      })
    );

    // listen to auth status changes
    this._authService.on(EVENTS.AUTH_STATUS_CHANGED, () => {
      this.sendAuthStatus();
    });
  }

  private sendSettings() {
    this._view?.webview.postMessage({
      type: MESSAGES.SEND_SETTINGS,
      syncOffsetMs: getSyncOffset()
    });
  }

  private startPolling() {
    if (this._polling || !this._view?.visible) {
      return;
    }
    this._polling = true;
    this.poll();
  }

  private stopPolling() {
    this._polling = false;
    if (this._pollTimer) {
      clearTimeout(this._pollTimer);
      this._pollTimer = undefined;
    }
  }

  private schedulePoll(delayMs: number) {
    if (!this._polling) {
      return;
    }
    if (this._pollTimer) {
      clearTimeout(this._pollTimer);
    }
    this._pollTimer = setTimeout(() => this.poll(), delayMs);
  }

  private async poll() {
    if (!this._polling || this._pollInFlight) {
      return;
    }
    this._pollInFlight = true;
    let nextDelay: number = SYNC.POLL_INTERVAL_MS;

    try {
      if (!(await this._authService.isAuthenticated())) {
        this.stopPolling();
        await this.sendAuthStatus();
        return;
      }

      const sample = await this._spotifyService.getPlaybackSample();

      if (!sample) {
        this.postTrack(null);
        return;
      }

      const lyrics = await this._lyricsService.getLyricsForTrack(sample);

      // Spotify reports the position at (roughly) the middle of the request,
      // so add half the round trip. Then add the time we spent since the
      // response arrived (e.g. fetching lyrics for a new track) so the
      // position is correct for the instant the webview receives it.
      const progressMs = sample.isPlaying
        ? Math.min(
            sample.durationMs,
            sample.progressMs +
              sample.rttMs / 2 +
              (Date.now() - sample.receivedAt)
          )
        : sample.progressMs;

      this.postTrack({
        trackId: sample.trackId,
        trackName: sample.trackName,
        artistName: sample.artistName,
        albumName: sample.albumName,
        durationMs: sample.durationMs,
        lyrics,
        progressMs,
        isPlaying: sample.isPlaying,
        rttMs: sample.rttMs
      });

      // poll right after the song should end to pick up the next track fast
      if (sample.isPlaying) {
        const remaining = sample.durationMs - progressMs;
        nextDelay = Math.max(500, Math.min(nextDelay, remaining + 300));
      }
    } catch (error) {
      // transient network/API errors: back off a little and retry
      nextDelay = SYNC.POLL_INTERVAL_MS * 2;
      console.warn('[spotify-lyrics] poll failed', error);
    } finally {
      this._pollInFlight = false;
      this.schedulePoll(nextDelay);
    }
  }

  private postTrack(track: Track | null) {
    this._view?.webview.postMessage({
      type: MESSAGES.SEND_TRACK,
      track
    });
  }

  private async checkAuthentication() {
    const isAuthenticated = await this._authService.isAuthenticated();

    if (!isAuthenticated) {
      const action = showWarningMessage(
        'You are not authenticated. Please log in to Spotify to view lyrics.',
        BUTTONS.LOG_IN
      );

      action.then((selection) => {
        if (selection === BUTTONS.LOG_IN) {
          vscode.commands.executeCommand(COMMANDS.LOGIN);
        }
      });

      return;
    }
  }

  // send auth state to webview
  public async sendAuthStatus() {
    if (!this._view) {
      return;
    }

    const isAuthenticated = await this._authService.isAuthenticated();

    this._view.webview.postMessage({
      type: MESSAGES.SEND_AUTH_STATUS,
      isAuthenticated
    });
  }

  private _getHtmlForWebview(webview: vscode.Webview): string {
    const nonce = getNonce();

    const extUri = this._context.extensionUri;
    const resetStyleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(extUri, 'media', 'styles/reset.css')
    );
    const vsCodeStyleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(extUri, 'media', 'styles/vscode.css')
    );
    const globalsStyleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(extUri, 'media', 'styles/globals.css')
    );
    const appStyleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(extUri, 'out', 'compiled/bundle.css')
    );
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(extUri, 'out', 'compiled/bundle.js')
    );

    return /*html*/ `<!DOCTYPE html>
			<html lang="en">
			<head>
        <title>Spotify Lyrics</title>
				<meta charset="UTF-8">

				<!--
					Use a content security policy to only allow loading styles from our extension directory,
					and only allow scripts that have a specific nonce.
				-->

				<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">

				<meta name="viewport" content="width=device-width, initial-scale=1.0">

        <link href="${resetStyleUri}" rel="stylesheet">
				<link href="${vsCodeStyleUri}" rel="stylesheet">
				<link href="${globalsStyleUri}" rel="stylesheet">
				<link href="${appStyleUri}" rel="stylesheet">
        <script defer nonce="${nonce}" src="${scriptUri}"></script>
				
			</head>
			<body id="app">
			</body>
			</html>`;
  }
}
