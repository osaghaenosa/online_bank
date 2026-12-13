const User = require('../models/User');
const Transaction = require('../models/Transaction');
const Notification = require('../models/Notification');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { sendEmail } = require('../utils/email');
const fmtUSD = (n) => '$' + Number(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

const KYC_DOC_FIELDS = [
  { key: 'idCard',             path: '$kycDetails.idCard',                 dbPath: 'kycDetails.idCard',                 group: 'kycDetails',      label: 'Government ID (Front)' },
  { key: 'idCardBack',         path: '$kycDetails.idCardBack',             dbPath: 'kycDetails.idCardBack',             group: 'kycDetails',      label: 'Government ID (Back)' },
  { key: 'otherVerification',  path: '$kycDetails.otherVerification',      dbPath: 'kycDetails.otherVerification',      group: 'kycDetails',      label: 'Proof of Address' },
  { key: 'registrationDocs',   path: '$businessDetails.registrationDocs',  dbPath: 'businessDetails.registrationDocs',  group: 'businessDetails', label: 'Company Registration Docs' },
  { key: 'directorIdAndProof', path: '$businessDetails.directorIdAndProof',dbPath: 'businessDetails.directorIdAndProof',group: 'businessDetails', label: 'Director & UBO IDs / Address' },
  { key: 'boardResolution',    path: '$businessDetails.boardResolution',   dbPath: 'businessDetails.boardResolution',   group: 'businessDetails', label: 'Board Resolution' },
];

const KYC_DOC_META_PROJECT = Object.fromEntries(
  KYC_DOC_FIELDS.map(({ key, path }) => {
    const safeStr = { $ifNull: [path, ''] };
    return [
      key,
      {
        len: { $strLenBytes: safeStr },
        head: { $substrBytes: [safeStr, 0, 512] },
      },
    ];
  })
);

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function serializeKycSummaryUser(doc) {
  const meta = doc._docMeta || {};
  const kycDocs = [];
  for (const f of KYC_DOC_FIELDS) {
    const info = meta[f.key];
    if (!info || !info.len) continue;
    const head = String(info.head || '');
    const lower = head.toLowerCase();
    const isPdf = lower.startsWith('data:application/pdf') || lower.includes('.pdf');
    const isDirectUrl = (lower.startsWith('https://') || lower.startsWith('http://')) && info.len <= 512;
    kycDocs.push({
      field: f.key,
      label: f.label,
      isPdf,
      ...(isDirectUrl ? { url: head } : {}),
    });
  }

  return {
    _id: String(doc._id),
    firstName: doc.firstName,
    lastName: doc.lastName,
    email: doc.email,
    accountNumber: doc.accountNumber,
    accountType: doc.accountType || 'personal',
    kyc: doc.kyc,
    kycDetails: doc.kycDetails || {},
    businessDetails: doc.businessDetails || {},
    updatedAt: doc.updatedAt,
    kycDocs,
  };
}

async function fetchLightweightKycUsers(matchQuery, { sort, skip = 0, limit = 15 }) {
  return User.aggregate([
    { $match: matchQuery },
    { $sort: sort },
    ...(skip > 0 ? [{ $skip: skip }] : []),
    { $limit: limit },
    {
      $project: {
        firstName: 1,
        lastName: 1,
        email: 1,
        accountNumber: 1,
        accountType: 1,
        kyc: 1,
        'kycDetails.ssnOrBvn': 1,
        'kycDetails.submittedAt': 1,
        'businessDetails.companyName': 1,
        'businessDetails.registrationNumber': 1,
        'businessDetails.businessType': 1,
        'businessDetails.businessActivity': 1,
        'businessDetails.complianceStatus': 1,
        'businessDetails.submittedAt': 1,
        'businessDetails.rejectionReason': 1,
        updatedAt: 1,
        _docMeta: KYC_DOC_META_PROJECT,
      },
    },
  ]);
}

async function sendAdminTransactionEmail(user, subject, bodyHTML, bodyText, type, amount) {
  try {
    const result = await sendEmail({
      to: user.email,
      recipientName: user.firstName,
      subject,
      type,
      amount,
      bodyHTML,
      bodyText,
    });
    return { sent: true, messageId: result.messageId };
  } catch (error) {
    console.error('Admin transaction email failed:', error.message);
    return { sent: false, error: error.message };
  }
}

exports.getDashboard = async (req, res, next) => {
  try {
    const pendingKycMatch = {
      role: 'user',
      $or: [
        { kyc: 'Pending' },
        { accountType: 'business', 'businessDetails.complianceStatus': 'Pending' },
      ],
    };

    const [
      totalUsers,
      totalTransactions,
      pendingTxs,
      suspendedUsers,
      balanceAgg,
      txVolumeAgg,
      recentTxs,
      recentUsers,
      pendingKycRaw,
    ] = await Promise.all([
      User.countDocuments({ role: 'user' }),
      Transaction.countDocuments(),
      Transaction.countDocuments({ status: 'pending' }),
      User.countDocuments({ status: 'suspended' }),
      User.aggregate([{ $group: { _id: null, total: { $sum: '$balance' } } }]),
      Transaction.aggregate([
        { $match: { status: 'completed' } },
        { $group: { _id: '$type', total: { $sum: '$amount' }, count: { $sum: 1 } } },
      ]),
      Transaction.find().sort({ createdAt: -1 }).limit(10).populate('userId', 'firstName lastName email').lean(),
      User.find({ role: 'user' }).sort({ createdAt: -1 }).limit(5).select('firstName lastName email balance createdAt').lean(),
      fetchLightweightKycUsers(pendingKycMatch, { sort: { updatedAt: -1 }, limit: 10 }),
    ]);

    res.json({
      stats: {
        totalUsers, totalTransactions, pendingTxs, suspendedUsers,
        systemBalance: balanceAgg[0]?.total || 0,
        txVolume: txVolumeAgg.reduce((acc, v) => ({ ...acc, [v._id]: { total: v.total, count: v.count } }), {})
      },
      recentTransactions: recentTxs,
      recentUsers,
      pendingKycUsers: pendingKycRaw.map(serializeKycSummaryUser),
    });
  } catch (err) { next(err); }
};

exports.getKycSubmissions = async (req, res, next) => {
  try {
    const { status = 'all', search } = req.query;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 15));

    const baseOr = [
      { kyc: { $ne: 'Not Started' } },
      { accountType: 'business', 'businessDetails.complianceStatus': { $ne: 'Not Started' } },
    ];
    const query = { role: 'user', $and: [{ $or: baseOr }] };

    if (status && status !== 'all') {
      query.$and.push({
        $or: [
          { kyc: status },
          { accountType: 'business', 'businessDetails.complianceStatus': status },
        ],
      });
    }

    if (search && String(search).trim()) {
      const s = escapeRegex(String(search).trim());
      query.$and.push({
        $or: [
          { firstName: { $regex: s, $options: 'i' } },
          { lastName: { $regex: s, $options: 'i' } },
          { email: { $regex: s, $options: 'i' } },
          { accountNumber: { $regex: s, $options: 'i' } },
          { 'businessDetails.companyName': { $regex: s, $options: 'i' } },
        ],
      });
    }

    const skip = (page - 1) * limit;
    const [total, rawUsers] = await Promise.all([
      User.countDocuments(query),
      fetchLightweightKycUsers(query, {
        sort: { 'kycDetails.submittedAt': -1, 'businessDetails.submittedAt': -1, updatedAt: -1 },
        skip,
        limit,
      }),
    ]);

    res.json({
      users: rawUsers.map(serializeKycSummaryUser),
      pagination: {
        total,
        page,
        limit,
        pages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (err) { next(err); }
};

exports.serveKycDocument = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ')
      ? authHeader.split(' ')[1]
      : String(req.query.token || '').trim();

    if (!token) return res.status(401).json({ error: 'No token provided' });

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch (err) {
      return res.status(401).json({ error: err.name === 'TokenExpiredError' ? 'Token expired' : 'Invalid token' });
    }

    const requester = await User.findById(decoded.id || decoded._id).select('role status').lean();
    if (!requester) return res.status(401).json({ error: 'User not found' });
    if (requester.status === 'suspended') return res.status(403).json({ error: 'Account suspended.' });
    if (requester.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });

    const { userId, field } = req.params;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(404).json({ error: 'User not found' });
    }

    const spec = KYC_DOC_FIELDS.find(f => f.key === field);
    if (!spec) {
      return res.status(400).json({ error: 'Invalid KYC document field' });
    }

    const doc = await User.findById(userId).select(`+${spec.dbPath}`).lean();
    const val = doc?.[spec.group]?.[spec.key];
    if (!val || typeof val !== 'string') {
      return res.status(404).json({ error: 'Document not found' });
    }

    if (val.startsWith('http://') || val.startsWith('https://')) {
      return res.redirect(val);
    }

    const dataMatch = val.match(/^data:([^;,]+)?(?:;charset=[^;,]+)?;base64,([\s\S]+)$/i);
    if (dataMatch) {
      const mime = dataMatch[1] || 'application/octet-stream';
      const buf = Buffer.from(dataMatch[2], 'base64');
      res.setHeader('Content-Type', mime);
      res.setHeader('Content-Length', buf.length);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', 'inline');
      return res.send(buf);
    }

    return res.status(404).json({ error: 'Unsupported document encoding' });
  } catch (err) { next(err); }
};

