'use strict';
const { randomInt } = require('node:crypto');
const BANK_CODES = Object.freeze({
    mb: 'MB',
    ocb: 'OCB',
    acb: 'ACB',
    techcombank: 'TCB',
    vietcombank: 'VCB',
    vietinbank: 'ICB'
});
function generateCode() {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let code;
    do {
        code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('');
    } while (!/[A-Z]/.test(code) || !/[0-9]/.test(code));
    return code;
}
function validAmount(value) {
    return Number.isSafeInteger(value) && value > 0 && value <= 999999999999;
}
function qrUrl(amount, code, bank, accountNumber) {
    if (
        !validAmount(amount) ||
        !/^[A-Z0-9]{6}$/.test(code) ||
        !Object.hasOwn(BANK_CODES, String(bank).toLowerCase()) ||
        !/^\d{6,30}$/.test(accountNumber || '')
    )
        throw Error('INVALID_PAYMENT');
    return `https://img.vietqr.io/image/${BANK_CODES[String(bank).toLowerCase()]}-${accountNumber}-qr_only.svg?amount=${amount}&addInfo=${code}`;
}
function containsCode(description, code) {
    return /^[A-Z0-9]{6}$/.test(code) && new RegExp(code + '(?:$|[^A-Z0-9])', 'i').test(String(description || ''));
}
function money(amount) {
    return Number(amount).toLocaleString('vi-VN') + ' ₫';
}
function qrMessage(row) {
    return `Chị quét mã QR để thanh toán ${money(row.amount)} giúp em nha.\n${require('./bankCatalog').BANKS[String(row.bank).toLowerCase()]} · ${row.account_number}\nNội dung chuyển khoản: ${row.code}`;
}
function confirmationMessage(row) {
    return `GB đã nhận được ${money(row.amount)} cho mã ${row.code}. Thanh toán thành công. Cảm ơn chị!`;
}
module.exports = { BANK_CODES, generateCode, validAmount, qrUrl, containsCode, qrMessage, confirmationMessage };
