// Compatibility facade: existing controllers, server startup, realtime code, and tests keep importing this module.
// Each domain module uses the same pool.js connection pool and exports its helpers through this shared object.
const playerQueries = require('./playerQueries');
const roomLifecycleQueries = require('./roomLifecycleQueries');
const roomParticipantQueries = require('./roomParticipantQueries');
const memoryQueries = require('./memoryQueries');
const socialQueries = require('./socialQueries');

module.exports = {
  ...playerQueries,
  ...roomLifecycleQueries,
  ...roomParticipantQueries,
  ...memoryQueries,
  ...socialQueries,
};