exports.getUsers = async (req, res, next) => {
  try {
    const { page = 1, limit = 20, search, status } = req.query;
    const query = { role: 'user' };
    if (status) query.status = status;
    if (search) query.$or = [
      { firstName: { $regex: search, $options: 'i' } },
      { lastName:  { $regex: search, $options: 'i' } },
      { email:     { $regex: search, $options: 'i' } }
    ];
    const total = await User.countDocuments(query);
    const users = await User.find(query).select('-password').sort({ createdAt: -1 })
      .skip((page - 1) * limit).limit(parseInt(limit));
    res.json({ users: users.map(u => u.toPublicJSON()), pagination: { total, page: parseInt(page), pages: Math.ceil(total / limit) } });
  } catch (err) { next(err); }
};

exports.getUserDetail = async (req, res, next) => {
  try {
    const user = await User.findById(req.params.id).select(
      '-password +kycDetails.idCard +kycDetails.idCardBack +kycDetails.otherVerification +businessDetails.registrationDocs +businessDetails.directorIdAndProof +businessDetails.boardResolution'
    );
    if (!user) return res.status(404).json({ error: 'User not found' });
    const txs = await Transaction.find({ userId: user._id }).sort({ createdAt: -1 }).limit(20);
    res.json({ user: user.toPublicJSON(), transactions: txs });
  } catch (err) { next(err); }
};

exports.editUserName = async (req, res, next) => {
  try {
    const { firstName, lastName } = req.body;
    if (!firstName?.trim() || !lastName?.trim()) return res.status(400).json({ error: 'First and last name required' });
    const user = await User.findByIdAndUpdate(req.params.id,
      { firstName: firstName.trim(), lastName: lastName.trim() },
      { new: true, runValidators: true }).select('-password');
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({ user: user.toPublicJSON() });
  } catch (err) { next(err); }
};

