'use strict';
const router = require('express').Router(),
    chat = require('./adminZaloChat');
const upload = require('multer')({
    storage: require('multer').memoryStorage(),
    limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 8, fieldSize: 20000 }
});
router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});
const route = fn => async (req, res) => {
    try {
        res.json(await fn(req, res));
    } catch (e) {
        res.status(e.status || 503).json({
            success: false,
            message: e.status ? e.message : 'Chưa thực hiện được thao tác Zalo Chat. Vui lòng thử lại.'
        });
    }
};
const action = (req, res, next) =>
    req.get('X-GB-Zalo-Chat') === '1'
        ? next()
        : res.status(403).json({ success: false, message: 'Yêu cầu không hợp lệ.' });
router.get(
    '/',
    route(req => chat.list(req.query))
);
router.get(
    '/:uid/messages',
    route(req => chat.history(req.params.uid, req.query))
);
router.post(
    '/profiles',
    action,
    route(req => chat.profiles(req.body))
);
router.post(
    '/sync-friends',
    action,
    route(() => chat.syncFriends())
);
router.post(
    '/:uid/send',
    action,
    (req, res, next) =>
        upload.single('image')(req, res, e =>
            e ? res.status(400).json({ success: false, message: 'Chỉ gửi một ảnh, tối đa 8 MB.' }) : next()
        ),
    route(req => chat.send(req.params.uid, req.body, req.file, req.user))
);
module.exports = router;
