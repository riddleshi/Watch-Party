// Backward-compatible export facade imported by routes/roomRouter.js and existing tests.
// Controller implementations live in room/ so each endpoint group stays focused.
const helpers = require('./room/helpers');
const accessController = require('./room/accessController');
const lobbyController = require('./room/lobbyController');
const lifecycleController = require('./room/lifecycleController');
const memoryController = require('./room/memoryController');

module.exports = {
  ...helpers,
  ...accessController,
  ...lobbyController,
  ...lifecycleController,
  ...memoryController,
};