// ── Block / Unblock Transfers ─────────────────────────────────────────────────
exports.setTransferAccess = async (req, res, next) => {
  try {
    const { enabled, reason, requirements } = req.body;
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    user.transfersEnabled = !!enabled;
    user.transfersBlockReason = enabled ? '' : (reason || 'Transfers blocked by administrator');
    if (!enabled && requirements && requirements.length > 0) {
      user.transferRequirements = requirements.map(r => ({
        type: r.type, label: r.label, fulfilled: false, notes: r.notes || ''
      }));
    }
    if (enabled) user.transferRequirements = [];
    await user.save({ validateBeforeSave: false });

    await Notification.create({
      userId: user._id,
      title: enabled ? 'Transfer Capability Restored' : 'Transfer Capability Blocked',
      message: enabled
        ? 'Your ability to make transfers has been restored by an administrator.'
        : `Transfer capability has been blocked. Reason: ${user.transfersBlockReason}`,
      type: 'security', priority: 'high'
    });

    res.json({ user: user.toPublicJSON() });
  } catch (err) { next(err); }
};

// ── Block / Unblock Withdrawals ───────────────────────────────────────────────
exports.setWithdrawalAccess = async (req, res, next) => {
  try {
    const { enabled, reason, requirements } = req.body;
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    user.withdrawalsEnabled = !!enabled;
    user.withdrawalsBlockReason = enabled ? '' : (reason || 'Withdrawals blocked by administrator');
    if (!enabled && requirements && requirements.length > 0) {
      user.withdrawalRequirements = requirements.map(r => ({
        type: r.type, label: r.label, fulfilled: false, notes: r.notes || ''
      }));
    }
    if (enabled) user.withdrawalRequirements = [];
    await user.save({ validateBeforeSave: false });

    await Notification.create({
      userId: user._id,
      title: enabled ? 'Withdrawal Capability Restored' : 'Withdrawal Capability Blocked',
      message: enabled
        ? 'Your ability to make withdrawals has been restored by an administrator.'
        : `Withdrawal capability has been blocked. Reason: ${user.withdrawalsBlockReason}`,
      type: 'security', priority: 'high'
    });

    res.json({ user: user.toPublicJSON() });
  } catch (err) { next(err); }
};

// ── Set Transfer Limit ────────────────────────────────────────────────────────
exports.setTransferLimit = async (req, res, next) => {
  try {
    const { limit } = req.body;
    const num = Number(limit);
    if (!Number.isFinite(num) || num <= 0) {
      return res.status(400).json({ error: 'Invalid transfer limit' });
    }
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    user.transferLimit = num;
    await user.save({ validateBeforeSave: false });

    res.json({ user: user.toPublicJSON() });
  } catch (err) { next(err); }
};

// ── Set Withdrawal Limit ──────────────────────────────────────────────────────
exports.setWithdrawalLimit = async (req, res, next) => {
  try {
    const { limit } = req.body;
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    user.withdrawalLimit = Number(limit);
    await user.save({ validateBeforeSave: false });

    res.json({ user: user.toPublicJSON() });
  } catch (err) { next(err); }
};

// ── Fulfill a requirement ─────────────────────────────────────────────────────
exports.fulfillRequirement = async (req, res, next) => {
  try {
    const { reqType, reqId } = req.body; // reqType: 'transfer' | 'withdrawal'
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const arr = reqType === 'transfer' ? user.transferRequirements : user.withdrawalRequirements;
    const item = arr.id(reqId);
    if (!item) return res.status(404).json({ error: 'Requirement not found' });
    item.fulfilled   = true;
    item.fulfilledAt = new Date();
    await user.save({ validateBeforeSave: false });

    // Auto-enable if all requirements fulfilled
    const allDone = arr.every(r => r.fulfilled);
    if (allDone) {
      if (reqType === 'transfer')   { user.transfersEnabled = true; user.transfersBlockReason = ''; }
      if (reqType === 'withdrawal') { user.withdrawalsEnabled = true; user.withdrawalsBlockReason = ''; }
      await user.save({ validateBeforeSave: false });
      await Notification.create({
        userId: user._id,
        title: `${reqType === 'transfer' ? 'Transfer' : 'Withdrawal'} Capability Restored`,
        message: `All requirements fulfilled. Your ${reqType} capability has been automatically restored.`,
        type: 'system', priority: 'high'
      });
    }

    res.json({ user: user.toPublicJSON(), allRequirementsFulfilled: allDone });
  } catch (err) { next(err); }
};

exports.adjustBalance = async (req, res, next) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const { userId, amount, type, description, date } = req.body;
    const numAmount = parseFloat(amount);
    if (!numAmount || numAmount <= 0) return res.status(400).json({ error: 'Invalid amount' });
    const transactionDate = date === undefined ? new Date() : new Date(date);
    if (Number.isNaN(transactionDate.getTime())) {
      await session.abortTransaction();
      return res.status(400).json({ error: 'Invalid transaction date' });
    }
    const user = await User.findById(userId).session(session);
    if (!user) return res.status(404).json({ error: 'User not found' });
    const delta = type === 'credit' ? numAmount : -numAmount;
    const newBalance = parseFloat((user.balance + delta).toFixed(2));
    if (newBalance < 0) { await session.abortTransaction(); return res.status(400).json({ error: 'Cannot reduce balance below zero' }); }
    const tx = new Transaction({
      userId, type, category: type === 'credit' ? 'deposit' : 'withdrawal',
      method: 'internal', amount: numAmount, fee: 0,
      description: description || `Admin ${type === 'credit' ? 'Credit' : 'Debit'}`,
      status: 'completed', balanceAfter: newBalance,
      // createdAt is now an explicit mutable field — set it directly for backdating.
      ...(date !== undefined && { createdAt: transactionDate }),
    });
    await tx.save({ session });
    user.balance = newBalance; await user.save({ session });
    await session.commitTransaction();
    await Notification.create({
      userId, title: 'Balance Adjusted',
      message: `Your balance has been ${type === 'credit' ? 'credited' : 'debited'} $${numAmount} by an administrator. ${description || ''}`,
      type: 'system', priority: 'high'
    });
    const action = type === 'credit' ? 'credited' : 'debited';
    const email = await sendAdminTransactionEmail(
      user,
      'Account Balance Adjusted',
      `<p>Your account has been ${action} <strong>${fmtUSD(numAmount)}</strong> by an administrator.</p><p>${description || ''}</p><p>Your new balance is <strong>${fmtUSD(newBalance)}</strong>.</p>`,
      `Your account has been ${action} ${fmtUSD(numAmount)} by an administrator. ${description || ''} New balance: ${fmtUSD(newBalance)}.`,
      type,
      numAmount,
    );
    res.json({ user: user.toPublicJSON(), transaction: tx, newBalance, email });
  } catch (err) { await session.abortTransaction(); next(err); }
  finally { session.endSession(); }
};

