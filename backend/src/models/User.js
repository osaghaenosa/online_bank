const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema({
  firstName: { type: String, required: true, trim: true },
  lastName:  { type: String, required: true, trim: true },
  email:     { type: String, required: true, unique: true, lowercase: true, trim: true },
  password:  { type: String, required: true, minlength: 8, select: false },
  phone:     { type: String, default: '' },
  location:  { type: String, default: '' },
  dateOfBirth: { type: Date },
  address: {
    street: String, city: String, state: String, zip: String,
    country: { type: String, default: '' }
  },
  accountNumber: { type: String, unique: true },
  routingNumber:  { type: String, default: '021000021' },
  cardNumber:     { type: String },
  cardExpiry:     { type: String },
  cvv:            { type: String },
  cardStatus:     { type: String, enum: ['Not Requested', 'Pending Approval', 'Active', 'Blocked'], default: 'Not Requested' },
  cardType:       { type: String, enum: ['Visa', 'Mastercard'] },
  balance:        { type: Number, default: 0, min: 0 },
  cardBalance:    { type: Number, default: 0, min: 0 },
  savingsBalance: { type: Number, default: 0, min: 0 },
  savingsGoal:    { type: Number, default: 5000 },
  status: { type: String, enum: ['active', 'suspended', 'pending'], default: 'active' },
  accountType: { type: String, enum: ['personal', 'business'], default: 'personal' },
  kyc:    { type: String, enum: ['Verified', 'Pending', 'Rejected', 'Not Started'], default: 'Not Started' },
  kycDetails: {
    idCard: { type: String, select: false },
    idCardBack: { type: String, select: false },
    otherVerification: { type: String, select: false },
    ssnOrBvn: { type: String },
    submittedAt: { type: Date }
  },
  businessDetails: {
    companyName:        { type: String, default: '' },
    registrationNumber: { type: String, default: '' },
    businessType:       { type: String, default: '' },
    complianceStatus:   { type: String, enum: ['Not Started', 'Pending', 'Verified', 'Rejected'], default: 'Not Started' },
    registrationDocs:   { type: String, select: false },
    directorIdAndProof: { type: String, select: false },
    boardResolution:    { type: String, select: false },
    businessActivity:   { type: String, default: '' },
    submittedAt:        { type: Date },
    rejectionReason:    { type: String, default: '' },
  },
  pin: { type: String }, // Hashed transaction PIN
  trackTokenNumber: { type: String },
  tokenBalance: { type: Number, default: 0 },
  role:   { type: String, enum: ['user', 'admin'], default: 'user' },
  twoFactorEnabled: { type: Boolean, default: false },
  profilePicture:        { type: String, default: null },
  profilePictureFileId:  { type: String, default: null },  // ImageKit fileId for deletion

  // ── Transfer & Withdrawal Controls ──────────────────────────────────────
  transfersEnabled:    { type: Boolean, default: true },
  withdrawalsEnabled:  { type: Boolean, default: true },
  transferLimit:       { type: Number, default: 100000000000 },
  withdrawalLimit:     { type: Number, default: 10000 },
  transfersBlockReason:   { type: String, default: '' },
  withdrawalsBlockReason: { type: String, default: '' },
  // Requirements admin can set before re-enabling
  transferRequirements: [{
    type: { type: String }, // 'kyc_upgrade', 'document_upload', 'phone_verify', 'admin_review', 'custom'
    label: { type: String },
    fulfilled: { type: Boolean, default: false },
    fulfilledAt: { type: Date },
    notes: { type: String }
  }],
  withdrawalRequirements: [{
    type: { type: String },
    label: { type: String },
    fulfilled: { type: Boolean, default: false },
    fulfilledAt: { type: Date },
    notes: { type: String }
  }],

  notifications: {
    email: { type: Boolean, default: true },
    sms:   { type: Boolean, default: false },
    push:  { type: Boolean, default: true },
  },
  linkedAccounts: [{
    platform:  { type: String },
    label:     { type: String },
    accountId: { type: String },
    balance:   { type: Number, default: 0 },
    currency:  { type: String, default: 'USD' },
    isDefault: { type: Boolean, default: false },
    addedAt:   { type: Date, default: Date.now }
  }],
  cryptoAssets: [{
    coin:         { type: String },
    symbol:       { type: String },
    quantity:     { type: Number, default: 0 },
    avgBuyPrice:  { type: Number, default: 0 },
    currentPrice: { type: Number, default: 0 },
    valueUSD:     { type: Number, default: 0 },
    walletAddress:{ type: String },
    network:      { type: String },
    acquiredAt:   { type: Date }
  }],
  treasuryAssets: [{
    category:   { type: String },
    name:       { type: String },
    description:{ type: String },
    quantity:   { type: Number, default: 1 },
    unitPrice:  { type: Number, default: 0 },
    totalValue: { type: Number, default: 0 },
    acquiredAt: { type: Date },
    location:   { type: String },
    serialNo:   { type: String },
    notes:      { type: String }
  }],
  investments: [{
    name:         { type: String },
    type:         { type: String },
    ticker:       { type: String },
    amount:       { type: Number, default: 0 },
    quantity:     { type: Number, default: 0 },
    currentPrice: { type: Number, default: 0 },
    currentValue: { type: Number, default: 0 },
    returnPct:    { type: Number, default: 0 },
    startDate:    { type: Date },
    status:       { type: String, enum: ['active','exited','pending'], default: 'active' },
    notes:        { type: String },
    broker:       { type: String }
  }],
  trust: {
    enabled:     { type: Boolean, default: false },
    name:        { type: String },
    balance:     { type: Number, default: 0 },
    type:        { type: String },
    trustee:     { type: String },
    beneficiary: { type: String },
    established: { type: Date },
    notes:       { type: String }
  },
  lastLogin: { type: Date },
  createdByApiKey: { type: mongoose.Schema.Types.ObjectId, ref: 'ApiKey', default: null },

  // ── Forgotten Password / Reset Security ───────────────────────────────────
  resetPasswordTokenHash: { type: String, select: false },
  resetPasswordCodeHash:  { type: String, select: false },
  resetPasswordExpires:   { type: Date,   select: false },
  resetPasswordAttempts:  { type: Number, default: 0, select: false },
  resetPasswordSentAt:    { type: Date,   select: false },
  passwordChangedAt:      { type: Date },
}, { timestamps: true });

