const mongoose = require('mongoose');
const Transaction = require('../models/Transaction');
const User = require('../models/User');
const Notification = require('../models/Notification');
const { generateReceiptPDF } = require('../utils/receiptGenerator');
const { sendEmail } = require('../utils/email');

const bcrypt = require('bcryptjs');

const fmtUSD = (n) => '$' + Number(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

async function sendTransactionEmail(options) {
  try {
    const result = await sendEmail(options);
    return { sent: true, messageId: result.messageId };
  } catch (error) {
    console.error('Transaction email failed:', error.message);
    return { sent: false, error: error.message };
  }
}

// Helper to verify PIN, TTN, KYC, and Tokens
async function verifyTransactionSecurity(req, user) {
  const { pin, trackTokenNumber } = req.body;
  if (!pin) return { error: 'Transaction PIN is required' };
  if (!trackTokenNumber) return { error: 'Track Token Number is required' };
  
  if (user.kyc !== 'Verified') return { error: 'KYC must be verified before performing transactions' };
  if (!user.pin) return { error: 'Please set up your transaction PIN first' };
  
  const isMatch = await bcrypt.compare(pin, user.pin);
  if (!isMatch) return { error: 'Invalid transaction PIN' };
  
  if (user.trackTokenNumber !== trackTokenNumber) return { error: 'Invalid Track Token Number' };
  
  if (user.tokenBalance < 10) return { error: 'Insufficient tokens. 10 tokens are required per transaction.' };
  
  return { success: true };
}
exports.deposit = async (req, res, next) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const { amount, method, description, note, cryptoDetails } = req.body;
    const numAmount = parseFloat(amount);
    if (!numAmount || numAmount <= 0) return res.status(400).json({ error: 'Invalid amount' });
    if (numAmount > 50000) return res.status(400).json({ error: 'Maximum single deposit is $50,000' });

    let fee = 0;
    if (method === 'card') fee = parseFloat((numAmount * 0.025).toFixed(2));
    if (method === 'wire') fee = 15;
    if (method && method.startsWith('crypto')) fee = 2.50;

    const user = await User.findById(req.user._id).session(session);
    
    const securityCheck = await verifyTransactionSecurity(req, user);
    if (securityCheck.error) {
      await session.abortTransaction();
      return res.status(400).json({ error: securityCheck.error });
    }
    
    const newBalance = parseFloat((user.balance + numAmount).toFixed(2));

    const tx = new Transaction({
      userId: req.user._id, type: 'credit', category: 'deposit',
      method: method || 'bank_transfer', amount: numAmount, fee,
      description: description || `${getMethodLabel(method)} Deposit`,
      note: note || '', status: 'completed', balanceAfter: newBalance,
      ...(cryptoDetails && {
        cryptoCoin: cryptoDetails.coin, cryptoAmount: cryptoDetails.coinAmount,
        cryptoNetwork: cryptoDetails.network, walletAddress: cryptoDetails.walletAddress
      })
    });
    await tx.save({ session });
    user.balance = newBalance;
    user.tokenBalance -= 10;
    await user.save({ session });
    await session.commitTransaction();

    try {
      const receipt = await generateReceiptPDF(tx, user);
      tx.receiptGenerated = true; tx.receiptUrl = receipt.url;
      await tx.save();
    } catch(e) { console.error('Receipt gen failed:', e.message); }

    await Notification.create({
      userId: user._id, title: 'Deposit Confirmed',
      message: `Your deposit of ${fmtUSD(numAmount)} via ${getMethodLabel(method)} has been processed. New balance: ${fmtUSD(newBalance)}`,
      type: 'transaction', priority: 'medium'
    });

    const email = await sendTransactionEmail({
      to: user.email,
      subject: 'Deposit Confirmed',
      recipientName: user.firstName,
      type: 'credit',
      amount: numAmount,
      bodyHTML: `<p>Your deposit of <strong>${fmtUSD(numAmount)}</strong> via ${getMethodLabel(method)} has been processed.</p><p>Your new balance is <strong>${fmtUSD(newBalance)}</strong>.</p>`,
      bodyText: `Your deposit of ${fmtUSD(numAmount)} via ${getMethodLabel(method)} has been processed. New balance: ${fmtUSD(newBalance)}`,
    });

    res.status(201).json({ transaction: tx, newBalance, receiptUrl: tx.receiptUrl, email });
  } catch (err) { await session.abortTransaction(); next(err); }
  finally { session.endSession(); }
};