// ── Admin Reversal (credit + email) ──────────────────────────────────────────
exports.addReversal = async (req, res, next) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const { userId, amount, description, emailSubject, emailBody, sendMail } = req.body;
    const numAmount = parseFloat(amount);
    if (!numAmount || numAmount <= 0) return res.status(400).json({ error: 'Invalid amount' });
    if (!description?.trim()) return res.status(400).json({ error: 'Description is required' });

    const user = await User.findById(userId).session(session);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const newBalance = parseFloat((user.balance + numAmount).toFixed(2));
    const tx = new Transaction({
      userId, type: 'credit', category: 'reversal',
      method: 'internal', amount: numAmount, fee: 0,
      description: description.trim(),
      status: 'completed', balanceAfter: newBalance
    });
    await tx.save({ session });
    user.balance = newBalance;
    await user.save({ session });
    await session.commitTransaction();

    // In-app notification
    await Notification.create({
      userId, title: 'Reversal Credit Received',
      message: `${fmtUSD(numAmount)} has been credited to your account as a reversal. ${description.trim()}. New balance: ${fmtUSD(newBalance)}`,
      type: 'transaction', priority: 'high'
    });

    // Optional email
    let emailResult = null;
    if (sendMail && emailSubject?.trim() && emailBody?.trim()) {
      try {
        const safeHTML = emailBody
          .split('\n\n').map(p => p.trim()).filter(Boolean)
          .map(p => `<p style="margin-bottom:16px;">${p.replace(/\n/g, '<br/>')}</p>`)
          .join('');
        emailResult = await sendEmail({
          to: user.email,
          recipientName: user.firstName,
          subject: emailSubject.trim(),
          type: 'credit',
          bodyHTML: safeHTML,
          bodyText: emailBody,
          amount: numAmount,
        });
      } catch (emailErr) {
        console.error('Reversal email failed:', emailErr.message);
        emailResult = { error: emailErr.message };
      }
    }

    res.json({ user: user.toPublicJSON(), transaction: tx, newBalance, emailResult });
  } catch (err) { await session.abortTransaction(); next(err); }
  finally { session.endSession(); }
};

exports.toggleUserStatus = async (req, res, next) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    user.status = user.status === 'active' ? 'suspended' : 'active';
    await user.save({ validateBeforeSave: false });
    await Notification.create({
      userId: user._id,
      title: user.status === 'suspended' ? 'Account Suspended' : 'Account Activated',
      message: user.status === 'suspended'
        ? 'Your account has been suspended. Contact support.' : 'Your account has been reactivated. Welcome back!',
      type: 'security', priority: 'high'
    });
    res.json({ user: user.toPublicJSON() });
  } catch (err) { next(err); }
};

exports.updateUserKyc = async (req, res, next) => {
  try {
    const { status, reason } = req.body;
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    
    if (status === 'Verified' || status === 'Rejected') {
      user.kyc = status;
      await user.save({ validateBeforeSave: false });
      
      const title = status === 'Verified' ? 'KYC Verified' : 'KYC Rejected';
      const message = status === 'Verified' 
        ? 'Your identity verification (KYC) has been successfully approved by an administrator.'
        : `Your identity verification (KYC) has been rejected. Reason: ${reason || 'Invalid documents.'}`;
        
      await Notification.create({
        userId: user._id,
        title,
        message,
        type: 'system', priority: 'high'
      });
      
      try {
        await sendEmail({
          to: user.email,
          recipientName: user.firstName,
          subject: title,
          type: 'alert',
          bodyHTML: `<p>${message}</p>`,
          bodyText: message
        });
      } catch (e) {
        console.error('Failed to send KYC email', e);
      }
    }
    res.json({ user: user.toPublicJSON() });
  } catch (err) { next(err); }
};

