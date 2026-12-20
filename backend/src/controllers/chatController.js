const fs = require('fs');
const { Readable } = require('stream');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const ChatMessage = require('../models/ChatMessage');
const ChatAttachment = require('../models/ChatAttachment');
const User = require('../models/User');
const { scrutinizeUpload } = require('../utils/fileScrutiny');
const { saveChatFile, deleteChatFile, getLocalFilePath } = require('../utils/chatStorage');

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function serializeAttachment(attDoc, { isAdmin = false, roomUser = null } = {}) {
  if (!attDoc) return null;
  const att = attDoc.toObject ? attDoc.toObject() : attDoc;

  const accessible =
    !att.deleted &&
    att.storageProvider !== 'none' &&
    (isAdmin || (!att.quarantined && att.reviewStatus !== 'rejected' && att.reviewStatus !== 'blocked'));

  const id = String(att._id);
  return {
    _id: id,
    roomId: att.roomId,
    messageId: att.messageId ? String(att.messageId) : null,
    uploaderId: att.uploaderId ? String(att.uploaderId) : null,
    uploaderRole: att.uploaderRole,
    uploaderName: att.uploaderName,
    originalName: att.sanitizedName,
    sanitizedName: att.sanitizedName,
    extension: att.extension,
    claimedMime: att.claimedMime,
    verifiedMime: att.verifiedMime,
    category: att.category,
    sizeBytes: att.sizeBytes,
    sha256: att.sha256,
    storageProvider: isAdmin ? att.storageProvider : (accessible ? 'protected' : 'none'),
    metadata: att.metadata || {},
    previewText: accessible ? (att.previewText || '') : '',
    scrutiny: att.scrutiny,
    reviewStatus: att.reviewStatus,
    reviewedByName: att.reviewedByName || '',
    reviewedAt: att.reviewedAt || null,
    reviewNotes: att.reviewNotes || '',
    quarantined: Boolean(att.quarantined),
    deleted: Boolean(att.deleted),
    accessible,
    fileUrl: accessible ? `/api/chat/attachments/${id}/file` : '',
    downloadUrl: accessible ? `/api/chat/attachments/${id}/file?download=1` : '',
    createdAt: att.createdAt,
    updatedAt: att.updatedAt,
    ...(roomUser ? { roomUser } : {}),
  };
}

function serializeMessage(msgDoc, { isAdmin = false } = {}) {
  if (!msgDoc) return null;
  const msg = msgDoc.toObject ? msgDoc.toObject() : { ...msgDoc };
  if (msg.attachment && typeof msg.attachment === 'object' && msg.attachment._id) {
    msg.attachment = serializeAttachment(msg.attachment, { isAdmin });
  } else {
    msg.attachment = null;
  }
  return msg;
}

