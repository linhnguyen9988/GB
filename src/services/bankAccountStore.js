'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
const crypto = require('node:crypto');
const {BANKS, bankCode} = require('./bankCatalog');
const CONFIG_DIR = process.env.BANK_CONFIG_DIR || path.join(os.homedir(), '.config/gb-bank-reader');
function accountId(number, bank = 'mb') {return crypto.createHash('sha256').update(bankCode(bank) + ':' + number).digest('hex').slice(0, 24);}
function invalid(message, status = 400) {return Object.assign(new Error(message), {status});}
function validate(input) {
    const bank = bankCode(input.bank);
    const browserId = typeof input.browserId === 'string' ? input.browserId.trim() : '';
    if (browserId && !/^[a-f0-9]{32}$/i.test(browserId)) throw invalid('Browser ID không hợp lệ.');
    const label = typeof input.label === 'string' ? input.label.trim() : '';
    const username = typeof input.username === 'string' ? input.username.trim() : '';
    const password = typeof input.password === 'string' ? input.password : '';
    const accountNumber = typeof input.accountNumber === 'string' ? input.accountNumber.trim() : '';
    if (!label || label.length > 80) throw invalid('Tên gợi nhớ phải có từ 1 đến 80 ký tự.');
    if (!username || username.length > 100 || !password || password.length > 512) throw invalid('Vui lòng nhập tên đăng nhập và mật khẩu hợp lệ.');
    if (!/^\d{6,30}$/.test(accountNumber)) throw invalid('Số tài khoản phải có 6–30 chữ số.');
    return {id: accountId(accountNumber, bank), bank, label, username, password, accountNumber, browserId};
}
async function ensure(dir) {
    await fs.mkdir(dir, {recursive: true, mode: 0o700});
    await fs.chmod(dir, 0o700);
}
async function key(dir) {
    const file = path.join(dir, 'accounts.key');
    try {await fs.access(file);}
    catch (error) {
        if (error.code !== 'ENOENT') throw error;
        const temp = file + '.' + crypto.randomUUID() + '.tmp';
        const handle = await fs.open(temp, 'wx', 0o600);
        try {
            await handle.writeFile(crypto.randomBytes(32)); await handle.sync(); await handle.close();
            try {await fs.link(temp, file);} catch (e) {if (e.code !== 'EEXIST') throw e;}
        } finally {await handle.close().catch(() => {}); await fs.unlink(temp).catch(() => {});}
    }
    const stat = await fs.stat(file);
    if (process.platform !== 'win32' && ((stat.mode & 0o077) || (process.getuid && stat.uid !== process.getuid()))) throw new Error('PRIVATE_KEY_PERMISSIONS');
    const value = await fs.readFile(file); if (value.length !== 32) throw new Error('INVALID_PRIVATE_KEY');
    return value;
}
function publicAccount(row) {return {id: row.id, bank: row.bank || 'mb', bankName: BANKS[row.bank || 'mb'], label: row.label, account: '***' + row.accountNumber.slice(-4), updatedAt: row.updatedAt};}
function createStore(db, dir = CONFIG_DIR) {
    return {
        async addAccount(input) {
            const value = validate(input); await ensure(dir);
            const [existing] = await db.query('SELECT id FROM gb_bank_accounts LIMIT 1');
            if (existing.length) await fs.access(path.join(dir, 'accounts.key'));
            return insertEncrypted(value);
        },
        async listAccounts(unused, secrets = false) {
            const [rows] = await db.query('SELECT id, bank, label, account_number AS accountNumber, updated_at AS updatedAt' +
                (secrets ? ', encrypted_secret AS secret' : '') + ' FROM gb_bank_accounts ORDER BY id');
            if (!secrets) return rows.map(publicAccount);
            const result = [];
            // A missing key must fail, never create a replacement for existing encrypted accounts.
            const secretKey = rows.length ? await fs.readFile(path.join(dir, 'accounts.key')) : null;
            if (rows.length) await key(dir);
            for (const row of rows) {
                if (row.id !== accountId(row.accountNumber, row.bank)) throw new Error('INVALID_ACCOUNT_CONFIG');
                const parts = row.secret.split('.');
                if (parts.length !== 3) throw new Error('INVALID_ACCOUNT_CONFIG');
                const [iv, tag, data] = parts.map(v => Buffer.from(v, 'base64'));
                const decipher = crypto.createDecipheriv('aes-256-gcm', secretKey, iv);
                decipher.setAuthTag(tag);
                const credentials = JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString());
                if (typeof credentials.username !== 'string' || typeof credentials.password !== 'string') throw new Error('INVALID_ACCOUNT_CONFIG');
                result.push({...row, ...credentials});
            }
            return result;
        },
        async reconnect(id, input = {}) {
            const row = (await this.listAccounts(undefined, true)).find(a => a.id === id);
            if (!row) throw invalid('Không tìm thấy tài khoản.', 404);
            const value = validate({...row, username: input.username || row.username, password: input.password || row.password,
                browserId: input.browserId === undefined ? row.browserId : input.browserId});
            const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', await key(dir), iv);
            const encrypted = Buffer.concat([cipher.update(JSON.stringify({username:value.username,password:value.password,browserId:value.browserId})),cipher.final()]);
            const secret = [iv.toString('base64'),cipher.getAuthTag().toString('base64'),encrypted.toString('base64')].join('.');
            await db.query('UPDATE gb_bank_accounts SET encrypted_secret=?,updated_at=? WHERE id=?',[secret,new Date().toISOString(),id]);
        },
        async setDefault(id) {
            const [[account]] = await db.query('SELECT id FROM gb_bank_accounts WHERE id=?',[id]);
            if (!account) throw invalid('Không tìm thấy tài khoản.',404);
            await db.query('INSERT INTO gb_bank_settings (id,default_account_id) VALUES (1,?) ON DUPLICATE KEY UPDATE default_account_id=VALUES(default_account_id)',[id]);
        },
        async getDefault() {
            const [[row]] = await db.query('SELECT a.id,a.bank,a.label,a.account_number AS accountNumber FROM gb_bank_settings s JOIN gb_bank_accounts a ON a.id=s.default_account_id WHERE s.id=1');
            return row ? {...row,bankName:BANKS[row.bank]} : null;
        },
        async removeAccount(id) {
            if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id)) throw invalid('Tài khoản không hợp lệ.');
            const [result] = await db.query('DELETE FROM gb_bank_accounts WHERE id = ?', [id]);
            await db.query('UPDATE gb_bank_settings SET default_account_id=NULL WHERE id=1 AND default_account_id=?', [id]);
            if (!result.affectedRows) throw invalid('Tài khoản đã được xóa hoặc không tồn tại.', 404);
        },
        // File migration is performed once by deployment, never during normal startup.
        async migrateLegacy() {}
    };
    async function insertEncrypted(value) {
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', await key(dir), iv);
        const encrypted = Buffer.concat([cipher.update(JSON.stringify({username: value.username, password: value.password, browserId: value.browserId})), cipher.final()]);
        const row = {id: value.id, bank: value.bank, label: value.label, accountNumber: value.accountNumber, updatedAt: new Date().toISOString()};
        const secret = [iv.toString('base64'), cipher.getAuthTag().toString('base64'), encrypted.toString('base64')].join('.');
        try {
            await db.query('INSERT INTO gb_bank_accounts (id, bank, label, account_number, encrypted_secret, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
                [row.id, row.bank, row.label, row.accountNumber, secret, row.updatedAt]);
        } catch (error) {if (error.code === 'ER_DUP_ENTRY') throw invalid('Số tài khoản ngân hàng này đã được thêm.', 409); throw error;}
        return publicAccount(row);
    }
}
let singleton;
function store() {return singleton || (singleton = createStore(require('../configs/DBConnection')));}
module.exports = {CONFIG_DIR, accountId, createStore,
    addAccount: (...args) => store().addAccount(...args),
    listAccounts: (...args) => store().listAccounts(...args),
    removeAccount: (...args) => store().removeAccount(...args),
    reconnect: (...args) => store().reconnect(...args),
    setDefault: (...args) => store().setDefault(...args),
    getDefault: (...args) => store().getDefault(...args),
    migrateLegacy: (...args) => store().migrateLegacy(...args)};
