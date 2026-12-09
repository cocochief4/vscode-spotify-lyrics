import type { AxiosInstance } from 'axios';
import axios from 'axios';
import * as vscode from 'vscode';
import type {
  GetLyricsParams,
  LrcLibTrack,
  SyncedLyrics
} from './lyrics.types';
import type { TrackInfo } from './spotify.types';

export class LyricsService {
  private static instance: LyricsService;
  private _context: vscode.ExtensionContext;
  private _httpClient: AxiosInstance;

  private constructor(context: vscode.ExtensionContext) {
    this._context = context;
    this._httpClient = axios.create({
      baseURL: 'https://lrclib.net/api'
    });
  }

  public static getInstance(context: vscode.ExtensionContext): LyricsService {
    if (!LyricsService.instance) {
      LyricsService.instance = new LyricsService(context);
    }
    return LyricsService.instance;
  }

  // lyrics keyed by Spotify track id, so polling never refetches
  private _cache = new Map<string, SyncedLyrics[]>();

  // a lyric file timed for a different edit of the song (radio edit, remaster,
  // live version...) is offset from the audio, so only accept close durations
  private static readonly MAX_DURATION_DIFF_S = 3;

  public async getLyricsForTrack(track: TrackInfo): Promise<SyncedLyrics[]> {
    const cached = this._cache.get(track.trackId);
    if (cached) {
      return cached;
    }
    let lyrics: SyncedLyrics[] = [];
    try {
      lyrics = await this.fetchSyncedLyrics(track);
    } catch {
      lyrics = [];
    }
    // keep the cache small
    if (this._cache.size > 50) {
      this._cache.clear();
    }
    this._cache.set(track.trackId, lyrics);
    return lyrics;
  }

  public async fetchSyncedLyrics(
    track: Omit<TrackInfo, 'trackId'>
  ): Promise<SyncedLyrics[]> {
    try {
      const durationS = track.durationMs / 1000;

      // 1. exact match by signature (lrclib matches duration within ~2s)
      const exact = await this.getExactLyrics({
        track_name: track.trackName,
        artist_name: track.artistName,
        album_name: track.albumName,
        duration: Math.round(durationS)
      });
      if (exact?.syncedLyrics?.trim()) {
        return this.parseSyncedLyrics(exact.syncedLyrics);
      }

      // 2. progressively looser searches
      const queries = [
        {
          track_name: track.trackName,
          artist_name: track.artistName,
          album_name: track.albumName
        },
        { track_name: track.trackName, artist_name: track.artistName },
        { q: `${track.trackName} ${track.artistName}` }
      ];

      const candidates: LrcLibTrack[] = [];
      for (const query of queries) {
        const results = (await this.searchLyrics(query)).filter(
          (r) => r.syncedLyrics && r.syncedLyrics.trim() !== ''
        );
        candidates.push(...results);
        if (
          results.some(
            (r) =>
              Math.abs(r.duration - durationS) <=
              LyricsService.MAX_DURATION_DIFF_S
          )
        ) {
          break;
        }
      }

      if (candidates.length === 0) {
        throw new Error('No synced lyrics found for the specified track.');
      }

      // prefer the candidate whose duration is closest to Spotify's
      const best = candidates.reduce((a, b) =>
        Math.abs(b.duration - durationS) < Math.abs(a.duration - durationS)
          ? b
          : a
      );

      return this.parseSyncedLyrics(best.syncedLyrics);
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      throw new Error(`Failed to fetch lyrics: ${errorMessage}`);
    }
  }

  private async getExactLyrics(
    params: GetLyricsParams
  ): Promise<LrcLibTrack | null> {
    try {
      const res = await this._httpClient.get<LrcLibTrack>('/get', { params });
      return res.data ?? null;
    } catch {
      // 404 when there is no match
      return null;
    }
  }

  private async searchLyrics(params: {
    q?: string;
    track_name?: string;
    artist_name?: string;
    album_name?: string;
  }): Promise<LrcLibTrack[]> {
    try {
      const res = await this._httpClient.get<LrcLibTrack[]>('/search', {
        params
      });
      return res.data || [];
    } catch (error) {
      return [];
    }
  }

  private parseSyncedLyrics(syncedLyricsString: string): SyncedLyrics[] {
    if (!syncedLyricsString || syncedLyricsString.trim() === '') {
      return [];
    }

    const lines = syncedLyricsString
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '');

    // LRC [offset:+/-ms] tag: positive values make lyrics appear sooner
    let offsetMs = 0;
    const offsetLine = lines.find((l) => /^\[offset:\s*[+-]?\d+\s*\]/i.test(l));
    if (offsetLine) {
      offsetMs = parseInt(offsetLine.replace(/[^\d+-]/g, ''), 10) || 0;
    }

    const parsedLyrics: SyncedLyrics[] = [];
    for (const line of lines) {
      parsedLyrics.push(...this.parseLyricLine(line, offsetMs));
    }

    return parsedLyrics.sort((a, b) => a.time - b.time);
  }

  // a line may carry several timestamps: [00:12.00][01:30.50] chorus
  private parseLyricLine(line: string, offsetMs: number): SyncedLyrics[] {
    const tagRegex = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    const times: number[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = tagRegex.exec(line)) && match.index === lastIndex) {
      const [, minutes, seconds, fraction = '0'] = match;
      const ms = parseInt(fraction.padEnd(3, '0').substring(0, 3), 10);
      times.push(
        parseInt(minutes, 10) * 60 * 1000 + parseInt(seconds, 10) * 1000 + ms
      );
      lastIndex = tagRegex.lastIndex;
    }

    if (times.length === 0) {
      // metadata tags like [ar:...] or malformed lines
      return [];
    }

    const lyric = line.slice(lastIndex).trim();
    return times.map((time) => ({
      time: Math.max(0, time - offsetMs),
      lyric
    }));
  }
}
