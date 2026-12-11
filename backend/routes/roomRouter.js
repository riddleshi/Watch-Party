const express = require('express');
const roomController = require('../controllers/roomController');

const router = express.Router();

router.post('/createRoom', roomController.createRoom);
router.get('/room/:roomCode/preview', roomController.getRoomPreview);
router.get('/room/:roomCode/lobby', roomController.getRoomLobby);
router.patch('/room/:roomCode/admission-lock', roomController.setAdmissionLock);
router.get('/room/:roomCode', roomController.getRoom);
router.post('/room/:roomCode/join', roomController.joinRoom);

module.exports = router;
