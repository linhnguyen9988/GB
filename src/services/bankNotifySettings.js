'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), crypto = require('node:crypto');
const {CONFIG_DIR} = require('./bankAccountStore');
const {bankCode} = require('./bankCatalog');
const FILE = path.join(CONFIG_DIR, 'bank-notify.json');

async function read() {
    try {
        const data = JSON.parse(await fs.readFile(FILE, 'utf8'));
        return {key: typeof data.key === 'string' ? data.key : '', accounts: data.accounts && typeof data.accounts === 'object' ? data.accounts : {}};
    } catch (error) {
        if (error.code === 'ENOENT') return {key: '', accounts: {}};
        throw error;
    }
}

async function write(data) {
    await fs.mkdir(CONFIG_DIR, {recursive: true, mode: 0o700});
    const temp = FILE + '.tmp';
    const handle = await fs.open(temp, 'w', 0o600);
    try {await handle.writeFile(JSON.stringify(data)); await handle.sync();} finally {await handle.close();}
    await fs.rename(temp, FILE);
}

function newKey() {return crypto.randomBytes(24).toString('hex');}

async function ensureKey() {
    const data = await read();
    if (!data.key) {data.key = process.env.BANK_NOTIFY_KEY && process.env.BANK_NOTIFY_KEY.length >= 16 ? process.env.BANK_NOTIFY_KEY : newKey(); await write(data);}
    return data;
}

async function regenerateKey() {
    const data = await read();
    data.key = newKey();
    await write(data);
    return data;
}

async function setAccount(bank, account) {
    const code = bankCode(bank);
    const number = String(account || '').replace(/\s+/g, '');
    if (number && !/^\d{6,30}$/.test(number)) throw Object.assign(new Error('Số tài khoản phải gồm 6 đến 30 chữ số.'), {status: 400});
    const data = await ensureKey();
    if (number) data.accounts[code] = number; else delete data.accounts[code];
    await write(data);
    return data;
}

async function resolve(bank) {
    const data = await read();
    return {
        key: data.key || process.env.BANK_NOTIFY_KEY || '',
        account: data.accounts[bank] || process.env['BANK_NOTIFY_ACCOUNT_' + bank.toUpperCase()] || ''
    };
}

module.exports = {read, ensureKey, regenerateKey, setAccount, resolve};
