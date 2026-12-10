export function getYouTubePlaybackIntent(player, playerStates, fallback) {
  const playerState = player?.getPlayerState?.();
  if (!playerStates || !Number.isInteger(playerState)) return fallback;

  const knownStates = [
    playerStates.UNSTARTED,
    playerStates.ENDED,
    playerStates.PLAYING,
    playerStates.PAUSED,
    playerStates.BUFFERING,
    playerStates.CUED,
  ];
  if (!knownStates.includes(playerState)) return fallback;

  return playerState === playerStates.PLAYING ||
    playerState === playerStates.BUFFERING;
}

export function reconcileYouTubePlayback(player, state, playerStates, applyState) {
  if (!player || !state?.videoId) return null;

  const currentlyPlaying = getYouTubePlaybackIntent(player, playerStates, false);
  if (currentlyPlaying === Boolean(state.isPlaying)) return null;

  if (state.isPlaying) {
    applyState(state, 'resync');
    return 'play';
  }

  player.pauseVideo();
  return 'pause';
}

export function applyYouTubePlaybackState(
  player,
  state,
  currentVideoIdRef,
  target,
  action,
  force = false,
) {
  if (state.videoId !== currentVideoIdRef.current) {
    const videoOptions = { videoId: state.videoId, startSeconds: target };
    if (state.isPlaying) player.loadVideoById(videoOptions);
    else player.cueVideoById(videoOptions);
    currentVideoIdRef.current = state.videoId;
    return;
  }

  const actual = player.getCurrentTime?.() ?? 0;
  if (
    force ||
    action === 'seek' ||
    action === 'resync' ||
    Math.abs(target - actual) > 1.5
  ) {
    player.seekTo(target, true);
  }
  if (state.isPlaying) player.playVideo();
  else player.pauseVideo();
}