// ── Withdraw — creates PENDING, does NOT deduct balance yet ───────────────────
exports.withdraw = async (req, res, next) => {
  try {
    // Check if withdrawals are enabled for this user
    const userCheck = await User.findById(req.user._id);
    if (!userCheck.withdrawalsEnabled) {
      return res.status(403).json({
        error: 'Withdrawals are currently blocked on this account.',
        reason: userCheck.withdrawalsBlockReason || 'Contact support for assistance.',
        blocked: true,
        requirements: userCheck.withdrawalRequirements || []
      });
    }

    const { amount, method, description, note, bankDetails, cardDetails, cryptoDetails } = req.body;
    const numAmount = parseFloat(amount);
    if (!numAmount || numAmount <= 0) return res.status(400).json({ error: 'Invalid amount' });
    const limit = userCheck.withdrawalLimit || 10000;
    if (numAmount > limit) return res.status(400).json({ error: `Maximum single withdrawal is $${limit.toLocaleString()}` });

    let fee = 0;
    if (method === 'wire') fee = 25;
    if (method === 'card') fee = 1.50;
    if (method && method.startsWith('crypto')) fee = 5.00;
    const total = parseFloat((numAmount + fee).toFixed(2));

    const user = userCheck; // reuse the same document
    
    const securityCheck = await verifyTransactionSecurity(req, user);
    if (securityCheck.error) {
      return res.status(400).json({ error: securityCheck.error });
    }

    if (method === 'card') {
      if (user.cardStatus !== 'Active') {
        return res.status(400).json({ error: 'An active debit card is required for card withdrawals. Please buy and activate a card first.' });
      }
      const cardBal = user.cardBalance || 0;
      if (cardBal < total) {
        return res.status(400).json({
          error: `Insufficient card balance. Available on card: ${fmtUSD(cardBal)}, Required: ${fmtUSD(total)}. Transfer funds from your checking balance to your card first.`
        });
      }
    } else if (user.balance < total) {
      return res.status(400).json({ error: `Insufficient funds. Available: ${fmtUSD(user.balance)}, Required: ${fmtUSD(total)}` });
    }

    // ⚠️  Create PENDING transaction — balance is NOT touched yet
    const tx = new Transaction({
      userId: req.user._id, type: 'debit', category: 'withdrawal',
      method: method || 'ach', amount: numAmount, fee,
      description: description || `${getMethodLabel(method)} Withdrawal`,
      note: (note || bankDetails?.referenceMemo || '').trim(),
      status: 'pending',          // ← key: stays pending until admin approves
      balanceAfter: null,         // ← not set until approved
      ...(bankDetails && {
        recipientName: bankDetails.beneficiaryName || undefined,
        recipientAccount: bankDetails.accountNumber || undefined,
        recipientRouting: bankDetails.routingNumber || undefined,
      }),
      metadata: { bankDetails, cardDetails, cryptoDetails }
    });
    if (cryptoDetails) {
      tx.cryptoCoin    = cryptoDetails.coin;
      tx.cryptoAmount  = cryptoDetails.coinAmount;
      tx.cryptoNetwork = cryptoDetails.network;
      tx.walletAddress = cryptoDetails.walletAddress;
    }
    await tx.save();
    
    user.tokenBalance -= 10;
    await user.save({ validateBeforeSave: false });

    await Notification.create({
      userId: user._id, title: 'Withdrawal Request Submitted',
      message: `Your withdrawal request of ${fmtUSD(numAmount)} is pending admin approval. You will be notified once it is reviewed. Your balance has NOT been deducted yet.`,
      type: 'transaction', priority: 'medium'
    });

    const email = await sendTransactionEmail({
      to: user.email,
      subject: 'Withdrawal Request Submitted',
      recipientName: user.firstName,
      type: 'debit',
      amount: numAmount,
      bodyHTML: `<p>Your withdrawal request of <strong>${fmtUSD(numAmount)}</strong> via ${getMethodLabel(method)} is pending admin approval.</p>
                 <p>You will be notified once it is reviewed. Your balance has not been deducted yet.</p>`,
      bodyText: `Your withdrawal request of ${fmtUSD(numAmount)} via ${getMethodLabel(method)} is pending admin approval.`
    });

    res.status(201).json({
      transaction: tx,
      pending: true,
      message: 'Withdrawal submitted for admin approval. Your balance will be deducted only upon approval.',
      currentBalance: user.balance,
      email,
    });
  } catch (err) { next(err); }
};

