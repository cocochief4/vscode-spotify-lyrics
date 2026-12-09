import * as vscode from 'vscode';
import axios, { type AxiosInstance } from 'axios';
import { getStore } from '../../store/store';
import type { PlaybackSample, SpotifyTrack } from './spotify.types';

// TODO: add support for basic playback controls (play, pause, next, previous)

export class SpotifyService {
  private static instance: SpotifyService;
  private _context: vscode.ExtensionContext;
  private _httpClient: AxiosInstance;

  private constructor(context: vscode.ExtensionContext) {
    this._context = context;
    this._httpClient = axios.create({
      baseURL: 'https://api.spotify.com/v1'
    });
  }

  public static getInstance(context: vscode.ExtensionContext): SpotifyService {
    if (!SpotifyService.instance) {
      SpotifyService.instance = new SpotifyService(context);
    }
    return SpotifyService.instance;
  }

  private async getAccessToken(): Promise<string | null> {
    const accessToken = await getStore(this._context).getSecret('ACCESS_TOKEN');
    if (!accessToken) {
      throw new Error('User is not authenticated. Please log in to Spotify.');
    }
    return accessToken;
  }

  private async makeAuthenticatedRequest<T>(
    endpoint: string,
    options?: any
  ): Promise<T> {
    return (async () => {
      const accessToken = await this.getAccessToken();

      const res = await this._httpClient.get<T>(endpoint, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        ...options
      });
      return res.data;
    })().catch((error) => {
      throw new Error(`Request to Spotify API failed: ${error.message}`);
    });
  }

  // read the current playback state, measuring the request round-trip so
  // callers can compensate for network latency.
  // returns null when nothing (or a non-track item, e.g. an ad) is playing
  public async getPlaybackSample(): Promise<PlaybackSample | null> {
    const sentAt = Date.now();
    const data = await this.makeAuthenticatedRequest<SpotifyTrack | ''>(
      '/me/player/currently-playing'
    );
    const receivedAt = Date.now();

    // 204 No Content -> empty body
    if (!data || !data.item || data.currently_playing_type !== 'track') {
      return null;
    }

    return {
      trackId: data.item.id ?? data.item.uri ?? data.item.name,
      trackName: data.item.name,
      artistName: data.item.artists[0]?.name ?? '',
      albumName: data.item.album?.name ?? '',
      durationMs: data.item.duration_ms,
      progressMs: data.progress_ms ?? 0,
      isPlaying: data.is_playing,
      rttMs: receivedAt - sentAt,
      receivedAt
    };
  }
}
