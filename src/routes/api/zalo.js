'use strict';

const router = require('express').Router();
const uploadTestImage = require('multer')({
    limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 4, fieldSize: 8192 }
}).single('image');
const zalo = require('../../services/zaloConnection');
const social = require('../../services/zaloSocialService');

router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method !== 'GET' && req.get('X-GB-Zalo-Action') !== '1') {
        return res.status(403).json({ message: 'Yêu cầu Zalo không hợp lệ.' });
    }
    next();
});

function route(handler) {
    return async (req, res) => {
        try {
            return await handler(req, res);
        } catch (error) {
            if (error instanceof zalo.ZaloActionError) {
                return res.status(error.status).json({ message: error.message });
            }
            if (error.code === 'ER_BAD_FIELD_ERROR' && /zalo_(can_message|message_)/.test(error.sqlMessage || error.message || '')) return res.status(503).json({ message: 'Cần chạy migration 20261120_zalo_friend_queue.sql.' });
            if (error.code === 'ER_BAD_FIELD_ERROR') {
                return res.status(503).json({ message: 'Cần chạy migration 20261110_zalo_shipment_groups.sql.' });
            }
            if (error.code === 'ER_NO_SUCH_TABLE' && /gb_zalo_friend_queue/.test(error.sqlMessage || error.message || '')) return res.status(503).json({ message: 'Cần chạy migration 20261120_zalo_friend_queue.sql.' });
            if (error.code === 'ER_NO_SUCH_TABLE' && /gb_zalo_(friend_accept|group_add|customer_profile_sync)/.test(error.sqlMessage || error.message || '')) {
                const migration = /gb_zalo_customer_profile_sync/.test(error.sqlMessage || error.message || '') ? '20261120_zalo_customer_profile_sync.sql' : '20261120_zalo_social.sql';
                return res.status(503).json({ message: 'Cần chạy migration ' + migration + '.' });
            }
            if (error.code === 'ER_NO_SUCH_TABLE') {
                return res.status(503).json({ message: 'Cần chạy migration 20261109_zalo_connection.sql.' });
            }
            if (error.code === 'MODULE_NOT_FOUND') {
                return res.status(503).json({ message: 'Cần cài thư viện zca-js trên máy chủ GB.' });
            }
            if (error.message?.includes('VIETTEL_CREDENTIALS_KEY')) {
                return res.status(503).json({ message: 'Cần cấu hình VIETTEL_CREDENTIALS_KEY để mã hóa phiên Zalo.' });
            }
            return res.status(502).json({ message: 'Không hoàn tất được thao tác Zalo. Vui lòng thử lại.' });
        }
    };
}

router.get('/', route(async (req, res) => res.json(await zalo.getStatus(req.user.id))));
router.post('/qr', route(async (req, res) => {
    if (!await zalo.start(req.user)) {
        return res.status(409).json({ message: 'GB đang chờ xác nhận một mã QR Zalo.' });
    }
    return res.status(202).json({ success: true });
}));
router.delete('/qr/:id', route(async (req, res) => {
    if (!/^[a-f0-9-]{36}$/i.test(req.params.id)) {
        return res.status(400).json({ message: 'Mã phiên QR không hợp lệ.' });
    }
    await zalo.cancel(req.user.id, req.params.id);
    return res.json({ success: true });
}));
router.post('/verify', route(async (_req, res) => {
    if (!await zalo.verify()) {
        return res.status(409).json({ message: 'Chưa có phiên Zalo hợp lệ. Hãy quét mã QR để kết nối.' });
    }
    return res.json({ success: true });
}));
router.post('/check-phone', route(async (req, res) => {
    const recipient = await zalo.checkPhone(req.body?.phone);
    return res.json({ recipient });
}));
function parseTestImage(req, res, next) {
    uploadTestImage(req, res, error => {
        if (!error) return next();
        if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ message: 'Ảnh vượt quá 10 MB.' });
        return res.status(400).json({ message: 'Tệp ảnh tải lên không hợp lệ. Chỉ chọn một ảnh.' });
    });
}

router.post('/send-test', parseTestImage, route(async (req, res) => {
    const result = await zalo.sendTestMessage(req.body || {}, req.file?.buffer);
    return res.json({ success: true, ...result });
}));
router.get('/friend-queue', route(async (_req, res) => res.json(await require('../../services/zaloFriendQueue').progress())));
router.post('/friend-queue/retry', route(async (_req, res) => res.json(await require('../../services/zaloFriendQueue').retryFailed())));
router.put('/friend-queue', route(async (req, res) => {
    await require('../../services/zaloFriendQueue').configure(req.body || {});
    return res.json({ success: true });
}));
router.post('/profile-sync', route(async (_req, res) => res.status(202).json(await require('../../services/zaloCustomerProfileSync').queueAll())));
router.post('/friend-request', route(async (req, res) => res.json(await social.inviteFriend(req.body || {}))));
router.get('/friends', route(async (_req, res) => res.json(await social.listFriends())));
router.get('/customers', route(async (req, res) => res.json(await social.searchCustomers(req.query.q))));
router.post('/group-members', route(async (req, res) => res.status(202).json(await social.enqueueGroup(req.body || {}))));
router.get('/social-progress', route(async (_req, res) => res.json(await social.groupProgress())));
router.delete('/group-members/:jobId', route(async (req, res) => {
    await social.cancelGroup(req.params.jobId);
    return res.json({ success: true });
}));
router.get('/groups', route(async (_req, res) => res.json(await zalo.listGroups())));
router.put('/shipment-group', route(async (req, res) => {
    const shipmentGroup = await zalo.setShipmentGroup(req.body || {});
    return res.json({ shipmentGroup });
}));
router.delete('/:id', route(async (req, res) => {
    if (!/^\d{1,64}$/.test(req.params.id)) return res.status(400).json({ message: 'Mã tài khoản không hợp lệ.' });
    if (!await zalo.disconnect(req.params.id)) {
        return res.status(409).json({ message: 'Kết nối đã thay đổi hoặc GB đang chờ xác nhận mã QR.' });
    }
    return res.json({ success: true });
}));

module.exports = router;
