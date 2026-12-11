const multer = require('multer');

const MAX_CHAT_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB ceiling (category limits enforced by scrutiny)

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_CHAT_UPLOAD_BYTES,
    files: 1,
  },
});

const singleUpload = upload.single('file');

function handleChatUpload(req, res, next) {
  singleUpload(req, res, (err) => {
    if (!err) return next();

    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          error: 'File exceeds the 50 MB maximum upload limit.',
        });
      }
      return res.status(400).json({
        error: err.message || 'Invalid file upload request.',
      });
    }

    return res.status(400).json({
      error: err.message || 'Unable to process uploaded file.',
    });
  });
}

module.exports = { handleChatUpload, MAX_CHAT_UPLOAD_BYTES };