exports.updateBusinessCompliance = async (req, res, next) => {
  try {
    const { status, reason } = req.body;
    if (!['Verified', 'Rejected'].includes(status)) {
      return res.status(400).json({ error: 'Status must be Verified or Rejected' });
    }
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.accountType !== 'business') {
      return res.status(400).json({ error: 'User is not a business account' });
    }

    user.businessDetails = {
      ...(user.businessDetails?.toObject?.() || user.businessDetails || {}),
      complianceStatus: status,
      rejectionReason: status === 'Rejected' ? (reason || 'Additional corporate documentation required.') : '',
    };

    if (status === 'Verified') {
      user.kyc = 'Verified';
      user.transfersEnabled = true;
      user.withdrawalsEnabled = true;
      user.transfersBlockReason = '';
      user.withdrawalsBlockReason = '';
    } else {
      user.kyc = 'Rejected';
    }

    await user.save({ validateBeforeSave: false });

    const title = status === 'Verified' ? 'Business Account Activated' : 'Business Compliance Rejected';
    const message = status === 'Verified'
      ? `Congratulations! ${user.businessDetails.companyName || 'Your business'} has been verified. Outbound transfers, withdrawals, and full corporate banking are now active.`
      : `Your business compliance submission was rejected. Reason: ${reason || 'Invalid or incomplete documentation.'}`;

    await Notification.create({
      userId: user._id,
      title,
      message,
      type: 'system',
      priority: 'high',
    });

    try {
      await sendEmail({
        to: user.email,
        recipientName: user.firstName,
        subject: title,
        type: status === 'Verified' ? 'system' : 'security',
        bodyHTML: `<p>${message}</p>`,
        bodyText: message,
      });
    } catch (e) {
      console.error('Failed to send business compliance email', e.message);
    }

    res.json({ user: user.toPublicJSON() });
  } catch (err) { next(err); }
};

// ── Update Tokens and TTN ───────────────────────────────────────────────────
exports.updateUserTokens = async (req, res, next) => {
  try {
    const { trackTokenNumber, tokenBalance } = req.body;
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    
    if (trackTokenNumber !== undefined) user.trackTokenNumber = trackTokenNumber;
    if (tokenBalance !== undefined) user.tokenBalance = Number(tokenBalance);
    
    await user.save({ validateBeforeSave: false });
    
    await Notification.create({
      userId: user._id,
      title: 'Tokens Updated',
      message: 'Your Track Token Number (TTN) or Token Balance has been updated by an administrator.',
      type: 'system', priority: 'high'
    });
    
    res.json({ user: user.toPublicJSON() });
  } catch (err) { next(err); }
};

exports.updateTransactionStatus = async (req, res, next) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const { status, reason } = req.body;
    const tx = await Transaction.findById(req.params.id).session(session);
    if (!tx) { await session.abortTransaction(); return res.status(404).json({ error: 'Transaction not found' }); }

    const oldStatus = tx.status;

    // ── Approve a pending withdrawal ─────────────────────────────────────────
    if (tx.category === 'withdrawal' && tx.status === 'pending' && status === 'completed') {
      const user = await User.findById(tx.userId).session(session);
      if (!user) { await session.abortTransaction(); return res.status(404).json({ error: 'User not found' }); }

      const total = parseFloat((tx.amount + (tx.fee || 0)).toFixed(2));
      const isCardWd = tx.method === 'card';
      const sourceBal = isCardWd ? (user.cardBalance || 0) : user.balance;
      if (sourceBal < total) {
        await session.abortTransaction();
        return res.status(400).json({
          error: `Insufficient ${isCardWd ? 'card' : 'checking'} funds for approval. Balance: $${sourceBal.toFixed(2)}, Required: $${total.toFixed(2)}`
        });
      }

      const newBalance = parseFloat((sourceBal - total).toFixed(2));
      if (isCardWd) {
        user.cardBalance = newBalance;
      } else {
        user.balance = newBalance;
      }
      tx.balanceAfter  = newBalance;
      tx.status        = 'completed';
      tx.completedAt   = new Date();

      await user.save({ session });
      await tx.save({ session });
      await session.commitTransaction();

      await Notification.create({
        userId: tx.userId, title: 'Withdrawal Approved ✅',
        message: `Your withdrawal of $${tx.amount.toFixed(2)} has been approved and processed. $${total.toFixed(2)} (including fees) has been deducted from your account. New balance: $${newBalance.toFixed(2)}.`,
        type: 'transaction', priority: 'high'
      });

      const email = await sendAdminTransactionEmail(
        user,
        'Withdrawal Approved',
        `<p>Your withdrawal of <strong>${fmtUSD(tx.amount)}</strong> has been approved and processed.</p><p>${fmtUSD(total)} (including fees) has been deducted. New balance: <strong>${fmtUSD(newBalance)}</strong>.</p>`,
        `Your withdrawal of ${fmtUSD(tx.amount)} has been approved. ${fmtUSD(total)} (including fees) has been deducted. New balance: ${fmtUSD(newBalance)}.`,
        'debit',
        tx.amount,
      );

      return res.json({ transaction: tx, newBalance, approved: true, email });
    }

    // ── Reject a pending withdrawal ──────────────────────────────────────────
    if (tx.category === 'withdrawal' && tx.status === 'pending' && status === 'failed') {
      tx.status    = 'failed';
      tx.failedAt  = new Date();
      tx.failReason = reason || 'Rejected by administrator';
      await tx.save({ session });
      await session.commitTransaction();

      await Notification.create({
        userId: tx.userId, title: 'Withdrawal Rejected ❌',
        message: `Your withdrawal request of $${tx.amount.toFixed(2)} has been rejected. Reason: ${reason || 'Not approved by administrator'}. No funds have been deducted from your account.`,
        type: 'transaction', priority: 'high'
      });

      const user = await User.findById(tx.userId);
      const rejectionReason = reason || 'Not approved by administrator';
      const email = user ? await sendAdminTransactionEmail(
        user,
        'Withdrawal Request Rejected',
        `<p>Your withdrawal request of <strong>${fmtUSD(tx.amount)}</strong> has been rejected.</p><p>Reason: ${rejectionReason}. No funds were deducted from your account.</p>`,
        `Your withdrawal request of ${fmtUSD(tx.amount)} has been rejected. Reason: ${rejectionReason}. No funds were deducted from your account.`,
        'information',
      ) : { sent: false, error: 'User not found' };

      return res.json({ transaction: tx, rejected: true, email });
    }

    // ── Generic status change (non-withdrawal or already processed) ───────────
    tx.status = status;
    if (status === 'failed')    { tx.failedAt = new Date(); tx.failReason = reason; }
    if (status === 'completed')   tx.completedAt = new Date();
    await tx.save({ session });
    await session.commitTransaction();

    await Notification.create({
      userId: tx.userId, title: 'Transaction Updated',
      message: `Transaction ${tx.transactionId} status changed from ${oldStatus} to ${status}${reason ? ': ' + reason : ''}`,
      type: 'transaction'
    });

    res.json({ transaction: tx });
  } catch (err) { await session.abortTransaction(); next(err); }
  finally { session.endSession(); }
};