// ── Transfer ──────────────────────────────────────────────────────────────────
exports.transfer = async (req, res, next) => {
  try {
    const userCheck = await User.findById(req.user._id);
    if (!userCheck.transfersEnabled) {
      return res.status(403).json({
        error: 'Transfers are currently pending review on this account.',
        reason: userCheck.transfersBlockReason || 'Your transfer capability is under review. Contact support.',
        blocked: true,
        requirements: userCheck.transferRequirements || []
      });
    }
  } catch(e) { return next(e); }

  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const { amount, recipientEmail, recipientAccountNumber, description, note, method, bankDetails } = req.body;
    const numAmount = parseFloat(amount);
    if (!numAmount || numAmount <= 0) {
      await session.abortTransaction();
      return res.status(400).json({ error: 'Invalid amount' });
    }

    const sender = await User.findById(req.user._id).session(session);
    const limit = Number(sender.transferLimit) > 0 ? Number(sender.transferLimit) : 100000000000;
    if (numAmount > limit) {
      await session.abortTransaction();
      return res.status(400).json({ error: `Maximum single transfer is $${limit.toLocaleString()}` });
    }

    const isWire = method === 'wire' || method === 'bank_transfer' || !!(bankDetails && typeof bankDetails === 'object' && bankDetails.accountNumber);
    const extMethod = method === 'wire' ? 'wire' : 'bank_transfer';
    let wireDetails = null;
    if (isWire) {
      if (
        !bankDetails?.beneficiaryName?.trim() ||
        !bankDetails?.bankName?.trim() ||
        !bankDetails?.accountNumber?.trim() ||
        (extMethod === 'wire' && !bankDetails?.routingNumber?.trim())
      ) {
        await session.abortTransaction();
        return res.status(400).json({
          error: extMethod === 'wire'
            ? 'Beneficiary full legal name, bank name, ABA wire routing number, and account number are required for wire transfers.'
            : 'Recipient name, bank name, and account number are required for transfers to other banks.',
        });
      }
      wireDetails = {
        beneficiaryName: String(bankDetails.beneficiaryName || '').trim(),
        beneficiaryAddress: String(bankDetails.beneficiaryAddress || '').trim(),
        accountType: bankDetails.accountType === 'Savings' ? 'Savings' : 'Checking',
        bankName: String(bankDetails.bankName || '').trim(),
        bankAddress: String(bankDetails.bankAddress || '').trim(),
        routingNumber: String(bankDetails.routingNumber || '').trim(),
        accountNumber: String(bankDetails.accountNumber || '').trim(),
        referenceMemo: String(bankDetails.referenceMemo || note || '').trim(),
      };
    }

    const securityCheck = await verifyTransactionSecurity(req, sender);
    if (securityCheck.error) {
      await session.abortTransaction();
      return res.status(400).json({ error: securityCheck.error });
    }
    
    if (sender.balance < numAmount) {
      await session.abortTransaction();
      return res.status(400).json({ error: `Insufficient funds. Available: ${fmtUSD(sender.balance)}` });
    }

    // ── Resolve recipient for Blue ridge to Blue ridge transfers ───────────
    let recipient = null;
    if (!isWire && recipientAccountNumber) {
      recipient = await User.findOne({ accountNumber: String(recipientAccountNumber).trim() }).session(session);
      if (!recipient) {
        await session.abortTransaction();
        return res.status(404).json({ error: 'Recipient Blue ridge Bank account not found' });
      }
    } else if (!isWire && recipientEmail) {
      recipient = await User.findOne({ email: recipientEmail.trim().toLowerCase() }).session(session);
    }

    if (!isWire && !recipient) {
      await session.abortTransaction();
      return res.status(400).json({ error: 'Select a valid Blue ridge Bank recipient account.' });
    }

    // ── Block self-transfers ──────────────────────────────────────────────────
    if (recipient && recipient._id.toString() === sender._id.toString()) {
      await session.abortTransaction();
      return res.status(400).json({ error: 'You cannot transfer money to your own account.' });
    }

    const senderNewBalance = parseFloat((sender.balance - numAmount).toFixed(2));
    const senderTx = new Transaction({
      userId: sender._id, type: 'debit', category: 'transfer_out',
      method: isWire ? extMethod : 'internal',
      amount: numAmount, fee: 0,
      description: description || (isWire
        ? `${extMethod === 'wire' ? 'Wire Transfer' : 'Transfer'} to ${wireDetails.beneficiaryName} (${wireDetails.bankName})`
        : `Transfer to ${recipient ? recipient.firstName + ' ' + recipient.lastName : recipientEmail}`),
      note: isWire ? wireDetails.referenceMemo : (note || ''),
      status: 'completed', balanceAfter: senderNewBalance,
      recipientId: isWire ? undefined : recipient?._id,
      recipientName: isWire
        ? wireDetails.beneficiaryName
        : (recipient ? `${recipient.firstName} ${recipient.lastName}` : undefined),
      ...(!isWire && recipient && { recipientAccount: recipient.accountNumber }),
      ...(isWire && {
        recipientAccount: wireDetails.accountNumber,
        recipientRouting: wireDetails.routingNumber || undefined,
        metadata: { bankDetails: wireDetails },
      }),
    });
    await senderTx.save({ session });
    sender.balance = senderNewBalance;
    sender.tokenBalance -= 10;
    await sender.save({ session });

    let finalRecipientBalance = null;
    if (recipient) {
      // ── Re-fetch recipient AFTER sender save to get fresh balance ─────────
      const freshRecipient = await User.findById(recipient._id).session(session);
      const recipientNewBalance = parseFloat((freshRecipient.balance + numAmount).toFixed(2));
      finalRecipientBalance = recipientNewBalance;
      const recipientTx = new Transaction({
        userId: freshRecipient._id, type: 'credit', category: 'transfer_in',
        method: 'internal', amount: numAmount, fee: 0,
        description: `Transfer from ${sender.firstName} ${sender.lastName}`,
        note: note || '', status: 'completed', balanceAfter: recipientNewBalance,
        recipientId: sender._id, recipientName: `${sender.firstName} ${sender.lastName}`
      });
      await recipientTx.save({ session });
      freshRecipient.balance = recipientNewBalance;
      await freshRecipient.save({ session });
    }

    await session.commitTransaction();

    try {
      const receipt = await generateReceiptPDF(senderTx, sender);
      senderTx.receiptGenerated = true; senderTx.receiptUrl = receipt.url;
      await senderTx.save();
    } catch(e) { console.error('Receipt gen failed:', e.message); }

    const targetDisplay = isWire
      ? `${wireDetails.beneficiaryName} (${wireDetails.bankName})`
      : (senderTx.recipientName || recipientEmail);

    const notifs = [
      { userId: sender._id, title: (isWire && extMethod === 'wire') ? 'Wire Transfer Sent' : 'Transfer Sent',
        message: `You sent ${fmtUSD(numAmount)} to ${targetDisplay}. New balance: ${fmtUSD(senderNewBalance)}`,
        type: 'transaction' },
    ];
    if (recipient) {
      notifs.push({ userId: recipient._id, title: 'Money Received',
        message: `You received ${fmtUSD(numAmount)} from ${sender.firstName} ${sender.lastName}`,
        type: 'transaction' });
    }
    await Notification.create(notifs);

    const emails = await Promise.all([
      sendTransactionEmail({
      to: sender.email,
      subject: (isWire && extMethod === 'wire') ? 'Wire Transfer Successful' : 'Transfer Successful',
      recipientName: sender.firstName,
      type: 'debit',
      amount: numAmount,
      bodyHTML: `<p>You have successfully sent <strong>${fmtUSD(numAmount)}</strong> to ${targetDisplay}.</p>
                 <p>Your new balance is <strong>${fmtUSD(senderNewBalance)}</strong>.</p>`,
      bodyText: `You have successfully sent ${fmtUSD(numAmount)} to ${targetDisplay}. New balance: ${fmtUSD(senderNewBalance)}`
      }),
      ...(recipient ? [sendTransactionEmail({
        to: recipient.email,
        subject: 'Money Received',
        recipientName: recipient.firstName,
        type: 'credit',
        amount: numAmount,
        bodyHTML: `<p>You have received <strong>${fmtUSD(numAmount)}</strong> from ${sender.firstName} ${sender.lastName}.</p><p>Your new balance is <strong>${fmtUSD(finalRecipientBalance)}</strong>.</p>`,
        bodyText: `You have received ${fmtUSD(numAmount)} from ${sender.firstName} ${sender.lastName}. New balance: ${fmtUSD(finalRecipientBalance)}`,
      })] : []),
    ]);

    res.status(201).json({
      transaction: senderTx, newBalance: senderNewBalance,
      recipientFound: !!recipient, receiptUrl: senderTx.receiptUrl, emails
    });
  } catch (err) { await session.abortTransaction(); next(err); }
  finally { session.endSession(); }
};

