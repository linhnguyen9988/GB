'use strict';

const db = require('../configs/DBConnection');
const zalo = require('./zaloConnection');
const { getCarePath } = require('../utils/carePath');
const { suppressCustomerShipmentAlert } = require('./shipmentAlertContent');

const issueCodes = {
    'J&T': new Set([118, 120]),
    Viettel: new Set([102, 505, 506, 507])
};

function isIssue(carrier, statusCode) {
    return issueCodes[carrier]?.has(statusCode) === true;
}

async function enqueue(connection, carrier, billCode, statusCode, statusText, order) {
    if (!order || !isIssue(carrier, statusCode)) return;
    if (suppressCustomerShipmentAlert(statusText, order.note)) return;
    if (carrier === 'J&T' && !/từ chối|không liên lạc được/i.test(String(statusText || '').normalize('NFC'))) return;
    if (carrier === 'Viettel' && /Áo dài Gia Bảo/i.test(String(order.note || ''))) return;
    await enqueueAlert(connection, carrier, billCode, statusCode, statusText, order);
}

async function enqueueJTWeightChange(connection, billCode, order, { epoch, declared, reported }) {
    const format = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 9 });
    const signed = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 9, signDisplay: 'exceptZero' });
    const lines = [
        'Số ký gửi J&T: ' + format.format(declared) + ' kg',
        'Số ký J&T báo lại: ' + format.format(reported) + ' kg',
        'Chênh lệch: ' + signed.format(reported - declared) + ' kg'
    ];
    await enqueueAlert(connection, 'J&T', billCode, 0, order.statustext, order, `${epoch}:${reported}`, lines);
}

async function enqueueAlert(connection, carrier, billCode, statusCode, statusText, order, eventKey = '', weightLines = []) {
    const cod = Number(order.cod);
    const value = text => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 255) || 'Chưa có';
    const lines = [
        'Đơn có vấn đề · ' + carrier + (weightLines.length ? ' · Đơn hàng bị sửa ký' : ''),
        'Khách: ' + value(order.name),
        'SĐT khách: ' + value(order.phone),
        'Mã vận đơn: ' + billCode,
        'COD: ' + (order.cod != null && Number.isFinite(cod) ? cod.toLocaleString('vi-VN') + ' đ' : 'Chưa có'),
        'Trạng thái: ' + value(statusText),
        ...weightLines
    ];
    const note = carrier === 'Viettel' && typeof order.note === 'string' ? order.note.trim() : '';
    if (note) lines.push('Ghi chú: ' + note);
    const message = lines.join('\n');
    await connection.query(
        `INSERT INTO gb_zalo_group_shipment_alerts (carrier, bill_code, status_code, account_id, group_id, message, next_attempt_at, event_key)
         SELECT ?, ?, ?, zalo_user_id, shipment_group_id, ?, UTC_TIMESTAMP(), ?
           FROM gb_zalo_connection WHERE id = 1 AND zalo_user_id IS NOT NULL AND shipment_group_id IS NOT NULL
         ON DUPLICATE KEY UPDATE id = gb_zalo_group_shipment_alerts.id`,
        [carrier, billCode, statusCode, message, eventKey]
    );
}

async function settle(id, state, messageId = null) {
    await db.query(
        `UPDATE gb_zalo_group_shipment_alerts SET state = ?, message_id = ?,
            sent_at = IF(? = 'sent', UTC_TIMESTAMP(), NULL)
          WHERE id = ? AND state = 'sending'`,
        [state, messageId, state, id]
    );
}

async function retryBeforeSend(id) {
    await db.query(
        `UPDATE gb_zalo_group_shipment_alerts
            SET state = IF(attempts >= 3, 'failed', 'pending'),
                next_attempt_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 MINUTE)
          WHERE id = ? AND state = 'sending'`,
        [id]
    );
}

function warnJob(job, reason) {
    console.warn('[Zalo vận đơn]', job.bill_code, 'trạng thái', job.status_code,
        'nhóm', job.group_id, reason);
}

