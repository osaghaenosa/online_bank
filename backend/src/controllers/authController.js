const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Notification = require('../models/Notification');
const { validationResult } = require('express-validator');
const { sendEmail } = require('../utils/email');

const RESET_TTL_MS = 15 * 60 * 1000;        // 15 minutes
const RESET_COOLDOWN_MS = 30 * 1000;        // 30 seconds between resend emails
const MAX_OTP_ATTEMPTS = 5;

const signToken = (id) => jwt.sign({ id }, process.env.JWT_SECRET, {
  expiresIn: process.env.JWT_EXPIRES_IN || '30d'
});

function hashSecret(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function hashResetCode(userId, code) {
  return crypto
    .createHash('sha256')
    .update(`${String(userId)}:${String(code)}:${process.env.JWT_SECRET || 'brb'}`)
    .digest('hex');
}

function safeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

function maskEmail(email) {
  const parts = String(email || '').split('@');
  if (parts.length !== 2) return '***';
  const [local, domain] = parts;
  if (local.length <= 2) return `${local[0] || '*'}***@${domain}`;
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}

function resolveFrontendBaseUrl(req) {
  const fallback = (process.env.FRONTEND_URL || 'https://www.theblueridges.com').replace(/\/+$/, '');
  const origin = String(req.headers.origin || '').trim().replace(/\/+$/, '');
  if (!origin) return fallback;

  const trustedOrigins = new Set(
    [
      'http://localhost:3000',
      'http://localhost:3001',
      'https://www.theblueridges.com',
      'https://theblueridges.com',
      'https://www.nexabanking.com',
      process.env.FRONTEND_URL ? process.env.FRONTEND_URL.replace(/\/+$/, '') : '',
    ].filter(Boolean)
  );

  if (trustedOrigins.has(origin) || /^https:\/\/[a-z0-9-]+\.(vercel|up\.railway)\.app$/i.test(origin)) {
    return origin;
  }
  return fallback;
}

exports.register = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const {
      firstName, lastName, email, password, phone, country, location, address,
      accountType = 'personal', companyName = '', registrationNumber = '', businessType = ''
    } = req.body;

    const isBusiness = accountType === 'business';
    if (isBusiness && !String(companyName).trim()) {
      return res.status(400).json({ error: 'Company / Business name is required for a business account' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const existing = await User.findOne({ email: normalizedEmail });
    if (existing) return res.status(400).json({ error: 'Email already registered' });

    const resolvedLocation = location || address?.city || '';
    const resolvedCountry = country || address?.country || '';
    const user = new User({
      firstName, lastName, email: normalizedEmail, password, phone,
      location: resolvedLocation,
      address: { ...(address || {}), city: resolvedLocation, country: resolvedCountry },
      balance: 0.00,
      accountType: isBusiness ? 'business' : 'personal',
      kyc: 'Not Started',
      ...(isBusiness ? {
        transfersEnabled: false,
        withdrawalsEnabled: false,
        transfersBlockReason: 'Business compliance verification required before outbound transfers are enabled. Your account can receive funds only.',
        withdrawalsBlockReason: 'Business compliance verification required before withdrawals are enabled. Your account can receive funds only.',
        businessDetails: {
          companyName: String(companyName).trim(),
          registrationNumber: String(registrationNumber || '').trim(),
          businessType: String(businessType || '').trim(),
          complianceStatus: 'Not Started',
        },
      } : {}),
    });
    await user.save();

    // Welcome notification
    await Notification.create({
      userId: user._id,
      title: isBusiness ? 'Business Account Created — Compliance Required' : 'Welcome to Blue Ridge Bank!',
      message: isBusiness
        ? `Welcome ${String(companyName).trim()}! Your business account can currently receive funds only. Complete your Business Compliance verification to activate outbound transfers and withdrawals.`
        : `Hi ${firstName}! Your account has been created. Complete KYC verification to unlock all features.`,
      type: 'system',
      priority: 'high'
    });

    const token = signToken(user._id);
    res.status(201).json({ token, user: user.toPublicJSON() });
  } catch (err) { next(err); }
};

exports.login = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

    const normalizedEmail = String(email).trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail }).select('+password');
    if (!user || !(await user.comparePassword(password))) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    if (user.status === 'suspended') return res.status(403).json({ error: 'Account suspended. Contact support.' });

    await User.updateOne({ _id: user._id }, { $set: { lastLogin: new Date() } });

    const token = signToken(user._id);
    res.json({ token, user: user.toPublicJSON() });
  } catch (err) { next(err); }
};

exports.getMe = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    res.json({ user: user.toPublicJSON() });
  } catch (err) { next(err); }
};

