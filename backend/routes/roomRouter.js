const express = require('express');
const roomController = require('../controllers/roomController');

const router = express.Router();

// The facade preserves these route imports while delegating each endpoint to room/ domain modules.
router.post('/createRoom', roomController.createRoom);
router.post('/room/:roomCode/terminate', roomController.terminateRoom);
router.get('/movieSearch', roomController.movieSearch);
router.get('/memories', roomController.getMemories);
router.get('/room/:roomCode/preview', roomController.getRoomPreview);
router.get('/room/:roomCode/comments', roomController.getRoomMemoryComments);
router.post('/room/:roomCode/comments', roomController.addRoomMemoryComment);
router.get('/room/:roomCode/memory', roomController.getRoomMemory);
router.patch('/room/:roomCode/memory/media', roomController.setRoomMemoryMediaType);
router.patch('/room/:roomCode/memory/movie', roomController.setRoomMemoryMovie);
router.get('/room/:roomCode/lobby', roomController.getRoomLobby);
router.patch('/room/:roomCode/admission-lock', roomController.setAdmissionLock);
router.get('/room/:roomCode', roomController.getRoom);
router.post('/room/:roomCode/join', roomController.joinRoom);

module.exports = router;
