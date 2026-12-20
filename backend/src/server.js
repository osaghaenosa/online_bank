const express  = require('express');
const http     = require('http');
const { Server } = require('socket.io');
const mongoose = require('mongoose');
const cors     = require('cors');
const rateLimit = require('express-rate-limit');
require('dotenv').config();

const authRoutes        = require('./routes/auth');
const userRoutes        = require('./routes/users');
const transactionRoutes = require('./routes/transactions');
const adminRoutes       = require('./routes/admin');
const receiptRoutes     = require('./routes/receipts');
const chatRoutes        = require('./routes/chat');
const emailRoutes       = require('./routes/email');
const publicApiRoutes   = require('./routes/publicApi');
const { sendError }   = require('./middleware/apiKeyAuth');

const ChatMessage = require('./models/ChatMessage');
const User        = require('./models/User');
const jwt         = require('jsonwebtoken');

const app    = express();
const server = http.createServer(app);

const allowedOrigins = [
  'http://localhost:3000',
  'http://localhost:3001',
  'https://www.theblueridges.com',
  'https://theblueridges.com',
  'https://www.nexabanking.com',
  process.env.FRONTEND_URL,
].filter(Boolean);

app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) return callback(null, true);
    if (/https:\/\/.*\.vercel\.app$/.test(origin)) return callback(null, true);
    callback(new Error('CORS blocked: ' + origin));
  },
  credentials: true,
  methods: ['GET','POST','PUT','PATCH','DELETE','OPTIONS'],
  allowedHeaders: ['Content-Type','Authorization','X-API-Key','Idempotency-Key','X-Account-Pin'],
  exposedHeaders: [
    'X-Request-Id',
    'X-RateLimit-Limit',
    'X-RateLimit-Remaining',
    'X-RateLimit-Reset',
    'X-Idempotency-Replayed',
  ],
}));

// ── Socket.io ──────────────────────────────────────────────────────────────────
const io = new Server(server, {
  cors: { origin: allowedOrigins, methods: ['GET','POST'], credentials: true },
  transports: ['websocket','polling'],
});

io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token ||
                  (socket.handshake.headers?.authorization || '').replace('Bearer ','');
    if (!token) return next(new Error('No token'));
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id || decoded._id).select('firstName lastName role email');
    if (!user) return next(new Error('User not found'));
    socket.user = user;
    next();
  } catch(e) { next(new Error('Invalid token')); }
});

const onlineUsers = new Map();

io.on('connection', (socket) => {
  const uid  = socket.user._id.toString();
  const role = socket.user.role;
  const name = socket.user.firstName + ' ' + socket.user.lastName;

  if (!onlineUsers.has(uid)) onlineUsers.set(uid, new Set());
  onlineUsers.get(uid).add(socket.id);

  socket.join(uid);
  if (role === 'admin') {
    socket.join('admin_room');
  }

  io.emit('user_online', { userId: uid, online: true });

  socket.on('user_message', async ({ message }) => {
    const clean = typeof message === 'string' ? message.trim().slice(0, 2000) : '';
    if (!clean || role !== 'user') return;
    try {
      const msg = await ChatMessage.create({
        roomId: uid, senderId: socket.user._id,
        senderRole: 'user', senderName: name, message: clean,
      });
      io.to(uid).emit('new_message', msg);
      io.to('admin_room').emit('new_message', msg);
    } catch(e) { console.error('Chat error:', e.message); }
  });

  socket.on('admin_message', async ({ toUserId, message }) => {
    const clean = typeof message === 'string' ? message.trim().slice(0, 2000) : '';
    if (!clean || role !== 'admin') return;
    try {
      const msg = await ChatMessage.create({
        roomId: toUserId, senderId: socket.user._id,
        senderRole: 'admin', senderName: name, message: clean,
      });
      io.to(toUserId).emit('new_message', msg);
      io.to('admin_room').emit('new_message', msg);
    } catch(e) { console.error('Chat error:', e.message); }
  });

  socket.on('typing', ({ toUserId, isTyping }) => {
    if (role === 'admin' && toUserId) {
      io.to(toUserId).emit('typing', { fromAdmin: true, isTyping });
    } else if (role === 'user') {
      io.to('admin_room').emit('typing', { fromUserId: uid, fromName: name, isTyping });
    }
  });

  socket.on('disconnect', () => {
    const s = onlineUsers.get(uid);
    if (s) { s.delete(socket.id); if (!s.size) { onlineUsers.delete(uid); io.emit('user_online', { userId: uid, online: false }); } }
  });
});

app.set('io', io);

// Strict limiter for auth endpoints only (prevents brute force)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30,                   // 30 login attempts per window
  message: { error: 'Too many login attempts. Please try again in 15 minutes.' },
  skipSuccessfulRequests: true,
});

// Rate limiter for forgotten/reset password endpoints
const passwordResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 15,
  message: { error: 'Too many password reset requests. Please try again in 15 minutes.' },
});

// Generous limiter for all other API routes
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1000,                 // 1000 requests per window — plenty for normal use
  message: { error: 'Too many requests. Please slow down.' },
  skip: (req) => req.originalUrl.startsWith('/api/v1'),
});

app.use('/api/auth/login',           authLimiter);
app.use('/api/auth/register',        authLimiter);
app.use('/api/auth/forgot-password', passwordResetLimiter);
app.use('/api/auth/reset-password',  passwordResetLimiter);
app.use('/api/',                     apiLimiter);
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use('/uploads', express.static('uploads'));

app.use('/api/v1',           publicApiRoutes);
app.use('/api/auth',         authRoutes);
app.use('/api/users',        userRoutes);
app.use('/api/transactions', transactionRoutes);
app.use('/api/admin',        adminRoutes);
app.use('/api/receipts',     receiptRoutes);
app.use('/api/chat',         chatRoutes);
app.use('/api/email',        emailRoutes);
app.use('/api/settings',     require('./routes/settings'));

app.get('/api/health', (req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));

app.use((err, req, res, next) => {
  console.error(err.stack);
  if (req.originalUrl.startsWith('/api/v1')) {
    return sendError(res, err.status || 500, err.code || 'INTERNAL_ERROR', err.message || 'Internal server error');
  }
  res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

mongoose.connect(process.env.MONGODB_URI)
  .then(async () => {
    console.log('Connected to MongoDB');
    // Upgrade legacy default transferLimit ($1M or unset) to $100B without overwriting custom limits
    try {
      await User.updateMany(
        { $or: [{ transferLimit: { $exists: false } }, { transferLimit: null }, { transferLimit: 1000000 }] },
        { $set: { transferLimit: 100000000000 } }
      );
    } catch (syncErr) {
      console.error('Transfer limit sync warning:', syncErr.message);
    }
    // Start background price updater
    const { startPriceUpdater } = require('./utils/assetPricer');
    startPriceUpdater();
    
    const PORT = process.env.PORT || 5000;
    server.listen(PORT, () => console.log('NexaBank API + Socket.io on port ' + PORT));
  })
  .catch(err => { console.error('MongoDB error:', err); process.exit(1); });

module.exports = { app, server, io };
