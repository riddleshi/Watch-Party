//this function checks the current state of the YouTube player and determines 
// if it is playing or buffering. it is done by checking the player state against
// known states and returning a boolean value.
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

//the following function applies the playback state to the YouTube player,
// including loading or cueing the video, seeking to the target time, 
// and playing or pausing the video.
// this relates to the backend through the state object, which is 
// typically derived from the server's playback state.
//player is the YouTube player instance, defined in the frontend, 
// and is used to control playback.
// currentVideoIdRef is a ref to the current video ID,
// and what is state? it is the playback state object that contains information about the current video ID,
// whether the video is playing, and the target time to seek to.
// target is the time to seek to in seconds, and action is the action that triggered the state change (e.g., 'seek', 'play', 'pause').
// force is a boolean that indicates whether to force the state change even if the current state matches the desired state.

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