userSchema.index({ role: 1, kyc: 1, updatedAt: -1 });
userSchema.index({ role: 1, accountType: 1, 'businessDetails.complianceStatus': 1, updatedAt: -1 });
userSchema.index({ resetPasswordTokenHash: 1 }, { sparse: true });

userSchema.pre('save', async function(next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 12);
  next();
});

userSchema.pre('save', async function(next) {
  if (!this.accountNumber) {
    this.accountNumber = '99' + Array.from({ length: 10 }, () => Math.floor(Math.random() * 10)).join('');
  }
  next();
});

userSchema.methods.comparePassword = async function(candidate) {
  return bcrypt.compare(candidate, this.password);
};

userSchema.methods.toPublicJSON = function() {
  const obj = this.toObject();
  delete obj.password; 
  delete obj.__v;
  delete obj.createdByApiKey;
  delete obj.resetPasswordTokenHash;
  delete obj.resetPasswordCodeHash;
  delete obj.resetPasswordExpires;
  delete obj.resetPasswordAttempts;
  delete obj.resetPasswordSentAt;
  obj.hasPin = !!obj.pin;
  delete obj.pin;
  if (obj.cardNumber) obj.cardNumberMasked = '**** **** **** ' + obj.cardNumber.slice(-4);
  if (obj.cvv) obj.cvvMasked = '***';
  return obj;
};

module.exports = mongoose.model('User', userSchema);
