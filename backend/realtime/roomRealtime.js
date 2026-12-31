const db = require('../db/queries');
const { parseYouTubeVideoId } = require('../utils/youtube');
const { createRoomAuthorization } = require('./room/authorization');
const { handleRoomConnection } = require('./room/connection');
const { initialPlaybackState } = require('./room/playbackState');

// Uses test overrides when supplied and otherwise binds every operation to the shared query layer.
function createRoomRealtimeDependencies(overrides) {
  return {
    getRoomByCode: overrides.getRoomByCode ?? db.getRoomByCode,
    getRoomParticipantById: overrides.getRoomParticipantById ?? db.getRoomParticipantById,
    getRoomHostParticipantId: overrides.getRoomHostParticipantId ?? db.getRoomHostParticipantId,
    activateRoomParticipant: overrides.activateRoomParticipant ?? db.activateRoomParticipant,
    setRoomParticipantActive: overrides.setRoomParticipantActive ?? db.setRoomParticipantActive,
    updateRoomPlaybackState: overrides.updateRoomPlaybackState ?? db.updateRoomPlaybackState,
    updateRoomControls: overrides.updateRoomControls ?? db.updateRoomControls,
  };
}

// Installs the auth middleware first so connection handlers receive only authorized socket identities.
function installRoomRealtime(io, overrides = {}) {
  const dependencies = createRoomRealtimeDependencies(overrides);
  io.use(createRoomAuthorization(dependencies));
  io.on('connection', (socket) => handleRoomConnection(io, socket, dependencies));
}

module.exports = {
  initialPlaybackState,
  installRoomRealtime,
  parseYouTubeVideoId,
};