// ── Get Transactions ──────────────────────────────────────────────────────────
exports.getTransactions = async (req, res, next) => {
  try {
    const { page = 1, limit = 10, status, category, type, search, startDate, endDate } = req.query;
    const query = { userId: req.user._id };
    if (status && status !== 'all') query.status = status;
    if (category && category !== 'all') query.category = category;
    if (type && type !== 'all') query.type = type;
    if (startDate || endDate) {
      query.createdAt = {};
      if (startDate) query.createdAt.$gte = new Date(startDate);
      if (endDate)   query.createdAt.$lte = new Date(endDate);
    }
    if (search) query.$or = [
      { description: { $regex: search, $options: 'i' } },
      { transactionId: { $regex: search, $options: 'i' } }
    ];
    const total = await Transaction.countDocuments(query);
    const transactions = await Transaction.find(query)
      .sort({ createdAt: -1 }).skip((page - 1) * limit).limit(parseInt(limit))
      .populate('recipientId', 'firstName lastName email');
    const stats = await Transaction.aggregate([
      { $match: { userId: req.user._id, status: 'completed' } },
      { $group: { _id: '$type', total: { $sum: '$amount' }, count: { $sum: 1 } } }
    ]);
    res.json({
      transactions,
      pagination: { page: parseInt(page), limit: parseInt(limit), total, pages: Math.ceil(total / limit) },
      stats: stats.reduce((acc, s) => ({ ...acc, [s._id]: { total: s.total, count: s.count } }), {})
    });
  } catch (err) { next(err); }
};

