<script lang="ts">
  import { get } from 'svelte/store';
  import { vsCodeApi } from './api';
  import { MESSAGES } from '../constants';
  import { onMount, onDestroy, tick } from 'svelte';
  import type { Track } from '../domains/spotify/spotify.types';
  import type { SyncedLyrics } from '../domains/spotify/lyrics.types';
  import { PlaybackClock, findLyricIndex } from './playback-clock';

  let currentTrack: Track | null = null;
  let lyrics: SyncedLyrics[] = [];
  let lyricTimes: number[] = [];
  let currentLyricIndex: number = -1;
  let syncOffsetMs = 0;
  let hasReceivedTrack = false;

  let animationFrameId: number | null = null;
  let lyricsContainer: HTMLDivElement;

  const clock = new PlaybackClock();
  const api = get(vsCodeApi);

  function handleTrack(track: Track | null) {
    hasReceivedTrack = true;

    if (!track) {
      currentTrack = null;
      lyrics = [];
      lyricTimes = [];
      currentLyricIndex = -1;
      clock.reset();
      stopLoop();
      return;
    }

    const isNewTrack = !currentTrack || currentTrack.trackId !== track.trackId;
    currentTrack = track;

    if (isNewTrack) {
      // skipped / new song: swap lyrics and restart the clock from scratch
      lyrics = track.lyrics ?? [];
      lyricTimes = lyrics.map((l) => l.time);
      currentLyricIndex = -1;
      clock.reset();
      tick().then(() => lyricsContainer?.scrollTo({ top: 0 }));
    }

    clock.update({
      progressMs: track.progressMs,
      isPlaying: track.isPlaying,
      rttMs: track.rttMs
    });

    startLoop();
  }

  function startLoop() {
    if (animationFrameId === null) {
      animationFrameId = requestAnimationFrame(updateLyrics);
    }
  }

  function stopLoop() {
    if (animationFrameId !== null) {
      cancelAnimationFrame(animationFrameId);
      animationFrameId = null;
    }
  }

  function updateLyrics() {
    animationFrameId = null;
    if (!currentTrack || lyricTimes.length === 0) {
      return;
    }

    const progress = clock.position() + syncOffsetMs;
    const newIndex = findLyricIndex(lyricTimes, progress);

    if (newIndex !== currentLyricIndex) {
      currentLyricIndex = newIndex;
      scrollToCurrentLyric();
    }

    animationFrameId = requestAnimationFrame(updateLyrics);
  }

  function scrollToCurrentLyric() {
    if (currentLyricIndex < 0 || !lyricsContainer) return;

    const currentElement = lyricsContainer.querySelector(
      `[data-index="${currentLyricIndex}"]`
    ) as HTMLElement | null;

    if (currentElement) {
      // center the current lyric
      const containerHeight = lyricsContainer.clientHeight;
      const scrollPosition =
        currentElement.offsetTop -
        containerHeight / 2 +
        currentElement.offsetHeight / 2;

      lyricsContainer.scrollTo({ top: scrollPosition, behavior: 'smooth' });
    }
  }

  function getLyricClass(index: number, current: number): string {
    if (index === current) return 'lyric-line current';
    if (index > current) return 'lyric-line upcoming';
    return 'lyric-line past';
  }

  function onMessage(event: MessageEvent) {
    const message = event.data;
    switch (message.type) {
      case MESSAGES.SEND_TRACK:
        handleTrack(message.track as Track | null);
        break;
      case MESSAGES.SEND_SETTINGS:
        syncOffsetMs = Number(message.syncOffsetMs) || 0;
        break;
    }
  }

  onMount(() => {
    window.addEventListener('message', onMessage);
    api.postMessage({ type: MESSAGES.REQ_TRACK });
  });

  onDestroy(() => {
    window.removeEventListener('message', onMessage);
    stopLoop();
  });
</script>

