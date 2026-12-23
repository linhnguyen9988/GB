'use strict';
const BANKS = Object.freeze({
    mb: 'MB Bank',
    ocb: 'OCB',
    acb: 'ACB',
    techcombank: 'Techcombank',
    vietcombank: 'Vietcombank',
    vietinbank: 'VietinBank'
});
function bankCode(value = 'mb') {
    if (typeof value !== 'string' || !Object.hasOwn(BANKS, value.toLowerCase()))
        throw Object.assign(new Error('Ngân hàng không hợp lệ.'), { status: 400 });
    return value.toLowerCase();
}
module.exports = { BANKS, bankCode };
