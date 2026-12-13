'use strict';
const {timingSafeEqual, createHash} = require('node:crypto');
const db = require('../../configs/DBConnection');
const repository = require('../../services/bankTransactionRepository').createRepository(db);
const {bankCode} = require('../../services/bankCatalog');
const {parseNotification} = require('../../services/bankNotifyParser');
const settings = require('../../services/bankNotifySettings');

const hits = new Map();
const recent = new Map();

function seenRecently(id) {
    const now = Date.now();
    for (const [key, at] of recent) if (now - at > 600000) recent.delete(key);
    if (recent.has(id)) return true;
    recent.set(id, now);
    return false;
}

function sameKey(given, expected) {
    const a = createHash('sha256').update(String(given || '')).digest();
    const b = createHash('sha256').update(String(expected)).digest();
    return timingSafeEqual(a, b);
}

function limited(ip) {
    const now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 60000);
    list.push(now);
    hits.set(ip, list);
    if (hits.size > 500) for (const [key, value] of hits) if (!value.some(t => now - t < 60000)) hits.delete(key);
    return list.length > 60;
}

module.exports = function registerBankNotifyWebhook(router) {
    router.post('/bank-notify', async (req, res) => {
        const body = req.body || {};
        let bank;
        try {bank = bankCode(String(body.bank || req.query.bank || 'mb'));} catch (_) {return res.status(400).json({ok: false, error: 'INVALID_BANK'});}
        let config;
        try {config = await settings.resolve(bank);} catch (_) {return res.status(500).json({ok: false, error: 'SETTINGS_FAILED'});}
        const secret = config.key;
        if (!secret || secret.length < 16) return res.status(503).json({ok: false, error: 'NOTIFY_DISABLED'});
        if (limited(req.ip)) return res.status(429).json({ok: false, error: 'RATE_LIMITED'});
        const given = req.get('x-notify-key') || body.key || req.query.key;
        if (!sameKey(given, secret)) return res.status(401).json({ok: false, error: 'UNAUTHORIZED'});
        const account = String(body.account || req.query.account || config.account || '').replace(/\s+/g, '');
        if (!/^\d{6,30}$/.test(account)) return res.status(400).json({ok: false, error: 'INVALID_ACCOUNT'});
        const text = body.text ?? body.message ?? body.body;
        if (typeof text !== 'string') return res.status(400).json({ok: false, error: 'MISSING_TEXT'});
        let row;
        try {row = parseNotification({text, bank, account, time: body.time});} catch (_) {row = null;}
        if (row && row.skip) {
            console.log('[bank-notify] Bỏ qua tin', row.skip, JSON.stringify(text.slice(0, 100)));
            return res.json({ok: true, ignored: row.skip});
        }
        if (!row) {
            console.warn('[bank-notify] Không đọc được số tiền:', JSON.stringify(text.slice(0, 200)));
            return res.status(422).json({ok: false, error: 'UNPARSEABLE'});
        }
        if (seenRecently(row.id)) {
            console.log('[bank-notify] trùng, bỏ qua', bank, row.direction, row.amount);
            return res.json({ok: true, duplicate: true});
        }
        try {
            await repository.insertTransactions([row]);
        } catch (error) {
            recent.delete(row.id);
            console.error('[bank-notify] Lỗi lưu:', error.code || error.message);
            return res.status(500).json({ok: false, error: 'STORE_FAILED'});
        }
        console.log('[bank-notify]', bank, row.direction, row.amount);
        res.json({ok: true, direction: row.direction, amount: row.amount});
    });
};
