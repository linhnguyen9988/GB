'use strict';
const { randomUUID } = require('node:crypto');
const core = require('./chatPaymentCore');
function error(message, status = 400) {
    return Object.assign(new Error(message), { status });
}
function publicRequest(row) {
    return {
        id: row.id,
        code: row.code,
        amount: Number(row.amount),
        account: row.account_number,
        bank: row.bank,
        qrState: row.qr_state,
        paymentState: row.payment_state,
        confirmationState: row.confirmation_state,
        createdAt: row.created_at
    };
}
function createService(db, { deliver, render, findParts }) {
    async function get(id) {
        const [[row]] = await db.query('SELECT * FROM gb_payment_requests WHERE id=?', [id]);
        return row;
    }
    async function create(input, user) {
        if (
            !/^\d{1,45}$/.test(String(input.customerId || '')) ||
            !/^\d{1,45}$/.test(String(input.pageId || '')) ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.clientKey || '') ||
            !core.validAmount(input.amount)
        )
            throw error('Khách, Page hoặc số tiền không hợp lệ.');
        const [[existing]] = await db.query('SELECT * FROM gb_payment_requests WHERE client_key=?', [input.clientKey]);
        if (existing) {
            if (
                String(existing.created_by) !== String(user.id) ||
                existing.customer_id !== String(input.customerId) ||
                existing.page_id !== String(input.pageId) ||
                Number(existing.amount) !== input.amount
            )
                throw error('Yêu cầu đã được dùng cho nội dung khác.', 409);
            return existing;
        }
        const [[customer]] = await db.query('SELECT userid FROM khachhang WHERE userid=? LIMIT 1', [
            String(input.customerId)
        ]);
        const [[page]] = await db.query('SELECT pageid FROM pageinfo WHERE pageid=? LIMIT 1', [String(input.pageId)]);
        if (!customer || !page) throw error('Không tìm thấy khách hoặc Page.', 404);
        const [[account]] = await db.query(
            'SELECT a.id,a.bank,a.account_number FROM gb_bank_settings s JOIN gb_bank_accounts a ON a.id=s.default_account_id WHERE s.id=1'
        );
        if (!account) throw error('Chưa chọn tài khoản nhận QR mặc định trong Admin.', 409);
        if (input.defaultAccountId !== account.id)
            throw error('Tài khoản nhận QR vừa thay đổi. Đóng rồi mở lại hộp gửi QR.', 409);
        for (let attempt = 0; attempt < 10; attempt++) {
            const id = randomUUID(),
                code = core.generateCode();
            try {
                await db.query(
                    `INSERT INTO gb_payment_requests (id,client_key,code,amount,bank,account_number,customer_id,page_id,created_by,created_username,qr_url)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
                    [
                        id,
                        input.clientKey,
                        code,
                        input.amount,
                        account.bank.toUpperCase(),
                        account.account_number,
                        String(input.customerId),
                        String(input.pageId),
                        user.id,
                        user.username,
                        core.qrUrl(input.amount, code, account.bank, account.account_number)
                    ]
                );
                return get(id);
            } catch (e) {
                if (e.code !== 'ER_DUP_ENTRY') throw e;
                const [[same]] = await db.query('SELECT * FROM gb_payment_requests WHERE client_key=?', [
                    input.clientKey
                ]);
                if (same) return create(input, user);
            }
        }
        throw error('Chưa tạo được mã thanh toán, vui lòng thử lại.', 503);
    }
    function deliveryInput(row, prefix) {
        return {
            user: { id: row.created_by, username: row.created_username },
            customerId: row.customer_id,
            pageId: row.page_id,
            clientMessageId: prefix + row.id
        };
    }
    async function sendQr(input, user) {
        let row = await create(input, user);
        if (row.qr_state === 'sent') return { request: publicRequest(row), success: true };
        const [claim] = await db.query(
            "UPDATE gb_payment_requests SET qr_state='sending',qr_attempted_at=UTC_TIMESTAMP(3) WHERE id=? AND (qr_state IN ('draft','failed','uncertain') OR (qr_state='sending' AND qr_attempted_at<DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 2 MINUTE)))",
            [row.id]
        );
        if (!claim.affectedRows)
            return {
                request: publicRequest(row),
                success: false,
                uncertain: true,
                error: 'QR đang được gửi. Vui lòng chờ và kiểm tra khung chat.'
            };
        let delivery,
            attempted = false;
        try {
            const file = await render(row);
            attempted = true;
            delivery = await deliver({
                ...deliveryInput(row, 'payment_qr_'),
                message: core.qrMessage(row),
                file,
                attachmentType: 'image'
            });
        } catch (e) {
            // Download/render happens before delivery. A thrown delivery may already have reached the customer.
            await db.query('UPDATE gb_payment_requests SET qr_state=? WHERE id=?', [
                attempted ? 'uncertain' : 'failed',
                row.id
            ]);
            throw error('Chưa gửi được QR, vui lòng thử lại.', 502);
        }
        const body = delivery.body,
            state = body.success ? 'sent' : body.uncertain ? 'uncertain' : 'failed';
        await db.query(
            "UPDATE gb_payment_requests SET qr_state=?,qr_sent_at=IF(?='sent',UTC_TIMESTAMP(3),qr_sent_at) WHERE id=?",
            [state, state, row.id]
        );
        row = await get(row.id);
        return { ...body, request: publicRequest(row) };
    }
    async function reconcile() {
        const [candidates] =
            await db.query(`SELECT p.id,p.code,t.transaction_id,t.description FROM gb_payment_requests p
   JOIN gb_bank_transactions t ON t.bank=p.bank AND t.account_number=p.account_number AND t.direction='in' AND t.currency='VND' AND t.amount=p.amount
    AND ((t.time_precision='second' AND t.occurred_at >= DATE_SUB(DATE_ADD(p.created_at,INTERVAL 7 HOUR),INTERVAL 1 MINUTE)) OR (t.time_precision='day' AND DATE(t.occurred_at)>=DATE(DATE_ADD(p.created_at,INTERVAL 7 HOUR)))) AND t.observed_at>=p.created_at
    AND UPPER(t.description) LIKE CONCAT('%',p.code,'%')
   WHERE p.payment_state='waiting' AND p.qr_state<>'draft' ORDER BY t.occurred_at,p.created_at LIMIT 200`);
        for (const row of candidates) {
            if (!core.containsCode(row.description, row.code)) continue;
            try {
                await db.query(
                    "UPDATE gb_payment_requests SET payment_state='paid',transaction_id=?,paid_at=UTC_TIMESTAMP(3) WHERE id=? AND payment_state='waiting'",
                    [row.transaction_id, row.id]
                );
            } catch (e) {
                if (e.code !== 'ER_DUP_ENTRY') throw e;
            }
        }
        const [queue] =
            await db.query(`SELECT * FROM gb_payment_requests WHERE payment_state='paid' AND confirmation_state<>'sent'
   AND (confirmation_next_at IS NULL OR confirmation_next_at<=UTC_TIMESTAMP(3))
   AND (confirmation_state<>'sending' OR confirmation_next_at<=UTC_TIMESTAMP(3)) ORDER BY paid_at LIMIT 10`);
        for (const row of queue) {
            const input = deliveryInput(row, 'payment_paid_');
            if (['uncertain', 'sending'].includes(row.confirmation_state)) {
                const parts = await findParts({ ...input, clientIds: [input.clientMessageId] });
                const sent = parts.find(p => p.part === 'text' && p.state === 'sent');
                if (sent) {
                    await db.query(
                        "UPDATE gb_payment_requests SET confirmation_state='sent',confirmed_at=UTC_TIMESTAMP(3) WHERE id=?",
                        [row.id]
                    );
                    continue;
                }
                // Never automatically resend a notification whose transport result is unknown.
                await db.query(
                    "UPDATE gb_payment_requests SET confirmation_state='uncertain',confirmation_next_at=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 60 SECOND) WHERE id=?",
                    [row.id]
                );
                continue;
            }
            const [claim] = await db.query(
                "UPDATE gb_payment_requests SET confirmation_state='sending',confirmation_attempts=confirmation_attempts+1,confirmation_next_at=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 120 SECOND) WHERE id=? AND confirmation_state IN ('pending','failed')",
                [row.id]
            );
            if (!claim.affectedRows) continue;
            let body;
            try {
                body = (await deliver({ ...input, message: core.confirmationMessage(row) })).body;
            } catch (e) {
                body = { uncertain: true };
            }
            const state = body.success ? 'sent' : body.uncertain ? 'uncertain' : 'failed';
            const delay = Math.min(3600, 60 * 2 ** Math.min(row.confirmation_attempts || 0, 6));
            await db.query(
                "UPDATE gb_payment_requests SET confirmation_state=?,confirmed_at=IF(?='sent',UTC_TIMESTAMP(3),confirmed_at),confirmation_next_at=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL ? SECOND) WHERE id=?",
                [state, state, delay, row.id]
            );
        }
    }
    async function history(customerId, pageId) {
        const [rows] = await db.query(
            'SELECT * FROM gb_payment_requests WHERE customer_id=? AND page_id=? ORDER BY created_at DESC LIMIT 10',
            [String(customerId), String(pageId)]
        );
        return rows.map(publicRequest);
    }
    return { sendQr, reconcile, history };
}
let singleton,
    started = false,
    busy = false,
    timer;
function service() {
    return (
        singleton ||
        (singleton = createService(require('../../configs/DBConnection'), {
            deliver: require('../chat/chatDeliveryService').deliver,
            render: require('./chatPaymentQr').render,
            findParts: require('../chat/chatSendParts').findParts
        }))
    );
}
function start() {
    if (started) return;
    started = true;
    const tick = async () => {
        if (busy) return;
        busy = true;
        try {
            await service().reconcile();
        } catch (e) {
            console.warn('[Thanh toán QR] Chưa đối chiếu được:', e.code || e.name);
        } finally {
            busy = false;
        }
    };
    timer = setInterval(tick, 10000);
    timer.unref();
    setTimeout(tick, 3000).unref();
    process.once('SIGTERM', () => clearInterval(timer));
    process.once('SIGINT', () => clearInterval(timer));
}
module.exports = { createService, service, start };
