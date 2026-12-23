'use strict';
const path = require('node:path'),
    os = require('node:os');
const crypto = require('node:crypto');
const { BANKS, bankCode } = require('./bankCatalog');
const CONFIG_DIR = process.env.BANK_CONFIG_DIR || path.join(os.homedir(), '.config/gb-bank-reader');
function accountId(number, bank = 'mb') {
    return crypto
        .createHash('sha256')
        .update(bankCode(bank) + ':' + number)
        .digest('hex')
        .slice(0, 24);
}
function invalid(message, status = 400) {
    return Object.assign(new Error(message), { status });
}
function validate(input) {
    const bank = bankCode(input.bank);
    const label = typeof input.label === 'string' ? input.label.trim() : '';
    const accountNumber = typeof input.accountNumber === 'string' ? input.accountNumber.trim() : '';
    if (!label || label.length > 80) throw invalid('Tên gợi nhớ phải có từ 1 đến 80 ký tự.');
    if (!/^\d{6,30}$/.test(accountNumber)) throw invalid('Số tài khoản phải có 6–30 chữ số.');
    return { id: accountId(accountNumber, bank), bank, label, accountNumber };
}
function publicAccount(row) {
    return {
        id: row.id,
        bank: row.bank || 'mb',
        bankName: BANKS[row.bank || 'mb'],
        label: row.label,
        account: '***' + row.accountNumber.slice(-4),
        updatedAt: row.updatedAt
    };
}
function createStore(db) {
    return {
        async addAccount(input) {
            const value = validate(input);
            const row = {
                id: value.id,
                bank: value.bank,
                label: value.label,
                accountNumber: value.accountNumber,
                updatedAt: new Date().toISOString()
            };
            try {
                await db.query(
                    'INSERT INTO gb_bank_accounts (id, bank, label, account_number, encrypted_secret, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
                    [row.id, row.bank, row.label, row.accountNumber, '', row.updatedAt]
                );
            } catch (error) {
                if (error.code === 'ER_DUP_ENTRY') throw invalid('Số tài khoản ngân hàng này đã được thêm.', 409);
                throw error;
            }
            return publicAccount(row);
        },
        async listAccounts() {
            const [rows] = await db.query(
                'SELECT id, bank, label, account_number AS accountNumber, updated_at AS updatedAt FROM gb_bank_accounts ORDER BY id'
            );
            return rows.map(publicAccount);
        },
        async setDefault(id) {
            const [[account]] = await db.query('SELECT id FROM gb_bank_accounts WHERE id=?', [id]);
            if (!account) throw invalid('Không tìm thấy tài khoản.', 404);
            await db.query(
                'INSERT INTO gb_bank_settings (id,default_account_id) VALUES (1,?) ON DUPLICATE KEY UPDATE default_account_id=VALUES(default_account_id)',
                [id]
            );
        },
        async getDefault() {
            const [[row]] = await db.query(
                'SELECT a.id,a.bank,a.label,a.account_number AS accountNumber FROM gb_bank_settings s JOIN gb_bank_accounts a ON a.id=s.default_account_id WHERE s.id=1'
            );
            return row ? { ...row, bankName: BANKS[row.bank] } : null;
        },
        async removeAccount(id) {
            if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id)) throw invalid('Tài khoản không hợp lệ.');
            const [result] = await db.query('DELETE FROM gb_bank_accounts WHERE id = ?', [id]);
            await db.query('UPDATE gb_bank_settings SET default_account_id=NULL WHERE id=1 AND default_account_id=?', [
                id
            ]);
            if (!result.affectedRows) throw invalid('Tài khoản đã được xóa hoặc không tồn tại.', 404);
        },
        async migrateLegacy() {}
    };
}
let singleton;
function store() {
    return singleton || (singleton = createStore(require('../../configs/DBConnection')));
}
module.exports = {
    CONFIG_DIR,
    accountId,
    createStore,
    addAccount: (...args) => store().addAccount(...args),
    listAccounts: (...args) => store().listAccounts(...args),
    removeAccount: (...args) => store().removeAccount(...args),
    setDefault: (...args) => store().setDefault(...args),
    getDefault: (...args) => store().getDefault(...args),
    migrateLegacy: (...args) => store().migrateLegacy(...args)
};
