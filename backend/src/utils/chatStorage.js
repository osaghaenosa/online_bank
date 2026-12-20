const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { uploadToImageKit, deleteFromImageKit } = require('./imagekit');

// Private local storage outside `backend/uploads/` so files are never exposed via unauthenticated static serving
const PRIVATE_CHAT_DIR = path.join(__dirname, '..', '..', 'storage', 'chat_uploads');
const IMAGEKIT_MAX_BYTES = 24 * 1024 * 1024; // 24 MB safe threshold for ImageKit upload

function ensurePrivateDir() {
  if (!fs.existsSync(PRIVATE_CHAT_DIR)) {
    fs.mkdirSync(PRIVATE_CHAT_DIR, { recursive: true });
  }
}

function isImageKitConfigured() {
  return Boolean(
    process.env.IMAGEKIT_PUBLIC_KEY &&
    process.env.IMAGEKIT_PRIVATE_KEY &&
    process.env.IMAGEKIT_URL_ENDPOINT
  );
}

function getLocalFilePath(localFileName) {
  if (!localFileName) return null;
  const safeName = path.basename(String(localFileName));
  return path.join(PRIVATE_CHAT_DIR, safeName);
}

/**
 * Persist an uploaded chat file to ImageKit (when configured & within threshold)
 * or fall back to private local disk storage.
 */
async function saveChatFile(buffer, { extension, category, renamedName }) {
  const safeExt = String(extension || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
  const storageName = renamedName
    ? path.basename(String(renamedName)).replace(/[^a-zA-Z0-9._-]/g, '_')
    : `BlueRidge_Attachment_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${safeExt}`;

  if (isImageKitConfigured() && buffer.length <= IMAGEKIT_MAX_BYTES) {
    try {
      const result = await uploadToImageKit(buffer, storageName, '/nexabank/chat');
      return {
        storageProvider: 'imagekit',
        storageUrl: result.url,
        storageFileId: result.fileId,
        localFileName: '',
      };
    } catch (err) {
      console.warn(`ImageKit chat upload fallback (${category}):`, err.message);
    }
  }

  ensurePrivateDir();
  const targetPath = path.join(PRIVATE_CHAT_DIR, storageName);
  await fs.promises.writeFile(targetPath, buffer);

  return {
    storageProvider: 'local',
    storageUrl: '',
    storageFileId: '',
    localFileName: storageName,
  };
}

/**
 * Remove a stored chat attachment from ImageKit or local private storage.
 */
async function deleteChatFile(attachment) {
  if (!attachment) return;

  if (attachment.storageProvider === 'imagekit' && attachment.storageFileId) {
    await deleteFromImageKit(attachment.storageFileId);
    return;
  }

  if (attachment.storageProvider === 'local' && attachment.localFileName) {
    const filePath = getLocalFilePath(attachment.localFileName);
    if (filePath) {
      try {
        await fs.promises.unlink(filePath);
      } catch (err) {
        if (err.code !== 'ENOENT') {
          console.warn('Local chat file delete warning:', err.message);
        }
      }
    }
  }
}

module.exports = {
  PRIVATE_CHAT_DIR,
  getLocalFilePath,
  saveChatFile,
  deleteChatFile,
};