exports.sendNotification = async (req, res, next) => {
  try {
    const { userId, title, message, type, priority } = req.body;
    if (userId === 'all') {
      const users = await User.find({ role: 'user' }).select('_id');
      const notifs = users.map(u => ({ userId: u._id, title, message, type: type || 'system', priority: priority || 'medium' }));
      await Notification.insertMany(notifs);
      return res.json({ sent: notifs.length });
    }
    await Notification.create({ userId, title, message, type: type || 'system', priority: priority || 'medium' });
    res.json({ sent: 1 });
  } catch (err) { next(err); }
};

exports.getAllTransactions = async (req, res, next) => {
  try {
    const { page = 1, limit = 25, status, type, category, categories } = req.query;
    const query = {};
    if (status     && status     !== 'all') query.status   = status;
    if (type       && type       !== 'all') query.type     = type;
    if (category   && category   !== 'all') query.category = category;
    // comma-separated list: e.g. "withdrawal,transfer_out,transfer_in"
    if (categories && !category) query.category = { $in: categories.split(',').map(c => c.trim()) };

    const total = await Transaction.countDocuments(query);
    const transactions = await Transaction.find(query)
      .sort({ createdAt: -1 }).skip((page - 1) * limit).limit(parseInt(limit))
      .populate('userId', 'firstName lastName email');
    res.json({ transactions, pagination: { total, page: parseInt(page), pages: Math.ceil(total / limit) } });
  } catch (err) { next(err); }
};

// ── Edit user credentials (email + password) ──────────────────────────────────
exports.editUserCredentials = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (email && email.trim()) {
      const emailLower = email.trim().toLowerCase();
      const existing = await User.findOne({ email: emailLower, _id: { $ne: user._id } });
      if (existing) return res.status(400).json({ error: 'Email already in use by another account' });
      user.email = emailLower;
    }
    if (password && password.length >= 8) {
      user.password = password; // pre-save hook will hash it
    } else if (password && password.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters' });
    }

    await user.save();

    await Notification.create({
      userId: user._id,
      title: 'Account Credentials Updated',
      message: `Your account ${email ? 'email' : ''}${email && password ? ' and ' : ''}${password ? 'password' : ''} ha${email && password ? 've' : 's'} been updated by an administrator.`,
      type: 'security', priority: 'high'
    });

    res.json({ user: user.toPublicJSON() });
  } catch (err) { next(err); }
};

// ── Get deposit method settings ───────────────────────────────────────────────
exports.getDepositSettings = async (req, res, next) => {
  try {
    const Settings = require('../models/AppSettings');
    const s = await Settings.findOne({ key: 'deposit_methods' });
    res.json({ settings: s?.value || null });
  } catch (err) { next(err); }
};

// ── Save deposit method settings ──────────────────────────────────────────────
exports.saveDepositSettings = async (req, res, next) => {
  try {
    const Settings = require('../models/AppSettings');
    const { methods } = req.body;
    await Settings.findOneAndUpdate(
      { key: 'deposit_methods' },
      { key: 'deposit_methods', value: methods, updatedAt: new Date() },
      { upsert: true, new: true }
    );
    res.json({ success: true });
  } catch (err) { next(err); }
};

// ── Edit a transaction (admin) ─────────────────────────────────────────────────
exports.editTransaction = async (req, res, next) => {
  try {
    const { description, amount, fee, type, category, method, status, note, date } = req.body;
    const tx = await Transaction.findById(req.params.id);
    if (!tx) return res.status(404).json({ error: 'Transaction not found' });

    if (description !== undefined) tx.description = description;
    if (note        !== undefined) tx.note        = note;
    if (type        !== undefined) tx.type        = type;
    if (category    !== undefined) tx.category    = category;
    if (method      !== undefined) tx.method      = method;
    if (status      !== undefined) tx.status      = status;
    if (amount      !== undefined) {
      const num = parseFloat(amount);
      if (!isNaN(num) && num > 0) tx.amount = num;
    }
    if (fee !== undefined) {
      const f = parseFloat(fee);
      if (!isNaN(f) && f >= 0) tx.fee = f;
    }
    if (date !== undefined) {
      const transactionDate = new Date(date);
      if (Number.isNaN(transactionDate.getTime())) {
        return res.status(400).json({ error: 'Invalid transaction date' });
      }
      // createdAt is now an explicit, mutable schema field — assign directly.
      tx.createdAt = transactionDate;
    }

    await tx.save();
    res.json({ transaction: tx });
  } catch (err) { next(err); }
};

// ── Delete a transaction (admin) ──────────────────────────────────────────────
exports.deleteTransaction = async (req, res, next) => {
  try {
    const tx = await Transaction.findById(req.params.id);
    if (!tx) return res.status(404).json({ error: 'Transaction not found' });
    await tx.deleteOne();
    res.json({ success: true });
  } catch (err) { next(err); }
};

