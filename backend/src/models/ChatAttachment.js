const mongoose = require('mongoose');

const scrutinyCheckSchema = new mongoose.Schema({
  id:     { type: String, required: true },
  label:  { type: String, required: true },
  status: { type: String, enum: ['pass', 'warn', 'fail'], required: true },
  detail: { type: String, required: true },
}, { _id: false });

const chatAttachmentSchema = new mongoose.Schema({
  roomId:       { type: String, required: true, index: true },
  messageId:    { type: mongoose.Schema.Types.ObjectId, ref: 'ChatMessage', default: null },
  uploaderId:   { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  uploaderRole: { type: String, enum: ['user', 'admin'], required: true },
  uploaderName: { type: String, required: true },

  originalName:  { type: String, required: true },
  sanitizedName: { type: String, required: true },
  extension:     { type: String, default: '' },
  claimedMime:   { type: String, default: 'application/octet-stream' },
  verifiedMime:  { type: String, required: true },
  category:      { type: String, enum: ['image', 'video', 'pdf', 'word', 'unknown'], required: true },
  sizeBytes:     { type: Number, required: true },
  sha256:        { type: String, default: '' },

  storageProvider: { type: String, enum: ['imagekit', 'local', 'none'], default: 'none' },
  storageUrl:      { type: String, default: '' },
  storageFileId:   { type: String, default: '' },
  localFileName:   { type: String, default: '' },

  metadata: {
    width:         { type: Number },
    height:        { type: Number },
    pdfVersion:    { type: String },
    pageCount:     { type: Number },
    wordCount:     { type: Number },
    zipEntries:    { type: Number },
    videoBrand:    { type: String },
    externalLinks: { type: Number },
  },

  previewText: { type: String, default: '', maxlength: 10000 },

  scrutiny: {
    automatedStatus: { type: String, enum: ['passed', 'flagged', 'blocked'], required: true },
    riskLevel:       { type: String, enum: ['low', 'medium', 'high'], required: true },
    summary:         { type: String, required: true },
    flags:           { type: [String], default: [] },
    checks:          { type: [scrutinyCheckSchema], default: [] },
    scannedAt:       { type: Date, default: Date.now },
  },

  reviewStatus: {
    type: String,
    enum: ['pending', 'approved', 'flagged', 'rejected', 'blocked'],
    default: 'pending',
    index: true,
  },
  reviewedBy:     { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  reviewedByName: { type: String, default: '' },
  reviewedAt:     { type: Date, default: null },
  reviewNotes:    { type: String, default: '', maxlength: 2000 },

  quarantined: { type: Boolean, default: false },
  deleted:     { type: Boolean, default: false },
}, { timestamps: true });

chatAttachmentSchema.index({ roomId: 1, createdAt: -1 });
chatAttachmentSchema.index({ reviewStatus: 1, createdAt: -1 });

module.exports = mongoose.model('ChatAttachment', chatAttachmentSchema);
