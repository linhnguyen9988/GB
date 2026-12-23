'use strict';
const router = require('express').Router();
const db = require('../../configs/DBConnection');
const { requireAdmin } = require('../../middleware/jwtAuth');
const { GetUserToken } = require('../facebook/facebookService');
const { getLongLivedPageTokens, getPageTokenExpiryStatus } = require('../facebook/pageTokenService');
const streamlabsPageToken = require('../facebook/streamlabsPageToken');
router.use(requireAdmin);
router.use('/zalo-chat', require('../zalo/adminZaloChat.api'));
router.get('/bank-transactions', require('../bank/adminBankTransactions').list);
router.get('/bank-accounts', require('../bank/adminBankTransactions').accountList);
router.post('/bank-accounts', require('../bank/adminBankTransactions').addAccount);
router.delete('/bank-accounts/:id', require('../bank/adminBankTransactions').deleteAccount);
router.put('/bank-accounts/:id/default', require('../bank/adminBankTransactions').setDefault);
router.get('/bank-notify', require('../bank/adminBankTransactions').notifySettings);
router.put('/bank-notify', require('../bank/adminBankTransactions').saveNotifyAccount);
router.post('/bank-notify/key', require('../bank/adminBankTransactions').newNotifyKey);
router.get('/registration-settings', require('../account/registrationSettings').show);
router.put('/registration-settings', require('../account/registrationSettings').update);
router.get('/weight-changes', require('./adminWeightChanges').list);
router.get('/overview', require('./adminDashboardService').overview);
router.get('/report-day', require('./adminDashboardService').dayDetails);
router.use('/zalo', require('../zalo/zalo.api'));
router.get('/facebook/page-token-status', async (req, res) => {
    try {
        return res.json(await getPageTokenExpiryStatus());
    } catch (_) {
        return res.status(500).json({ message: 'Không đọc được hạn Page Token.' });
    }
});
router.post('/facebook/page-token', async (req, res) => {
    try {
        const pages = await getLongLivedPageTokens(req.body?.accessToken);
        return res.json({ success: true, pages });
    } catch (error) {
        return res.status(502).json({ success: false, message: error.message || 'Không lấy được Page Token dài hạn.' });
    }
});
router.post('/facebook/user-token', async (req, res) => {
    const result = await GetUserToken();
    if (!result.ok) return res.status(result.busy ? 409 : 502).json({ success: false, message: result.message });
    return res.json({ success: true, name: result.name });
});
router.post('/facebook/streamlabs-page-token', async (req, res) => {
    const result = await streamlabsPageToken.runOnce('manual');
    if (!result.ok) return res.status(502).json({ success: false, message: result.message });
    return res.json({ success: true, pages: result.pages, account: result.account, message: result.message });
});
router.get('/facebook/streamlabs-page-token/log', async (req, res) => {
    try {
        return res.json({ runs: await streamlabsPageToken.lastRuns(10) });
    } catch (_) {
        return res.status(500).json({ message: 'Không đọc được nhật ký lấy Page Token.' });
    }
});
router.get('/users', async (req, res) => {
    try {
        const [users] = await db.query('SELECT id, username, fullname, role FROM users ORDER BY id');
        res.json({ users });
    } catch (_) {
        res.status(500).json({ message: 'Không tải được tài khoản' });
    }
});
router.put('/users/:id/role', async (req, res) => {
    const id = Number(req.params.id),
        role = req.body.role;
    if (!Number.isSafeInteger(id) || id <= 0 || !['admin', 'staff'].includes(role))
        return res.status(400).json({ message: 'Vai trò không hợp lệ' });
    if (String(id) === String(req.user.id))
        return res.status(400).json({ message: 'Không tự thay đổi quyền của chính mình' });
    let conn;
    try {
        conn = await db.getConnection();
        await conn.beginTransaction();
        const [admins] = await conn.query("SELECT id FROM users WHERE role = 'admin' ORDER BY id FOR UPDATE");
        if (!admins.some(u => String(u.id) === String(req.user.id))) {
            await conn.rollback();
            return res.status(403).json({ message: 'Quyền admin đã bị thu hồi' });
        }
        const [r] = await conn.query('UPDATE users SET role = ?, auth_version = auth_version + 1 WHERE id = ?', [
            role,
            id
        ]);
        await conn.commit();
        return res.status(r.affectedRows ? 200 : 404).json({ success: !!r.affectedRows });
    } catch (_) {
        if (conn) await conn.rollback();
        return res.status(500).json({ message: 'Không cập nhật được quyền' });
    } finally {
        if (conn) conn.release();
    }
});
module.exports = router;