exports.updateProfile = async (req, res, next) => {
  try {
    const { firstName, lastName, phone, address, country, location, notifications, savingsGoal } = req.body;
    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (firstName !== undefined) user.firstName = firstName;
    if (lastName !== undefined) user.lastName = lastName;
    if (phone !== undefined) user.phone = phone;
    if (notifications !== undefined) user.notifications = notifications;
    if (savingsGoal !== undefined) user.savingsGoal = savingsGoal;

    if (address || country !== undefined || location !== undefined) {
      const nextAddress = { ...(user.address?.toObject?.() || user.address || {}), ...(address || {}) };
      if (location !== undefined) {
        user.location = location;
        nextAddress.city = location;
      } else if (address?.city !== undefined) {
        user.location = address.city;
      }
      if (country !== undefined) nextAddress.country = country;
      user.address = nextAddress;
    }

    await user.save();
    res.json({ user: user.toPublicJSON() });
  } catch (err) { next(err); }
};

exports.changePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 128) {
      return res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
    }
    const user = await User.findById(req.user._id).select('+password');
    if (!(await user.comparePassword(currentPassword))) {
      return res.status(401).json({ error: 'Current password incorrect' });
    }
    user.password = newPassword;
    user.passwordChangedAt = new Date();
    await user.save();
    res.json({ message: 'Password updated successfully' });
  } catch (err) { next(err); }
};