exports.getTransaction = async (req, res, next) => {
  try {
    const tx = await Transaction.findOne({
      $or: [{ _id: req.params.id }, { transactionId: req.params.id }],
      userId: req.user._id
    }).populate('recipientId', 'firstName lastName email');
    if (!tx) return res.status(404).json({ error: 'Transaction not found' });
    res.json({ transaction: tx });
  } catch (err) { next(err); }
};

exports.payBill = async (req, res, next) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const { amount, billType, accountNumber, description } = req.body;
    const numAmount = parseFloat(amount);
    if (!numAmount || numAmount <= 0) return res.status(400).json({ error: 'Invalid amount' });
    const user = await User.findById(req.user._id).session(session);
    if (user.accountType === 'business' && user.businessDetails?.complianceStatus !== 'Verified' && !user.transfersEnabled) {
      await session.abortTransaction();
      return res.status(403).json({ error: 'Business compliance verification is required before outbound payments are enabled. Your account can receive funds only.' });
    }
    if (user.balance < numAmount) { await session.abortTransaction(); return res.status(400).json({ error: 'Insufficient funds' }); }
    const newBalance = parseFloat((user.balance - numAmount).toFixed(2));
    const tx = new Transaction({
      userId: user._id, type: 'debit', category: 'bill', method: 'internal',
      amount: numAmount, fee: 0, description: description || `${billType} Bill Payment`,
      note: `Account: ${accountNumber}`, status: 'completed', balanceAfter: newBalance,
      metadata: { billType, accountNumber }
    });
    await tx.save({ session }); user.balance = newBalance; await user.save({ session });
    await session.commitTransaction();
    try {
      const receipt = await generateReceiptPDF(tx, user);
      tx.receiptUrl = receipt.url; tx.receiptGenerated = true; await tx.save();
    } catch(e) {}
    const email = await sendTransactionEmail({
      to: user.email,
      subject: 'Bill Payment Processed',
      recipientName: user.firstName,
      type: 'debit',
      amount: numAmount,
      bodyHTML: `<p>Your ${billType || 'bill'} payment of <strong>${fmtUSD(numAmount)}</strong> has been processed.</p><p>Your new balance is <strong>${fmtUSD(newBalance)}</strong>.</p>`,
      bodyText: `Your ${billType || 'bill'} payment of ${fmtUSD(numAmount)} has been processed. New balance: ${fmtUSD(newBalance)}`,
    });
    res.status(201).json({ transaction: tx, newBalance, receiptUrl: tx.receiptUrl, email });
  } catch (err) { await session.abortTransaction(); next(err); }
  finally { session.endSession(); }
};

