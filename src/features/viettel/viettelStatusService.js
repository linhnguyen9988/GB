'use strict';
const DBConnection = require('../../configs/DBConnection');
const axios = require('axios');
const financial = require('../orders/orderFinancialService');
const { getAccountForOrder } = require('./viettelAccountService');

const VIETTEL_DETAIL_URL = 'https://partner.viettelpost.vn/v2/order/detail-v2';

const STATUS_MAP = {
    100: 'Chờ lấy hàng',
    101: 'Viettel Post hủy lấy hàng',
    102: 'Lấy hàng thất bại',
    103: 'Điều phối bưu cục lấy hàng',
    104: 'Lấy hàng điều phối bưu tá',
    107: 'Đối tác yêu cầu hủy',
    200: 'Lấy hàng thành công',
    201: 'Viettel Post hủy đơn hàng',
    202: 'Sửa phiếu gửi',
    300: 'Khai thác đi',
    400: 'Khai thác đến',
    500: 'Giao bưu tá đi phát',
    501: 'Phát thành công',
    503: 'Tiêu hủy - Theo yêu cầu khách hàng',
    504: 'Đã hoàn trả',
    505: 'Yêu cầu chuyển hoàn',
    506: 'Tồn/Chờ phát lại',
    507: 'Khách hàng đến bưu cục nhận',
    508: 'Phát tiếp',
    509: 'Chuyển tiếp bưu cục khác',
    515: 'Duyệt hoàn',
    550: 'Phát tiếp',
    551: 'Đang chuyển hoàn',
};

const FINAL_STATUSES = new Set([101, 104, 107, 201, 501, 503, 504]);

const COOLDOWN_MS = 5000;
const recentResults = new Map();

class StatusRefreshError extends Error {
    constructor(message, httpStatus) {
        super(message);
        this.httpStatus = httpStatus;
    }
}

async function fetchViettelOrderStatus(order) {
    const account = await getAccountForOrder(DBConnection.promise(), order);
    if (!account || !account.token) {
        throw new StatusRefreshError('Không tìm thấy token của tài khoản Viettel đã tạo đơn', 404);
    }

    let response;
    try {
        response = await axios.get(VIETTEL_DETAIL_URL, {
            params: { o: order.realorderid },
            headers: { accept: '*/*', Token: account.token },
            timeout: 10000,
            validateStatus: () => true
        });
    } catch (err) {
        console.error('[viettel-status] Lỗi kết nối Viettel:', err.message);
        throw new StatusRefreshError('Không kết nối được Viettel, thử lại sau', 502);
    }

    const body = response.data;
    if (response.status !== 200 || !body || body.error || !body.data) {
        const apiMessage = body && body.message ? String(body.message).slice(0, 200) : `HTTP ${response.status}`;
        console.error('[viettel-status] Viettel trả lỗi cho đơn', order.realorderid, '-', apiMessage);
        throw new StatusRefreshError('Viettel không trả về trạng thái đơn: ' + apiMessage, 502);
    }

    const status = parseInt(body.data.ORDER_STATUS, 10);
    if (Number.isNaN(status)) {
        throw new StatusRefreshError('Viettel trả về dữ liệu không có ORDER_STATUS', 502);
    }
    await financial.syncViettel(order.realorderid, body.data, { source: 'refresh' });
    return status;
}

function getStatusText(statusCode) {
    const code = parseInt(statusCode, 10);
    return STATUS_MAP[code] || `Trạng thái ${code}`;
}

async function refreshOrderStatus(orderNumber, appUserId) {
    const cacheKey = String(appUserId) + ':' + String(orderNumber);
    const cached = recentResults.get(cacheKey);
    if (cached && Date.now() - cached.at < COOLDOWN_MS) {
        return { ...cached.result, cached: true };
    }

    const [orders] = await DBConnection.query(
        'SELECT * FROM lendon WHERE realorderid = ? AND useraccountid = ? LIMIT 1',
        [orderNumber, Number(appUserId)]);
    if (!orders.length) throw new StatusRefreshError('Không tìm thấy đơn hàng', 404);

    const order = orders[0];
    if ((order.provider || 'Viettel') !== 'Viettel') {
        throw new StatusRefreshError('Chỉ hỗ trợ cập nhật đơn Viettel', 400);
    }
    if (/1P\d+$/i.test(orderNumber)) {
        throw new StatusRefreshError('Đơn hoàn 1 phần chưa hỗ trợ cập nhật trạng thái', 400);
    }

    const current = parseInt(order.statuscode, 10) || 0;
    if (FINAL_STATUSES.has(current)) {
        return { statuscode: current, statustext: order.statustext, changed: false, isFinal: true };
    }

    let status = await fetchViettelOrderStatus(order);
    if (status === -108) status = 100;

    let result;
    if (status === current) {
        result = { statuscode: current, statustext: order.statustext, changed: false, isFinal: FINAL_STATUSES.has(current) };
    } else {
        const statustext = getStatusText(status);
        await DBConnection.query(
            'UPDATE lendon SET statuscode = ?, statustext = ?, last_update = NOW() WHERE realorderid = ? AND useraccountid = ?',
            [status, statustext, orderNumber, Number(appUserId)]);
        console.log(`[viettel-status] Đơn ${orderNumber}: ${current} -> ${status} (${statustext})`);
        result = { statuscode: status, statustext, changed: true, isFinal: FINAL_STATUSES.has(status) };
    }

    if (recentResults.size > 500) recentResults.clear();
    recentResults.set(cacheKey, { at: Date.now(), result });
    return result;
}

module.exports = { refreshOrderStatus, StatusRefreshError, FINAL_STATUSES, STATUS_MAP, getStatusText };