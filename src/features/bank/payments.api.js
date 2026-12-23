'use strict';
const router = require('express').Router();
const payments = require('./chatPayments');
router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store, private');
    next();
});
router.get('/account', async (req, res) => {
    try {
        const account = await require('./bankAccountStore').getDefault();
        if (!account)
            return res.status(409).json({ success: false, error: 'Chưa chọn tài khoản nhận QR mặc định trong Admin.' });
        return res.json({
            success: true,
            account: {
                id: account.id,
                bank: account.bank,
                bankName: account.bankName,
                accountNumber: account.accountNumber
            }
        });
    } catch (_) {
        return res.status(503).json({ success: false, error: 'Chưa tải được tài khoản nhận QR.' });
    }
});
router.get('/', async (req, res) => {
    if (!/^\d{1,45}$/.test(req.query.customerId || '') || !/^\d{1,45}$/.test(req.query.pageId || ''))
        return res.status(400).json({ success: false, error: 'Khách hoặc Page không hợp lệ.' });
    try {
        return res.json({
            success: true,
            requests: await payments.service().history(req.query.customerId, req.query.pageId)
        });
    } catch (e) {
        return res.status(503).json({ success: false, error: 'Chưa tải được yêu cầu thanh toán.' });
    }
});
router.post('/send-qr', async (req, res) => {
    try {
        const origin = req.get('Origin');
        if (req.get('X-Requested-With') !== 'GB-Chat' || (origin && new URL(origin).host !== req.get('Host')))
            return res.status(403).json({ success: false, error: 'Yêu cầu không hợp lệ.' });
        const result = await payments.service().sendQr(req.body || {}, req.user);
        return res.status(result.success ? 200 : result.uncertain ? 202 : 502).json(result);
    } catch (e) {
        return res
            .status(e.status || 503)
            .json({ success: false, error: e.status ? e.message : 'Chưa gửi được QR thanh toán. Vui lòng thử lại.' });
    }
});
module.exports = router;
