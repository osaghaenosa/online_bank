const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/chatController');
const { protect, adminOnly } = require('../middleware/auth');
const { handleChatUpload }   = require('../middleware/chatUpload');

// Authenticated via Bearer header or ?token= so <img>, <video>, <iframe>, and downloads work cleanly
router.get('/attachments/:id/file', ctrl.serveAttachmentFile);

router.use(protect);

// User + Admin shared routes
router.get('/history',          ctrl.getUserHistory);
router.post('/upload',          handleChatUpload, ctrl.uploadChatAttachment);
router.get('/attachments/:id',  ctrl.getAttachmentDetail);

// Admin routes
router.get('/admin/rooms',                     adminOnly, ctrl.getAdminRooms);
router.get('/admin/room/:userId',              adminOnly, ctrl.getAdminRoomHistory);
router.get('/admin/uploads',                   adminOnly, ctrl.getAdminUploads);
router.patch('/admin/attachments/:id/scrutiny',adminOnly, ctrl.reviewAttachment);
router.delete('/admin/attachments/:id',        adminOnly, ctrl.deleteAttachment);
router.patch('/admin/message/:id',             adminOnly, ctrl.editMessage);
router.delete('/admin/message/:id',            adminOnly, ctrl.deleteMessage);

module.exports = router;