// ── Get all transactions for a specific user (admin) ──────────────────────────
exports.getUserTransactions = async (req, res, next) => {
  try {
    const { page = 1, limit = 25 } = req.query;
    const total = await Transaction.countDocuments({ userId: req.params.userId });
    const transactions = await Transaction.find({ userId: req.params.userId })
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit));
    const user = await User.findById(req.params.userId).select('firstName lastName email balance');
    res.json({ transactions, user, pagination: { total, page: parseInt(page), pages: Math.ceil(total / limit) } });
  } catch (err) { next(err); }
};

// ── Withdrawal method settings ─────────────────────────────────────────────────
exports.getWithdrawalSettings = async (req, res, next) => {
  try {
    const Settings = require('../models/AppSettings');
    const s = await Settings.findOne({ key: 'withdrawal_methods' });
    res.json({ settings: s?.value || null });
  } catch (err) { next(err); }
};

exports.saveWithdrawalSettings = async (req, res, next) => {
  try {
    const Settings = require('../models/AppSettings');
    const { methods } = req.body;
    await Settings.findOneAndUpdate(
      { key: 'withdrawal_methods' },
      { key: 'withdrawal_methods', value: methods, updatedAt: new Date() },
      { upsert: true, new: true }
    );
    res.json({ success: true });
  } catch (err) { next(err); }
};

// ── Upload user profile picture via ImageKit ───────────────────────────────────
exports.uploadUserPhoto = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No image file provided. Please attach an image.' });
    }

    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const { uploadToImageKit } = require('../utils/imagekit');

    const ext      = req.file.originalname.split('.').pop() || 'jpg';
    const fileName = `avatar_${user._id}_${Date.now()}.${ext}`;

    // Upload buffer directly to ImageKit — nothing saved locally
    const result = await uploadToImageKit(req.file.buffer, fileName, '/nexabank/avatars');

    // Save the CDN URL (and optionally fileId for future deletion)
    user.profilePicture        = result.url;
    user.profilePictureFileId  = result.fileId;   // stored so we can delete old one later
    await user.save({ validateBeforeSave: false });

    res.json({
      user:        user.toPublicJSON(),
      profilePicture: result.url,
      fileId:         result.fileId,
    });
  } catch (err) {
    // Give a clear message if ImageKit isn't configured yet
    if (err.message && err.message.includes('ImageKit environment')) {
      return res.status(500).json({ error: err.message });
    }
    next(err);
  }
};

// ── Delete user profile picture ────────────────────────────────────────────────
exports.deleteUserPhoto = async (req, res, next) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (user.profilePictureFileId) {
      const { deleteFromImageKit } = require('../utils/imagekit');
      await deleteFromImageKit(user.profilePictureFileId);
    }

    user.profilePicture       = null;
    user.profilePictureFileId = null;
    await user.save({ validateBeforeSave: false });

    res.json({ user: user.toPublicJSON() });
  } catch (err) { next(err); }
};

// ── Generic image upload to ImageKit ─────────────────────────────────────────
// Used for QR codes, payment method images, any admin-uploaded asset
exports.uploadImage = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No image file provided.' });
    }

    const { uploadToImageKit } = require('../utils/imagekit');

    // folder query param lets caller specify: /nexabank/qrcodes, /nexabank/avatars, etc.
    const folder   = req.query.folder || '/nexabank/uploads';
    const ext      = (req.file.originalname.split('.').pop() || 'jpg').toLowerCase();
    const prefix   = req.query.prefix || 'img';
    const fileName = `${prefix}_${Date.now()}.${ext}`;

    const result = await uploadToImageKit(req.file.buffer, fileName, folder);

    res.json({
      url:    result.url,
      fileId: result.fileId,
      name:   result.name,
    });
  } catch (err) {
    if (err.message && err.message.includes('ImageKit environment')) {
      return res.status(500).json({ error: err.message });
    }
    next(err);
  }
};