// GET /api/chat/history — user gets their own room history
exports.getUserHistory = async (req, res, next) => {
  try {
    const roomId = req.user._id.toString();
    const messages = await ChatMessage.find({ roomId })
      .sort({ createdAt: 1 })
      .limit(100)
      .populate('attachment');

    await ChatMessage.updateMany(
      { roomId, senderRole: 'admin', read: false },
      { $set: { read: true, readAt: new Date() } }
    );

    res.json({
      messages: messages.map(m => serializeMessage(m, { isAdmin: false })),
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/chat/admin/rooms — admin sees all rooms with last message + unread + scrutiny counts
exports.getAdminRooms = async (req, res, next) => {
  try {
    const users = await User.find({ role: 'user' }).select('firstName lastName email _id').lean();

    const rooms = await Promise.all(users.map(async (u) => {
      const roomId = u._id.toString();
      const [lastMsg, unread, pendingScrutinyCount] = await Promise.all([
        ChatMessage.findOne({ roomId }).sort({ createdAt: -1 }).populate('attachment'),
        ChatMessage.countDocuments({ roomId, senderRole: 'user', read: false }),
        ChatAttachment.countDocuments({
          roomId,
          deleted: false,
          reviewStatus: { $in: ['pending', 'flagged'] },
        }),
      ]);
      return {
        user: u,
        lastMessage: lastMsg ? serializeMessage(lastMsg, { isAdmin: true }) : null,
        unreadCount: unread,
        pendingScrutinyCount,
      };
    }));

    rooms.sort((a, b) => {
      if (!a.lastMessage && !b.lastMessage) return 0;
      if (!a.lastMessage) return 1;
      if (!b.lastMessage) return -1;
      return new Date(b.lastMessage.createdAt).getTime() - new Date(a.lastMessage.createdAt).getTime();
    });

    res.json({ rooms });
  } catch (err) {
    next(err);
  }
};

// GET /api/chat/admin/room/:userId — admin gets a specific user's chat history
exports.getAdminRoomHistory = async (req, res, next) => {
  try {
    const roomId = req.params.userId;
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      return res.status(400).json({ error: 'Invalid user ID' });
    }
    const messages = await ChatMessage.find({ roomId })
      .sort({ createdAt: 1 })
      .limit(100)
      .populate('attachment');

    await ChatMessage.updateMany(
      { roomId, senderRole: 'user', read: false },
      { $set: { read: true, readAt: new Date() } }
    );

    const user = await User.findById(roomId).select('firstName lastName email');
    res.json({
      messages: messages.map(m => serializeMessage(m, { isAdmin: true })),
      user,
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/chat/upload — scrutinize, store, and send attachment message
exports.uploadChatAttachment = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file attached. Please choose an image, video, PDF, or Word document.' });
    }

    let roomId;
    if (req.user.role === 'admin') {
      const toUserId = String(req.body?.toUserId || '').trim();
      if (!toUserId || !mongoose.Types.ObjectId.isValid(toUserId)) {
        return res.status(400).json({ error: 'Valid target client ID (toUserId) is required.' });
      }
      const targetUser = await User.findById(toUserId).select('_id firstName lastName email');
      if (!targetUser) {
        return res.status(404).json({ error: 'Target client not found.' });
      }
      roomId = targetUser._id.toString();
    } else {
      roomId = req.user._id.toString();
    }

    const senderName = `${req.user.firstName} ${req.user.lastName}`.trim();
    const result = scrutinizeUpload({
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      claimedMime: req.file.mimetype,
    });

    const io = req.app.get('io');

    // Auto-blocked by security scrutiny — do not persist binary, log audit record, alert admin room
    if (result.scrutiny.automatedStatus === 'blocked') {
      const blockedAtt = await ChatAttachment.create({
        roomId,
        messageId: null,
        uploaderId: req.user._id,
        uploaderRole: req.user.role,
        uploaderName: senderName,
        originalName: result.sanitizedName,
        sanitizedName: result.sanitizedName,
        extension: result.extension,
        claimedMime: result.claimedMime,
        verifiedMime: result.verifiedMime,
        category: result.category,
        sizeBytes: result.sizeBytes,
        sha256: result.sha256,
        storageProvider: 'none',
        metadata: result.metadata,
        previewText: '',
        scrutiny: result.scrutiny,
        reviewStatus: 'blocked',
        quarantined: true,
      });

      const roomUser = await User.findById(roomId).select('firstName lastName email').lean();
      if (io) {
        io.to('admin_room').emit(
          'attachment_blocked',
          serializeAttachment(blockedAtt, { isAdmin: true, roomUser })
        );
      }

      return res.status(422).json({
        error: result.scrutiny.summary,
        scrutiny: result.scrutiny,
        attachment: serializeAttachment(blockedAtt, { isAdmin: req.user.role === 'admin' }),
      });
    }

    // Store validated file safely (ImageKit or private local storage)
    const saved = await saveChatFile(req.file.buffer, {
      extension: result.extension,
      category: result.category,
      renamedName: result.sanitizedName,
    });

    let reviewStatus = result.scrutiny.automatedStatus === 'flagged' ? 'flagged' : 'pending';
    let reviewedBy = null;
    let reviewedByName = '';
    let reviewedAt = null;
    let reviewNotes = '';

    if (req.user.role === 'admin' && result.scrutiny.automatedStatus !== 'flagged') {
      reviewStatus = 'approved';
      reviewedBy = req.user._id;
      reviewedByName = senderName;
      reviewedAt = new Date();
      reviewNotes = 'Uploaded and auto-verified by Support Admin';
    }

    const att = await ChatAttachment.create({
      roomId,
      messageId: null,
      uploaderId: req.user._id,
      uploaderRole: req.user.role,
      uploaderName: senderName,
      originalName: result.sanitizedName,
      sanitizedName: result.sanitizedName,
      extension: result.extension,
      claimedMime: result.claimedMime,
      verifiedMime: result.verifiedMime,
      category: result.category,
      sizeBytes: result.sizeBytes,
      sha256: result.sha256,
      storageProvider: saved.storageProvider,
      storageUrl: saved.storageUrl,
      storageFileId: saved.storageFileId,
      localFileName: saved.localFileName,
      metadata: result.metadata,
      previewText: result.previewText,
      scrutiny: result.scrutiny,
      reviewStatus,
      reviewedBy,
      reviewedByName,
      reviewedAt,
      reviewNotes,
      quarantined: false,
    });

    const textMsg = String(req.body?.message || '').trim().slice(0, 2000);
    const msg = await ChatMessage.create({
      roomId,
      senderId: req.user._id,
      senderRole: req.user.role,
      senderName,
      message: textMsg,
      attachment: att._id,
    });

    att.messageId = msg._id;
    await att.save();

    const plainMsg = { ...msg.toObject(), attachment: att };
    const userPayload = serializeMessage(plainMsg, { isAdmin: false });
    const adminPayload = serializeMessage(plainMsg, { isAdmin: true });

    if (io) {
      io.to(roomId).emit('new_message', userPayload);
      io.to('admin_room').emit('new_message', adminPayload);
    }

    const isAdminReq = req.user.role === 'admin';
    res.status(201).json({
      message: isAdminReq ? adminPayload : userPayload,
      attachment: (isAdminReq ? adminPayload : userPayload).attachment,
      scrutiny: result.scrutiny,
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/chat/attachments/:id/file — authenticated file streaming with Range support
exports.serveAttachmentFile = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ')
      ? authHeader.split(' ')[1]
      : String(req.query.token || '').trim();

    if (!token) {
      return res.status(401).json({ error: 'Authentication token required' });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch (err) {
      return res.status(401).json({ error: err.name === 'TokenExpiredError' ? 'Token expired' : 'Invalid token' });
    }

    const user = await User.findById(decoded.id || decoded._id).select('-password');
    if (!user) return res.status(401).json({ error: 'User not found' });
    if (user.status === 'suspended') {
      return res.status(403).json({ error: 'Account suspended. Contact support.' });
    }

    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: 'Attachment not found' });
    }

    const att = await ChatAttachment.findById(req.params.id);
    if (!att) return res.status(404).json({ error: 'Attachment not found' });

    const isAdmin = user.role === 'admin';
    if (!isAdmin && att.roomId !== user._id.toString()) {
      return res.status(403).json({ error: 'Access denied' });
    }

    if (att.deleted || att.storageProvider === 'none') {
      return res.status(404).json({ error: 'Attachment file is not available.' });
    }

    if (!isAdmin && (att.quarantined || att.reviewStatus === 'rejected' || att.reviewStatus === 'blocked')) {
      return res.status(403).json({ error: 'This attachment has been quarantined by compliance review.' });
    }

    const forceDownload = req.query.download === '1' || req.query.download === 'true' || att.category === 'word';
    const disposition = forceDownload ? 'attachment' : 'inline';
    const safeFileName = (att.sanitizedName || 'attachment').replace(/["\\;\r\n]/g, '_');

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Type', att.verifiedMime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${disposition}; filename="${safeFileName}"`);

    if (att.storageProvider === 'local') {
      const filePath = getLocalFilePath(att.localFileName);
      if (!filePath) return res.status(404).json({ error: 'Attachment file path unavailable.' });

      let stat;
      try {
        stat = await fs.promises.stat(filePath);
      } catch {
        return res.status(404).json({ error: 'Attachment file missing from storage.' });
      }

      const range = req.headers.range;
      if (range && /^bytes=\d*-\d*$/i.test(range)) {
        const [startStr, endStr] = range.replace(/bytes=/i, '').split('-');
        let start = startStr ? parseInt(startStr, 10) : 0;
        let end = endStr ? parseInt(endStr, 10) : stat.size - 1;

        if (!startStr && endStr) {
          const suffixLen = parseInt(endStr, 10);
          start = Math.max(0, stat.size - suffixLen);
          end = stat.size - 1;
        }
        if (Number.isNaN(start) || Number.isNaN(end) || start >= stat.size || end >= stat.size || start > end) {
          res.setHeader('Content-Range', `bytes */${stat.size}`);
          return res.status(416).end();
        }

        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Length', end - start + 1);
        return fs.createReadStream(filePath, { start, end }).pipe(res);
      }

      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Length', stat.size);
      return fs.createReadStream(filePath).pipe(res);
    }

    if (att.storageProvider === 'imagekit' && att.storageUrl) {
      const fetchHeaders = {};
      if (req.headers.range) fetchHeaders.Range = req.headers.range;
      const upstream = await fetch(att.storageUrl, { headers: fetchHeaders });
      if (!upstream.ok && upstream.status !== 206) {
        return res.status(502).json({ error: 'Failed to retrieve file from cloud storage.' });
      }

      res.status(upstream.status);
      const acceptRanges = upstream.headers.get('accept-ranges');
      const contentRange = upstream.headers.get('content-range');
      const contentLength = upstream.headers.get('content-length');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      if (contentRange) res.setHeader('Content-Range', contentRange);
      if (contentLength) res.setHeader('Content-Length', contentLength);

      if (!upstream.body) return res.end();
      const nodeStream = Readable.fromWeb(upstream.body);
      nodeStream.on('error', (streamErr) => {
        console.error('Upstream stream error:', streamErr.message);
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      return nodeStream.pipe(res);
    }

    return res.status(404).json({ error: 'Attachment storage unavailable.' });
  } catch (err) {
    next(err);
  }
};

// GET /api/chat/attachments/:id — metadata & scrutiny dossier
exports.getAttachmentDetail = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: 'Attachment not found' });
    }
    const att = await ChatAttachment.findById(req.params.id);
    if (!att) return res.status(404).json({ error: 'Attachment not found' });

    const isAdmin = req.user.role === 'admin';
    if (!isAdmin && att.roomId !== req.user._id.toString()) {
      return res.status(403).json({ error: 'Access denied' });
    }

    res.json({
      attachment: serializeAttachment(att, { isAdmin }),
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/chat/admin/uploads — scrutiny desk listing with filters & aggregate counts
exports.getAdminUploads = async (req, res, next) => {
  try {
    const { roomId, reviewStatus, category, riskLevel, search } = req.query;

    const baseMatch = { deleted: false };
    if (roomId && String(roomId).trim()) {
      baseMatch.roomId = String(roomId).trim();
    }

    const agg = await ChatAttachment.aggregate([
      { $match: baseMatch },
      { $group: { _id: '$reviewStatus', count: { $sum: 1 } } },
    ]);

    const counts = { total: 0, pending: 0, approved: 0, flagged: 0, rejected: 0, blocked: 0 };
    for (const row of agg) {
      if (row._id && row._id in counts) {
        counts[row._id] = row.count;
      }
      counts.total += row.count;
    }

    const query = { ...baseMatch };
    if (reviewStatus && ['pending', 'approved', 'flagged', 'rejected', 'blocked'].includes(reviewStatus)) {
      query.reviewStatus = reviewStatus;
    }
    if (category && ['image', 'video', 'pdf', 'word'].includes(category)) {
      query.category = category;
    }
    if (riskLevel && ['low', 'medium', 'high'].includes(riskLevel)) {
      query['scrutiny.riskLevel'] = riskLevel;
    }
    if (search && String(search).trim()) {
      const rx = new RegExp(escapeRegex(String(search).trim()), 'i');
      query.$or = [
        { sanitizedName: rx },
        { originalName: rx },
        { uploaderName: rx },
        { sha256: rx },
      ];
    }

    const docs = await ChatAttachment.find(query)
      .sort({ createdAt: -1 })
      .limit(200);

    const validRoomUserIds = [...new Set(docs.map(d => d.roomId))]
      .filter(id => mongoose.Types.ObjectId.isValid(id));
    const users = validRoomUserIds.length
      ? await User.find({ _id: { $in: validRoomUserIds } }).select('firstName lastName email').lean()
      : [];
    const userMap = new Map(users.map(u => [u._id.toString(), u]));

    const uploads = docs.map(doc =>
      serializeAttachment(doc, {
        isAdmin: true,
        roomUser: userMap.get(doc.roomId) || null,
      })
    );

    res.json({ uploads, counts });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/chat/admin/attachments/:id/scrutiny — admin records scrutiny verdict
exports.reviewAttachment = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: 'Attachment not found' });
    }
    const { reviewStatus, reviewNotes } = req.body || {};
    if (!['approved', 'flagged', 'rejected', 'pending'].includes(reviewStatus)) {
      return res.status(400).json({ error: 'reviewStatus must be one of: approved, flagged, rejected, pending.' });
    }

    const att = await ChatAttachment.findById(req.params.id);
    if (!att || att.deleted) {
      return res.status(404).json({ error: 'Attachment not found' });
    }

    if (att.reviewStatus === 'blocked' || att.storageProvider === 'none') {
      return res.status(400).json({ error: 'Auto-blocked files were never stored and cannot change review status.' });
    }

    att.reviewStatus = reviewStatus;
    att.quarantined = reviewStatus === 'rejected';
    att.reviewedBy = req.user._id;
    att.reviewedByName = `${req.user.firstName} ${req.user.lastName}`.trim();
    att.reviewedAt = new Date();
    att.reviewNotes = String(reviewNotes || '').trim().slice(0, 2000);
    await att.save();

    const roomUser = mongoose.Types.ObjectId.isValid(att.roomId)
      ? await User.findById(att.roomId).select('firstName lastName email').lean()
      : null;

    const userAtt = serializeAttachment(att, { isAdmin: false });
    const adminAtt = serializeAttachment(att, { isAdmin: true, roomUser });

    const io = req.app.get('io');
    if (io) {
      io.to(att.roomId).emit('attachment_updated', userAtt);
      io.to('admin_room').emit('attachment_updated', adminAtt);
    }

    res.json({ attachment: adminAtt });
  } catch (err) {
    next(err);
  }
};

// DELETE /api/chat/admin/attachments/:id — purge attachment binary & optionally linked message
exports.deleteAttachment = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: 'Attachment not found' });
    }

    const att = await ChatAttachment.findById(req.params.id);
    if (!att) return res.status(404).json({ error: 'Attachment not found' });

    await deleteChatFile(att);

    att.deleted = true;
    att.storageProvider = 'none';
    att.storageUrl = '';
    att.storageFileId = '';
    att.localFileName = '';
    att.quarantined = true;
    await att.save();

    const io = req.app.get('io');
    const deleteMessage = req.query.deleteMessage === 'true';

    if (deleteMessage && att.messageId) {
      await ChatMessage.findByIdAndDelete(att.messageId);
      if (io) {
        const payload = { messageId: String(att.messageId), roomId: att.roomId };
        io.to(att.roomId).emit('message_deleted', payload);
        io.to('admin_room').emit('message_deleted', payload);
      }
    } else if (io) {
      io.to(att.roomId).emit('attachment_updated', serializeAttachment(att, { isAdmin: false }));
      io.to('admin_room').emit('attachment_updated', serializeAttachment(att, { isAdmin: true }));
    }

    res.json({ success: true, deletedId: String(att._id) });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/chat/admin/message/:id — admin edits any message text/caption
exports.editMessage = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: 'Message not found' });
    }
    if (typeof req.body?.message !== 'string') {
      return res.status(400).json({ error: 'Message text is required.' });
    }

    const msg = await ChatMessage.findById(req.params.id).populate('attachment');
    if (!msg) return res.status(404).json({ error: 'Message not found' });

    const text = req.body.message.trim().slice(0, 2000);
    if (!text && !msg.attachment) {
      return res.status(400).json({ error: 'Message text cannot be empty.' });
    }

    msg.message = text;
    msg.edited = true;
    msg.editedAt = new Date();
    await msg.save();

    const userPayload = serializeMessage(msg, { isAdmin: false });
    const adminPayload = serializeMessage(msg, { isAdmin: true });

    const io = req.app.get('io');
    if (io) {
      io.to(msg.roomId).emit('message_edited', userPayload);
      io.to('admin_room').emit('message_edited', adminPayload);
    }

    res.json({ message: adminPayload });
  } catch (err) {
    next(err);
  }
};

// DELETE /api/chat/admin/message/:id — admin permanently removes any message (and purges its attachment)
exports.deleteMessage = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: 'Message not found' });
    }
    const deleted = await ChatMessage.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Message not found' });

    if (deleted.attachment) {
      const att = await ChatAttachment.findById(deleted.attachment);
      if (att) {
        await deleteChatFile(att);
        att.deleted = true;
        att.storageProvider = 'none';
        att.storageUrl = '';
        att.storageFileId = '';
        att.localFileName = '';
        att.quarantined = true;
        await att.save();
      }
    }

    const io = req.app.get('io');
    if (io) {
      const payload = { messageId: String(deleted._id), roomId: deleted.roomId };
      io.to(deleted.roomId).emit('message_deleted', payload);
      io.to('admin_room').emit('message_deleted', payload);
    }

    res.json({ success: true, deletedId: req.params.id });
  } catch (err) {
    next(err);
  }
};
