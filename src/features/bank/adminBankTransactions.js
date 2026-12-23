'use strict';
const accounts = require('./bankAccountStore');
const { BANKS, bankCode } = require('./bankCatalog');
const { createRepository, validateFilters } = require('./bankTransactionRepository');
const repository = createRepository(require('../../configs/DBConnection'));
async function list(req, res) {
    res.set('Cache-Control', 'no-store, private');
    try {
        const filters = validateFilters(req.query);
        const [result, configured, recorded] = await Promise.all([
            repository.history(filters),
            accounts.listAccounts(),
            repository.accountChoices()
        ]);
        const selected = configured.filter(a => !filters.bank || a.bank === filters.bank);
        const choices = new Map(
            selected.map(a => [a.id, { id: a.id, bank: a.bank, label: a.label, account: a.account }])
        );
        for (const row of recorded)
            if ((!filters.bank || row.bank === filters.bank) && !choices.has(row.id))
                choices.set(row.id, { ...row, label: (BANKS[row.bank] || row.bank) + ' đã ngừng theo dõi' });
        return res.json({ success: true, ...result, accounts: [...choices.values()] });
    } catch (error) {
        if (error.message === 'INVALID_FILTER' || error.status === 400)
            return res
                .status(400)
                .json({ success: false, message: 'Bộ lọc không hợp lệ. Kiểm tra khoảng ngày và từ khóa.' });
        console.error('[Admin ngân hàng] Không đọc được lịch sử:', error.code || error.name);
        return res.status(503).json({ success: false, message: 'Chưa đọc được lịch sử ngân hàng. Vui lòng thử lại.' });
    }
}
async function accountList(req, res) {
    res.set('Cache-Control', 'no-store, private');
    try {
        const bank = req.query?.bank ? bankCode(req.query.bank) : '';
        const [all, defaultAccount] = await Promise.all([accounts.listAccounts(), accounts.getDefault()]);
        const rows = all.filter(a => !bank || a.bank === bank);
        return res.json({
            success: true,
            accounts: rows.map(row => ({ ...row, isDefault: row.id === defaultAccount?.id }))
        });
    } catch (_) {
        return res.status(503).json({ success: false, message: 'Chưa đọc được danh sách tài khoản ngân hàng.' });
    }
}
function sameOrigin(req) {
    const origin = req.get('origin');
    try {
        return req.get('X-Requested-With') === 'GB-Admin' && (!origin || new URL(origin).host === req.get('host'));
    } catch (_) {
        return false;
    }
}
async function addAccount(req, res) {
    res.set('Cache-Control', 'no-store, private');
    if (!sameOrigin(req)) return res.status(403).json({ success: false, message: 'Yêu cầu không hợp lệ.' });
    try {
        const account = await accounts.addAccount(req.body);
        return res.status(201).json({ success: true, account });
    } catch (error) {
        return res
            .status(error.status || 503)
            .json({ success: false, message: error.status ? error.message : 'Không lưu được tài khoản ngân hàng.' });
    }
}
async function deleteAccount(req, res) {
    res.set('Cache-Control', 'no-store, private');
    if (!sameOrigin(req)) return res.status(403).json({ success: false, message: 'Yêu cầu không hợp lệ.' });
    try {
        await accounts.removeAccount(req.params.id);
        return res.json({ success: true });
    } catch (error) {
        return res
            .status(error.status || 503)
            .json({ success: false, message: error.status ? error.message : 'Không xóa được tài khoản ngân hàng.' });
    }
}
async function setDefault(req, res) {
    res.set('Cache-Control', 'no-store, private');
    if (!sameOrigin(req)) return res.status(403).json({ success: false, message: 'Yêu cầu không hợp lệ.' });
    try {
        await accounts.setDefault(req.params.id);
        return res.json({ success: true });
    } catch (e) {
        return res
            .status(e.status || 503)
            .json({ success: false, message: e.status ? e.message : 'Chưa đổi được tài khoản nhận QR.' });
    }
}
async function notifySettings(req, res) {
    res.set('Cache-Control', 'no-store, private');
    try {
        const bank = bankCode(req.query?.bank || 'mb');
        const data = await require('./bankNotifySettings').ensureKey();
        return res.json({ success: true, key: data.key, account: data.accounts[bank] || '' });
    } catch (error) {
        return res
            .status(error.status || 503)
            .json({
                success: false,
                message: error.status ? error.message : 'Không đọc được cấu hình nhận thông báo.'
            });
    }
}
async function saveNotifyAccount(req, res) {
    res.set('Cache-Control', 'no-store, private');
    if (!sameOrigin(req)) return res.status(403).json({ success: false, message: 'Yêu cầu không hợp lệ.' });
    try {
        const data = await require('./bankNotifySettings').setAccount(req.body?.bank, req.body?.account);
        return res.json({ success: true, account: data.accounts[bankCode(req.body?.bank)] || '' });
    } catch (error) {
        return res
            .status(error.status || 503)
            .json({ success: false, message: error.status ? error.message : 'Không lưu được số tài khoản.' });
    }
}
async function newNotifyKey(req, res) {
    res.set('Cache-Control', 'no-store, private');
    if (!sameOrigin(req)) return res.status(403).json({ success: false, message: 'Yêu cầu không hợp lệ.' });
    try {
        const data = await require('./bankNotifySettings').regenerateKey();
        return res.json({ success: true, key: data.key });
    } catch (_) {
        return res.status(503).json({ success: false, message: 'Không tạo được key mới.' });
    }
}
module.exports = {
    notifySettings,
    saveNotifyAccount,
    newNotifyKey,
    accountList,
    addAccount,
    deleteAccount,
    list,
    setDefault
};