// ── Admin Manage Wealth (linkedAccounts, cryptoAssets, treasuryAssets, investments, trust) ───────────────────────────
exports.updateUserWealth = async (req, res, next) => {
  try {
    const { type, action, assetId, data } = req.body;
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (type === 'trust') {
      user.trust = {
        enabled: data.enabled ?? false,
        name: data.name || '',
        balance: parseFloat(data.balance) || 0,
        type: data.type || '',
        trustee: data.trustee || '',
        beneficiary: data.beneficiary || '',
        established: data.established ? new Date(data.established) : null,
        notes: data.notes || ''
      };
    } else if (type === 'linked-accounts') {
      if (action === 'delete') {
        user.linkedAccounts = user.linkedAccounts.filter(a => a._id.toString() !== assetId);
      } else if (action === 'edit') {
        const item = user.linkedAccounts.id(assetId);
        if (!item) return res.status(404).json({ error: 'Linked account not found' });
        item.platform = data.platform;
        item.label = data.label;
        item.accountId = data.accountId;
        item.balance = parseFloat(data.balance) || 0;
        item.currency = data.currency || 'USD';
        item.isDefault = !!data.isDefault;
      } else { // add
        user.linkedAccounts.push({
          platform: data.platform,
          label: data.label,
          accountId: data.accountId,
          balance: parseFloat(data.balance) || 0,
          currency: data.currency || 'USD',
          isDefault: !!data.isDefault
        });
      }
    } else if (type === 'crypto') {
      const quantity = parseFloat(data.quantity) || 0;
      const currentPrice = parseFloat(data.currentPrice) || 0;
      const valueUSD = parseFloat((quantity * currentPrice).toFixed(2));
      const avgBuyPrice = parseFloat(data.avgBuyPrice) || 0;

      if (action === 'delete') {
        user.cryptoAssets = user.cryptoAssets.filter(a => a._id.toString() !== assetId);
      } else if (action === 'edit') {
        const item = user.cryptoAssets.id(assetId);
        if (!item) return res.status(404).json({ error: 'Crypto asset not found' });
        item.coin = data.coin;
        item.symbol = data.symbol;
        item.quantity = quantity;
        item.avgBuyPrice = avgBuyPrice;
        item.currentPrice = currentPrice;
        item.valueUSD = valueUSD;
        item.walletAddress = data.walletAddress;
        item.network = data.network;
        item.acquiredAt = data.acquiredAt ? new Date(data.acquiredAt) : new Date();
      } else { // add
        user.cryptoAssets.push({
          coin: data.coin,
          symbol: data.symbol,
          quantity,
          avgBuyPrice,
          currentPrice,
          valueUSD,
          walletAddress: data.walletAddress,
          network: data.network,
          acquiredAt: data.acquiredAt ? new Date(data.acquiredAt) : new Date()
        });
      }
    } else if (type === 'treasury') {
      const quantity = parseFloat(data.quantity) || 0;
      const unitPrice = parseFloat(data.unitPrice) || 0;
      const totalValue = parseFloat((quantity * unitPrice).toFixed(2));

      if (action === 'delete') {
        user.treasuryAssets = user.treasuryAssets.filter(a => a._id.toString() !== assetId);
      } else if (action === 'edit') {
        const item = user.treasuryAssets.id(assetId);
        if (!item) return res.status(404).json({ error: 'Treasury asset not found' });
        item.category = data.category;
        item.name = data.name;
        item.description = data.description || '';
        item.quantity = quantity;
        item.unitPrice = unitPrice;
        item.totalValue = totalValue;
        item.location = data.location || '';
        item.serialNo = data.serialNo || '';
        item.notes = data.notes || '';
        item.acquiredAt = data.acquiredAt ? new Date(data.acquiredAt) : new Date();
      } else { // add
        user.treasuryAssets.push({
          category: data.category,
          name: data.name,
          description: data.description || '',
          quantity,
          unitPrice,
          totalValue,
          location: data.location || '',
          serialNo: data.serialNo || '',
          notes: data.notes || '',
          acquiredAt: data.acquiredAt ? new Date(data.acquiredAt) : new Date()
        });
      }
    } else if (type === 'investments') {
      const amount = parseFloat(data.amount) || 0;
      const currentValue = parseFloat(data.currentValue) || 0;
      const returnPct = data.returnPct !== undefined ? parseFloat(data.returnPct) : (amount > 0 ? parseFloat((((currentValue - amount) / amount) * 100).toFixed(2)) : 0);

      if (action === 'delete') {
        user.investments = user.investments.filter(a => a._id.toString() !== assetId);
      } else if (action === 'edit') {
        const item = user.investments.id(assetId);
        if (!item) return res.status(404).json({ error: 'Investment not found' });
        item.name = data.name;
        item.type = data.type;
        item.ticker = data.ticker || null;
        item.amount = amount;
        item.currentValue = currentValue;
        item.returnPct = returnPct;
        item.startDate = data.startDate ? new Date(data.startDate) : new Date();
        item.status = data.status || 'active';
        item.notes = data.notes || '';
        item.broker = data.broker || '';
      } else { // add
        user.investments.push({
          name: data.name,
          type: data.type,
          ticker: data.ticker || null,
          amount,
          currentValue,
          returnPct,
          startDate: data.startDate ? new Date(data.startDate) : new Date(),
          status: data.status || 'active',
          notes: data.notes || '',
          broker: data.broker || ''
        });
      }
    } else {
      return res.status(400).json({ error: 'Invalid wealth type' });
    }

    await user.save({ validateBeforeSave: false });

    // Create Notification
    const labelType = type.replace('-', ' ');
    await Notification.create({
      userId: user._id,
      title: 'Portfolio Updated',
      message: `Your ${labelType} details have been updated by an administrator.`,
      type: 'system',
      priority: 'medium'
    });

    res.json({ user: user.toPublicJSON() });
  } catch (err) {
    next(err);
  }
};

exports.updateUserCard = async (req, res, next) => {
  try {
    const { cardStatus, cardNumber, cardExpiry, cvv } = req.body;
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (cardStatus) user.cardStatus = cardStatus;
    
    if (cardStatus === 'Active') {
      if (cardNumber && cardExpiry && cvv) {
        user.cardNumber = cardNumber;
        user.cardExpiry = cardExpiry;
        user.cvv = cvv;
      } else if (!user.cardNumber) {
        // Auto-generate securely
        const generateNumber = (prefix) => {
          let num = prefix;
          for (let i = 0; i < 16 - prefix.length; i++) num += Math.floor(Math.random() * 10);
          return num;
        };
        const prefix = user.cardType === 'Visa' ? '4111' : '5500';
        user.cardNumber = generateNumber(prefix);
        
        // Next year, same month
        const now = new Date();
        const mm = String(now.getMonth() + 1).padStart(2, '0');
        const yy = String(now.getFullYear() + 3).slice(-2);
        user.cardExpiry = `${mm}/${yy}`;
        
        user.cvv = String(Math.floor(100 + Math.random() * 900));
      }
      user.cardNumberMasked = '**** **** **** ' + (user.cardNumber ? user.cardNumber.slice(-4) : 'XXXX');
    }

    await user.save({ validateBeforeSave: false });

    await Notification.create({
      userId: user._id,
      title: 'Debit Card Status Updated',
      message: `Your debit card request is now ${user.cardStatus}.`,
      type: 'system',
      priority: 'high'
    });

    res.json({ user: user.toPublicJSON() });
  } catch (err) {
    next(err);
  }
};