async function dispatchPending() {
    await db.query(
        `UPDATE gb_zalo_group_shipment_alerts SET state = 'uncertain'
          WHERE state = 'sending' AND started_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 5 MINUTE)`
    );
    await db.query(
        `UPDATE gb_zalo_group_shipment_alerts a LEFT JOIN gb_zalo_connection c ON c.id = 1
            SET a.state = 'skipped'
          WHERE a.state = 'pending'
            AND NOT (c.zalo_user_id <=> a.account_id AND c.shipment_group_id <=> a.group_id)`
    );
    const [jobs] = await db.query(
        `SELECT id, carrier, bill_code, status_code, account_id, group_id, message FROM gb_zalo_group_shipment_alerts
          WHERE state = 'pending' AND next_attempt_at <= UTC_TIMESTAMP()
          ORDER BY next_attempt_at, id LIMIT 4`
    );
    if (!jobs.length) return;
    const eligibleJobs = [];
    for (const job of jobs) {
        // Apply the new filter to alerts queued before this release as well.
        if (Number(job.status_code) !== 0 && (suppressCustomerShipmentAlert(job.message) ||
            (job.carrier === 'J&T' && !/từ chối|không liên lạc được/i.test(job.message.normalize('NFC'))))) {
            await db.query("UPDATE gb_zalo_group_shipment_alerts SET state = 'skipped' WHERE id = ? AND state = 'pending'", [job.id]);
        } else eligibleJobs.push(job);
    }
    if (!eligibleJobs.length) return;
    const session = await zalo.openSavedSession(45000);
    if (!session) throw new zalo.ZaloActionError(409, 'Đang có cảnh báo chờ gửi. Kiểm tra kết nối Zalo trong trang quản trị.');

    for (const job of eligibleJobs) {
        const [claim] = await db.query(
            `UPDATE gb_zalo_group_shipment_alerts
                SET state = 'sending', attempts = attempts + 1, started_at = UTC_TIMESTAMP()
              WHERE id = ? AND state = 'pending' AND next_attempt_at <= UTC_TIMESTAMP()`,
            [job.id]
        );
        if (!claim.affectedRows) continue;

        try {
            if (session.accountId !== job.account_id || !await zalo.isSavedSessionCurrent(session, job.group_id)) {
                await retryBeforeSend(job.id);
                continue;
            }
        } catch (error) {
            await retryBeforeSend(job.id);
            warnJob(job, 'Lỗi xác minh tài khoản hoặc nhóm Zalo.');
            continue;
        }

        let result;
        try {
            const carePath = getCarePath(job.bill_code);
            if (!carePath) throw new Error('Mã vận đơn không hợp lệ cho liên kết care.');
            const link = 'https://aodaigiabao.com' + carePath;
            const message = job.message + '\n\nMở đơn trên GB:\n' + link;
            result = await zalo.sendText(session, job.group_id, message, session.groupThread);
        } catch (error) {
            const rejected = error instanceof zalo.ZaloActionError && error.status === 422;
            await settle(job.id, rejected ? 'failed' : 'uncertain');
            warnJob(job, rejected ? error.message : 'Chưa xác nhận được kết quả gửi.');
            continue;
        }
        await settle(job.id, 'sent', result.messageId);
    }
}

function start() {
    let busy = false;
    let lastProblem;
    setInterval(async () => {
        if (busy) return;
        busy = true;
        try {
            await dispatchPending();
            lastProblem = undefined;
        } catch (error) {
            const problem = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(error.code)
                ? 'Kiểm tra migration 20261110_zalo_shipment_groups.sql.'
                : error instanceof zalo.ZaloActionError
                    ? error.message
                    : 'Không xử lý được hàng đợi cảnh báo Zalo.';
            if (problem !== lastProblem) console.warn('[Zalo vận đơn]', problem);
            lastProblem = problem;
        } finally {
            busy = false;
        }
    }, 15000).unref();
}

module.exports = { isIssue, enqueue, enqueueJTWeightChange, start };
