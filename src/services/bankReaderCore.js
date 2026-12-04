'use strict';
const {createHash} = require('node:crypto');
const ALLOWED = new Set([
    '/api/retail-internetbankingms/getCaptchaImage',
    '/api/retail_web/internetbanking/v2.0/doLogin',
    '/api/retail-go-ekycms/v1.0/verify-biometric-nfc-transaction',
    '/api/retail-accountms/accountms/getBalance',
    '/api/retail-transactionms/transactionms/get-account-transaction-history'
]);
function vnDate(date) {
    const parts = new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric'}).format(date);
    return parts;
}
function amount(value) {
    const text = String(value ?? '0').trim();
    if (!/^\d+(?:\.0+)?$/.test(text)) throw Object.assign(new Error('Invalid bank amount'), {code: 'INVALID_BANK_DATA'});
    const number = Number(text);
    if (!Number.isSafeInteger(number)) throw Object.assign(new Error('Invalid bank amount'), {code: 'INVALID_BANK_DATA'});
    return number;
}
function normalize(row, accountNumber) {
    if (String(row.accountNumber || '') !== accountNumber || row.transactionCurrency !== 'VND') {
        throw Object.assign(new Error('Unexpected account or currency'), {code: 'INVALID_BANK_DATA'});
    }
    const credit = amount(row.creditAmount), debit = amount(row.debitAmount);
    if ((credit > 0) === (debit > 0) || !row.transactionDate) {
        throw Object.assign(new Error('Invalid transaction'), {code: 'INVALID_BANK_DATA'});
    }
    const direction = credit ? 'in' : 'out', value = credit || debit;
    const reference = String(row.refNo || '');
    const key = reference
        ? [accountNumber, reference, direction, value]
        : [accountNumber, row.transactionDate, direction, value, row.transactionDesc];
    return {id: createHash('sha256').update(JSON.stringify(key)).digest('hex'), source: 'mb-server',
        accountNumber, reference, direction, amount: value, currency: 'VND',
        occurredAt: row.transactionDate, content: String(row.transactionDesc || ''),
        authoritativeReference: Boolean(reference), observedAt: new Date().toISOString()};
}
function guardClient(mb) {
    let requests = 0, logins = 0;
    const login = mb.login.bind(mb), request = mb.client.request.bind(mb.client);
    mb.login = async () => {
        if (++logins > 2) throw Object.assign(new Error('Login limit'), {code: 'AUTH_LIMIT'});
        return login();
    };
    mb.client.request = options => {
        if (options.method !== 'POST' || !ALLOWED.has(options.path)) {
            throw Object.assign(new Error('Read-only endpoint blocked'), {code: 'READ_ONLY_BLOCK'});
        }
        if (++requests > 12) throw Object.assign(new Error('Request limit'), {code: 'REQUEST_LIMIT'});
        return request({...options, headersTimeout: 15000, bodyTimeout: 15000});
    };
    return () => {requests = 0; logins = 0;};
}
function safeError(error) {
    if (/biometric/i.test(error.message || '')) return 'MB_NEEDS_MANUAL_VERIFICATION';
    const bankCode = /\bGW\d{2,6}\b/.exec(error.message || '');
    if (bankCode) return bankCode[0];
    const code = String(error.code || '').replace(/[^A-Z0-9_]/g, '').slice(0, 48);
    return code || 'BANK_READ_FAILED';
}
module.exports = {normalize, guardClient, safeError, vnDate};
