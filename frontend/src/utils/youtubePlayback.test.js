import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyYouTubePlaybackState,
  getYouTubePlaybackIntent,
  reconcileYouTubePlayback,
} from './youtubePlayback.js';

test('reads playback intent from YouTube playing and buffering states', () => {
  const playerStates = {
    UNSTARTED: -1,
    ENDED: 0,
    PLAYING: 1,
    PAUSED: 2,
    BUFFERING: 3,
    CUED: 5,
  };
  const player = { getPlayerState: () => playerStates.BUFFERING };

  assert.equal(getYouTubePlaybackIntent(player, playerStates, false), true);
  assert.equal(
    getYouTubePlaybackIntent(
      { getPlayerState: () => playerStates.PAUSED },
      playerStates,
      true,
    ),
    false,
  );
  assert.equal(getYouTubePlaybackIntent({}, playerStates, true), true);
});

test('retries playback when the player disagrees with room state', () => {
  const calls = [];
  const playerStates = {
    UNSTARTED: -1,
    ENDED: 0,
    PLAYING: 1,
    PAUSED: 2,
    BUFFERING: 3,
    CUED: 5,
  };
  const player = {
    getPlayerState: () => playerStates.PAUSED,
    pauseVideo: () => calls.push('pause'),
  };
  const applyState = (state, action) => calls.push([action, state.isPlaying]);

  assert.equal(
    reconcileYouTubePlayback(
      player,
      { videoId: 'dQw4w9WgXcQ', isPlaying: true },
      playerStates,
      applyState,
    ),
    'play',
  );
  assert.deepEqual(calls, [['resync', true]]);

  assert.equal(
    reconcileYouTubePlayback(
      { ...player, getPlayerState: () => playerStates.PLAYING },
      { videoId: 'dQw4w9WgXcQ', isPlaying: false },
      playerStates,
      applyState,
    ),
    'pause',
  );
  assert.deepEqual(calls, [['resync', true], 'pause']);
});

test('loads a selected video when the UI has changed but the player has not', () => {
  const calls = [];
  const player = {
    cueVideoById: (options) => calls.push(['cue', options]),
    getCurrentTime: () => 0,
    pauseVideo: () => calls.push(['pause']),
  };
  const currentVideoIdRef = { current: '' };

  applyYouTubePlaybackState(
    player,
    { videoId: 'dQw4w9WgXcQ', isPlaying: false },
    currentVideoIdRef,
    0,
    'select',
    true,
  );

  assert.deepEqual(calls, [
    ['cue', { videoId: 'dQw4w9WgXcQ', startSeconds: 0 }],
  ]);
  assert.equal(currentVideoIdRef.current, 'dQw4w9WgXcQ');
});

test('keeps already-loaded videos on the seek and play/pause path', () => {
  const calls = [];
  const player = {
    getCurrentTime: () => 2,
    seekTo: (...args) => calls.push(['seek', ...args]),
    playVideo: () => calls.push(['play']),
    pauseVideo: () => calls.push(['pause']),
  };

  applyYouTubePlaybackState(
    player,
    { videoId: 'dQw4w9WgXcQ', isPlaying: true },
    { current: 'dQw4w9WgXcQ' },
    5,
    'resync',
  );

  assert.deepEqual(calls, [['seek', 5, true], ['play']]);
});

test('applies synchronized play and pause commands to the loaded video', () => {
  const calls = [];
  const player = {
    getCurrentTime: () => 10,
    playVideo: () => calls.push('play'),
    pauseVideo: () => calls.push('pause'),
  };
  const currentVideoIdRef = { current: 'dQw4w9WgXcQ' };

  applyYouTubePlaybackState(
    player,
    { videoId: 'dQw4w9WgXcQ', isPlaying: true },
    currentVideoIdRef,
    10,
    'play',
  );
  applyYouTubePlaybackState(
    player,
    { videoId: 'dQw4w9WgXcQ', isPlaying: false },
    currentVideoIdRef,
    10,
    'pause',
  );

  assert.deepEqual(calls, ['play', 'pause']);
});

test('loads a newly selected video in its authoritative playing state', () => {
  const calls = [];
  const player = {
    loadVideoById: (options) => calls.push(['load', options]),
  };
  const currentVideoIdRef = { current: 'oldVideoId01' };

  applyYouTubePlaybackState(
    player,
    { videoId: 'dQw4w9WgXcQ', isPlaying: true },
    currentVideoIdRef,
    3,
    'select',
  );

  assert.deepEqual(calls, [
    ['load', { videoId: 'dQw4w9WgXcQ', startSeconds: 3 }],
  ]);
  assert.equal(currentVideoIdRef.current, 'dQw4w9WgXcQ');
});
