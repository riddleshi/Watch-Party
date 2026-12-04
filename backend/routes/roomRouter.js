const express = require('express');
const roomController = require('../controllers/roomController');

const router = express.Router();

router.post('/createRoom', roomController.createRoom);

module.exports = router;
