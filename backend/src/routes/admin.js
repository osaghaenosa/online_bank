const express  = require('express');
const router   = express.Router();
const ctrl     = require('../controllers/adminController');
const apiKeyCtrl = require('../controllers/apiKeyAdminController');
const { protect, adminOnly } = require('../middleware/auth');
const upload   = require('../middleware/upload');

// Authenticated via Bearer header or ?token= so <img>, <iframe>, and new-tab links load lazily and cache
router.get('/kyc/:userId/document/:field', ctrl.serveKycDocument);

router.use(protect, adminOnly);

// Users
router.get('/kyc',                                ctrl.getKycSubmissions);
router.get('/users',                              ctrl.getUsers);
router.get('/users/:id',                          ctrl.getUserDetail);
router.patch('/users/:id/toggle-status',          ctrl.toggleUserStatus);
router.patch('/users/:id/kyc',                    ctrl.updateUserKyc);
router.patch('/users/:id/business-compliance',    ctrl.updateBusinessCompliance);
router.patch('/users/:id/tokens',                 ctrl.updateUserTokens);
router.patch('/users/:id/card',                   ctrl.updateUserCard);
router.patch('/users/:id/name',                   ctrl.editUserName);
router.patch('/users/:id/credentials',            ctrl.editUserCredentials);
router.patch('/users/:id/transfer-access',        ctrl.setTransferAccess);
router.patch('/users/:id/transfer-limit',         ctrl.setTransferLimit);
router.patch('/users/:id/withdrawal-access',      ctrl.setWithdrawalAccess);
router.patch('/users/:id/withdrawal-limit',       ctrl.setWithdrawalLimit);
router.patch('/users/:id/fulfill-requirement',    ctrl.fulfillRequirement);
router.post('/users/:id/photo',                   upload.single('photo'), ctrl.uploadUserPhoto);
router.delete('/users/:id/photo',                 ctrl.deleteUserPhoto);
router.get('/users/:userId/transactions',         ctrl.getUserTransactions);
router.post('/users/:id/wealth',                  ctrl.updateUserWealth);


// Dashboard
router.get('/dashboard',                          ctrl.getDashboard);

// Balance
router.post('/balance-adjust',                    ctrl.adjustBalance);
router.post('/reversal',                          ctrl.addReversal);

// Transactions
router.get('/transactions',                       ctrl.getAllTransactions);
router.patch('/transactions/:id/status',          ctrl.updateTransactionStatus);
router.patch('/transactions/:id/edit',            ctrl.editTransaction);
router.delete('/transactions/:id',               ctrl.deleteTransaction);

// Notifications
router.post('/notifications/send',                ctrl.sendNotification);

// Payment method settings
router.get('/deposit-settings',                   ctrl.getDepositSettings);
router.post('/deposit-settings',                  ctrl.saveDepositSettings);
router.get('/withdrawal-settings',                ctrl.getWithdrawalSettings);
router.post('/withdrawal-settings',               ctrl.saveWithdrawalSettings);

// Generic image upload (QR codes, payment method logos, etc.)
router.post('/upload-image', upload.single('image'), ctrl.uploadImage);

// API Key management (Overall Admin)
router.get('/api-keys/meta',          apiKeyCtrl.getMeta);
router.get('/api-keys/logs/recent',   apiKeyCtrl.getRecentLogs);
router.get('/api-keys',               apiKeyCtrl.listApiKeys);
router.post('/api-keys',              apiKeyCtrl.createApiKey);
router.get('/api-keys/:id',           apiKeyCtrl.getApiKeyDetail);
router.patch('/api-keys/:id',         apiKeyCtrl.updateApiKey);
router.patch('/api-keys/:id/status',  apiKeyCtrl.setApiKeyStatus);
router.post('/api-keys/:id/rotate',   apiKeyCtrl.rotateApiKey);
router.delete('/api-keys/:id',        apiKeyCtrl.deleteApiKey);

module.exports = router;
