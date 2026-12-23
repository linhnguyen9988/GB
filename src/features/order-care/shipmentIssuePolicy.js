'use strict';
const { suppressCustomerShipmentAlert } = require('./shipmentAlertContent');
const issueCodes = { 'J&T': new Set([118, 120]), Viettel: new Set([102, 505, 506, 507]) };
function isIssue(carrier, statusCode) {
    return issueCodes[carrier]?.has(Number(statusCode)) === true;
}
function shouldAlert(carrier, statusCode, statusText, order) {
    if (!order || !isIssue(carrier, statusCode) || suppressCustomerShipmentAlert(statusText, order.note)) return false;
    if (carrier === 'J&T' && !/từ chối|không liên lạc được/i.test(String(statusText || '').normalize('NFC')))
        return false;
    if (carrier === 'Viettel' && /Áo dài Gia Bảo/i.test(String(order.note || ''))) return false;
    return true;
}
module.exports = { isIssue, shouldAlert };
