'use strict';
const { toE164VN } = require('../../utils/text');

function suppressCustomerShipmentAlert(...reasons) {
    return reasons.some(reason => typeof reason === 'string' &&
        /phân sai|hàng chưa đến|hẹn\s+(?:nhận|phát(?:\s+lại)?|giao(?:\s+lại)?)/.test(
            reason.normalize('NFC').toLowerCase().replace(/\s+/g, ' ')));
}

function buildShipmentAlertText(orderNumber, shipperPhone, cod, issue, carrier = 'Viettel Post') {
    const jt = carrier === 'J&T';
    return [
        carrier,
        ...(jt ? [`Mã vận đơn: ${orderNumber}`] : []),
        `Tiền hàng: ${Number(cod || 0).toLocaleString(jt ? 'vi-VN' : undefined)}đ`,
        `Trạng thái: ${issue}`,
        ...(!jt || toE164VN(shipperPhone) ? ['Xin hãy gọi bưu tá', `Số bưu tá: ${shipperPhone || ''}`] : []),
        'Nếu đã nhận hàng xin bỏ qua tin nhắn này.'
    ].join('\n');
}

module.exports = { suppressCustomerShipmentAlert, buildShipmentAlertText };