// POST /api/auth/forgot-password
exports.forgotPassword = async (req, res, next) => {
  try {
    const normalizedEmail = String(req.body?.email || '').trim().toLowerCase();
    if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    const genericMessage =
      'If an account exists for that email address, we have sent a password reset link and 6-digit verification code. Both expire in 15 minutes.';

    const user = await User.findOne({ email: normalizedEmail }).select('+resetPasswordSentAt');
    if (!user || user.status === 'suspended') {
      return res.json({ message: genericMessage });
    }

    if (user.resetPasswordSentAt) {
      const elapsedMs = Date.now() - new Date(user.resetPasswordSentAt).getTime();
      if (elapsedMs < RESET_COOLDOWN_MS) {
        const retryAfterSeconds = Math.ceil((RESET_COOLDOWN_MS - elapsedMs) / 1000);
        return res.status(429).json({
          error: `A reset email was just sent. Please wait ${retryAfterSeconds}s before requesting another.`,
          retryAfterSeconds,
        });
      }
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const otpCode = String(crypto.randomInt(100000, 1000000));
    const expiresAt = new Date(Date.now() + RESET_TTL_MS);
    const now = new Date();

    await User.updateOne(
      { _id: user._id },
      {
        $set: {
          resetPasswordTokenHash: hashSecret(rawToken),
          resetPasswordCodeHash: hashResetCode(user._id, otpCode),
          resetPasswordExpires: expiresAt,
          resetPasswordAttempts: 0,
          resetPasswordSentAt: now,
        },
      }
    );

    const baseUrl = resolveFrontendBaseUrl(req);
    const resetUrl = `${baseUrl}/auth/reset-password?token=${rawToken}`;

    try {
      await sendEmail({
        to: user.email,
        recipientName: user.firstName,
        type: 'security',
        subject: 'Reset Your Blue Ridge Bank Password',
        highlightCode: otpCode,
        highlightCodeLabel: '6-DIGIT VERIFICATION CODE',
        ctaUrl: resetUrl,
        ctaLabel: 'Reset Password &rarr;',
        ctaHint: 'Click below to choose a new password securely (expires in 15 minutes):',
        bodyHTML:
          'We received a request to reset the password for your Blue Ridge Bank account.\n\n' +
          'You can either click the <strong>Reset Password</strong> button below or enter the 6-digit verification code shown below on the password reset page.\n\n' +
          'If you did not request a password reset, you can safely ignore this message — your account password remains unchanged.',
        bodyText:
          'We received a request to reset the password for your Blue Ridge Bank account.\n\n' +
          'You can either open the reset link below or enter the 6-digit verification code on the password reset page.\n\n' +
          'If you did not request this, you can safely ignore this email.',
      });
    } catch (emailErr) {
      await User.updateOne(
        { _id: user._id },
        {
          $unset: {
            resetPasswordTokenHash: 1,
            resetPasswordCodeHash: 1,
            resetPasswordExpires: 1,
            resetPasswordAttempts: 1,
            resetPasswordSentAt: 1,
          },
        }
      );
      console.error('Forgot password email send failed:', emailErr.message);
      return res.status(503).json({
        error: 'We could not deliver the reset email right now. Please try again shortly or contact support@theblueridges.com.',
      });
    }

    res.json({ message: genericMessage });
  } catch (err) {
    next(err);
  }
};

// GET /api/auth/reset-password/verify?token=...
exports.verifyResetToken = async (req, res, next) => {
  try {
    const token = String(req.query?.token || '').trim();
    if (!token || !/^[a-f0-9]{64}$/i.test(token)) {
      return res.status(400).json({
        valid: false,
        error: 'This password reset link is invalid or has expired.',
      });
    }

    const user = await User.findOne({
      resetPasswordTokenHash: hashSecret(token),
      resetPasswordExpires: { $gt: new Date() },
    }).select('email status resetPasswordExpires');

    if (!user || user.status === 'suspended') {
      return res.status(400).json({
        valid: false,
        error: 'This password reset link is invalid or has expired.',
      });
    }

    res.json({
      valid: true,
      email: maskEmail(user.email),
      expiresAt: user.resetPasswordExpires,
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/reset-password
exports.resetPassword = async (req, res, next) => {
  try {
    const { token, email, code, password } = req.body || {};

    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      return res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
    }

    let user = null;

    if (token !== undefined && String(token).trim()) {
      const cleanToken = String(token).trim();
      if (!/^[a-f0-9]{64}$/i.test(cleanToken)) {
        return res.status(400).json({
          error: 'This password reset link is invalid or has expired. Please request a new one.',
        });
      }

      user = await User.findOne({
        resetPasswordTokenHash: hashSecret(cleanToken),
        resetPasswordExpires: { $gt: new Date() },
      }).select('firstName lastName email status +resetPasswordTokenHash +resetPasswordExpires');

      if (!user) {
        return res.status(400).json({
          error: 'This password reset link is invalid or has expired. Please request a new one.',
        });
      }
    } else if (email !== undefined && code !== undefined) {
      const normalizedEmail = String(email).trim().toLowerCase();
      const cleanCode = String(code).replace(/\s+/g, '');

      if (!normalizedEmail || !/^\d{6}$/.test(cleanCode)) {
        return res.status(400).json({ error: 'Please enter a valid email address and 6-digit verification code.' });
      }

      user = await User.findOne({ email: normalizedEmail }).select(
        'firstName lastName email status +resetPasswordCodeHash +resetPasswordExpires +resetPasswordAttempts'
      );

      if (!user || !user.resetPasswordCodeHash || !user.resetPasswordExpires || user.resetPasswordExpires <= new Date()) {
        return res.status(400).json({
          error: 'Invalid or expired verification code. Please request a new one.',
        });
      }

      const attempts = user.resetPasswordAttempts || 0;
      if (attempts >= MAX_OTP_ATTEMPTS) {
        await User.updateOne(
          { _id: user._id },
          {
            $unset: {
              resetPasswordTokenHash: 1,
              resetPasswordCodeHash: 1,
              resetPasswordExpires: 1,
              resetPasswordAttempts: 1,
              resetPasswordSentAt: 1,
            },
          }
        );
        return res.status(429).json({
          error: 'Too many invalid code attempts. Please request a new reset code.',
        });
      }

      const expectedHash = hashResetCode(user._id, cleanCode);
      if (!safeHexEqual(expectedHash, user.resetPasswordCodeHash)) {
        const nextAttempts = attempts + 1;
        if (nextAttempts >= MAX_OTP_ATTEMPTS) {
          await User.updateOne(
            { _id: user._id },
            {
              $unset: {
                resetPasswordTokenHash: 1,
                resetPasswordCodeHash: 1,
                resetPasswordExpires: 1,
                resetPasswordAttempts: 1,
                resetPasswordSentAt: 1,
              },
            }
          );
          return res.status(429).json({
            error: 'Too many invalid code attempts. Please request a new reset code.',
          });
        }
        await User.updateOne({ _id: user._id }, { $set: { resetPasswordAttempts: nextAttempts } });
        return res.status(400).json({
          error: 'Invalid verification code. Please check your email and try again.',
        });
      }
    } else {
      return res.status(400).json({
        error: 'Provide either a valid reset token or your email and 6-digit verification code.',
      });
    }

    if (user.status === 'suspended') {
      return res.status(403).json({ error: 'Account suspended. Contact support.' });
    }

    const hashedPassword = await bcrypt.hash(password, 12);
    await User.updateOne(
      { _id: user._id },
      {
        $set: {
          password: hashedPassword,
          passwordChangedAt: new Date(),
        },
        $unset: {
          resetPasswordTokenHash: 1,
          resetPasswordCodeHash: 1,
          resetPasswordExpires: 1,
          resetPasswordAttempts: 1,
          resetPasswordSentAt: 1,
        },
      }
    );

    await Notification.create({
      userId: user._id,
      title: 'Password Successfully Reset',
      message: 'Your Blue Ridge Bank account password was reset. If you did not authorize this change, contact support@theblueridges.com immediately.',
      type: 'security',
      priority: 'high',
    });

    try {
      const loginUrl = `${resolveFrontendBaseUrl(req)}/auth/login`;
      await sendEmail({
        to: user.email,
        recipientName: user.firstName,
        type: 'security',
        subject: 'Your Blue Ridge Bank Password Was Changed',
        ctaUrl: loginUrl,
        ctaLabel: 'Sign In to Portal &rarr;',
        ctaHint: 'Your security password has been updated:',
        bodyHTML:
          'This is a confirmation that the password for your Blue Ridge Bank account was successfully updated.\n\n' +
          'If you performed this change, no further action is needed. If you did not authorize this reset, contact support@theblueridges.com immediately.',
        bodyText:
          'This confirms that your Blue Ridge Bank account password was successfully updated. If you did not authorize this change, contact support@theblueridges.com immediately.',
      });
    } catch (confirmEmailErr) {
      console.warn('Password reset confirmation email warning:', confirmEmailErr.message);
    }

    res.json({ message: 'Your password has been reset successfully. You can now sign in.' });
  } catch (err) {
    next(err);
  }
};