<div class="lyrics-display">
  {#if currentTrack}
    <div class="track-header">
      <h1 class="track-title">{currentTrack.trackName}</h1>
      <h2 class="track-artist">by {currentTrack.artistName}</h2>
    </div>

    {#if lyrics.length > 0}
      <div class="lyrics-container" bind:this={lyricsContainer}>
        <div class="lyrics-content">
          {#each lyrics as line, index}
            <div
              class={getLyricClass(index, currentLyricIndex)}
              data-index={index}
            >
              {line.lyric || '♪'}
            </div>
          {/each}
        </div>
      </div>
    {:else}
      <div class="no-track">
        <p>No synced lyrics found</p>
        <p class="subtitle">Couldn't find time-synced lyrics for this song</p>
      </div>
    {/if}
  {:else}
    <div class="no-track">
      <p>{hasReceivedTrack ? 'No track currently playing' : 'Loading…'}</p>
      {#if hasReceivedTrack}
        <p class="subtitle">
          Start playing a song on Spotify to see lyrics here
        </p>
      {/if}
    </div>
  {/if}
</div>

<style>
  /* All colors come from the active VS Code theme (--vscode-* variables are
     injected into the webview and update live when the theme changes). */
  .lyrics-display {
    width: 100%;
    height: 100vh;
    background: transparent;
    color: var(--vscode-sideBar-foreground, var(--vscode-foreground));
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .track-header {
    padding: var(--spacing-xl) var(--spacing-lg) var(--spacing-lg);
    text-align: center;
    border-bottom: 1px solid
      var(
        --vscode-sideBarSectionHeader-border,
        var(--vscode-panel-border, transparent)
      );
    flex-shrink: 0;
  }

  .track-title {
    font-size: 2rem;
    font-weight: 700;
    margin: 0 0 var(--spacing-sm) 0;
    color: var(--vscode-sideBarTitle-foreground, var(--vscode-foreground));
    line-height: 1.2;
  }

  .track-artist {
    font-size: 1.2rem;
    font-weight: 400;
    margin: 0;
    color: var(--vscode-descriptionForeground);
  }

  .lyrics-container {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    position: relative;
  }

  .lyrics-content {
    padding: var(--spacing-xl) var(--spacing-lg);
    max-width: 800px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--spacing-lg);
  }

  .lyric-line {
    font-size: 2rem;
    line-height: 1.5;
    font-weight: 700;
    color: var(--vscode-sideBar-foreground, var(--vscode-foreground));
    padding: var(--spacing-md) 0;
    text-align: left;
    word-wrap: break-word;
    transition:
      opacity var(--transition-normal),
      color var(--transition-normal);
    opacity: 0.5;
    font-family: var(--vscode-font-family);
    letter-spacing: -0.02em;
  }

  .lyric-line.current {
    color: var(--vscode-textLink-foreground, var(--vscode-foreground));
    opacity: 1;
  }

  .lyric-line.upcoming {
    opacity: 0.5;
  }

  .lyric-line.past {
    opacity: 0.25;
  }

  /* high contrast themes: rely on borders rather than faded text */
  :global(body.vscode-high-contrast) .lyric-line,
  :global(body.vscode-high-contrast-light) .lyric-line {
    opacity: 0.8;
  }

  :global(body.vscode-high-contrast) .lyric-line.current,
  :global(body.vscode-high-contrast-light) .lyric-line.current {
    opacity: 1;
    outline: 1px solid var(--vscode-contrastActiveBorder);
    outline-offset: 2px;
  }

  .lyrics-container::-webkit-scrollbar {
    width: 10px;
  }

  .lyrics-container::-webkit-scrollbar-track {
    background: transparent;
  }

  .lyrics-container::-webkit-scrollbar-thumb {
    background: var(--vscode-scrollbarSlider-background);
  }

  .lyrics-container::-webkit-scrollbar-thumb:hover {
    background: var(--vscode-scrollbarSlider-hoverBackground);
  }

  .lyrics-container::-webkit-scrollbar-thumb:active {
    background: var(--vscode-scrollbarSlider-activeBackground);
  }

  .no-track {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    text-align: center;
    padding: var(--spacing-xl);
  }

  .no-track p {
    font-size: 1.5rem;
    margin: 0 0 var(--spacing-sm) 0;
    color: var(--vscode-foreground);
    font-weight: 500;
  }

  .no-track .subtitle {
    font-size: 1rem;
    color: var(--vscode-descriptionForeground);
    font-weight: 400;
  }

  @media (max-width: 300px) {
    .track-title {
      font-size: 1.5rem;
    }

    .track-artist {
      font-size: 1rem;
    }

    .lyric-line {
      font-size: 1.2rem;
    }

    .lyrics-content {
      padding: var(--spacing-lg) var(--spacing-md);
    }
  }
</style>