// ── Get restrictions ──────────────────────────────────────────────────────────
exports.getRestrictions = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).select(
      'transfersEnabled withdrawalsEnabled transferLimit withdrawalLimit transfersBlockReason withdrawalsBlockReason transferRequirements withdrawalRequirements'
    );
    res.json({
      transfersEnabled:    user.transfersEnabled,
      withdrawalsEnabled:  user.withdrawalsEnabled,
      transferLimit:       user.transferLimit || 100000000000,
      withdrawalLimit:     user.withdrawalLimit || 10000,
      transfersBlockReason:   user.transfersBlockReason,
      withdrawalsBlockReason: user.withdrawalsBlockReason,
      transferRequirements:   user.transferRequirements,
      withdrawalRequirements: user.withdrawalRequirements,
    });
  } catch(err) { next(err); }
};

function getMethodLabel(method) {
  const labels = {
    bank_transfer:'Bank Transfer', ach:'ACH Transfer', wire:'Wire Transfer',
    card:'Card', crypto_btc:'Bitcoin', crypto_eth:'Ethereum', crypto_usdt:'USDT',
    crypto_bnb:'BNB', crypto_sol:'Solana', paypal:'PayPal', cashapp:'Cash App',
    venmo:'Venmo', zelle:'Zelle', apple_pay:'Apple Pay', google_pay:'Google Pay', internal:'Internal'
  };
  return labels[method] || method || 'Bank Transfer';
}
