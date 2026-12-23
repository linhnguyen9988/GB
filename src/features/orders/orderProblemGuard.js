'use strict';
const crypto = require('node:crypto');
const { shouldAlert } = require('../order-care/shipmentIssuePolicy');
const KEY = crypto.randomBytes(32);
const clean = v => (typeof v === 'string' ? v.trim() : '');
function actionable(row) {
    const carrier = row.provider === 'J&T' ? 'J&T' : row.provider === 'Viettel' || !row.provider ? 'Viettel' : null;
    if (!carrier) return null;
    const status = clean(row.statustext),
        issue = clean(row.issue),
        note = clean(row.carrier_note),
        orderNote = clean(row.ordernote);
    // Old 102 rows often have no webhook note: do not classify ordinary pickup waiting
    // as a problem unless a non-suppressed alert was actually recorded for that bill.
    if (carrier === 'Viettel' && Number(row.statuscode) === 102 && !note && !Number(row.group_issue_recorded))
        return null;
    const description = [status, issue].filter(Boolean).join(' · '),
        all = [description, note].join(' ').normalize('NFC').toLowerCase().replace(/\s+/g, ' ');
    // Appointment/collection-at-post-office events are explicitly outside this confirmation.
    if (
        (carrier === 'Viettel' && Number(row.statuscode) === 507) ||
        /hẹn\s+(?:giao|phát|nhận|lại|ngày)|(?:đến|tới|ra)\s+bưu\s*cục.{0,40}nhận|nhận.{0,30}(?:tại|ở)\s+bưu\s*cục/.test(
            all
        )
    )
        return null;
    if (!shouldAlert(carrier, row.statuscode, description, { note })) return null;
    return {
        id: String(row.id),
        billCode: String(row.realorderid || row.orderid || row.id),
        carrier,
        statusCode: Number(row.statuscode),
        status: status || 'Đơn có vấn đề',
        issue: issue && issue !== status ? issue : '',
        notes: [...new Set([note, orderNote].filter(Boolean))]
    };
}
function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object')
        return Object.fromEntries(
            Object.keys(value)
                .filter(k => k !== 'problemConfirmationToken')
                .sort()
                .map(k => [k, canonical(value[k])])
        );
    return value;
}
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function createGuard(db, { key = KEY, now = () => Date.now() } = {}) {
    const sign = body => crypto.createHmac('sha256', key).update(body).digest('base64url');
    async function review(input, actor, carrier) {
        const khid = String(input.khid || ''),
            userid = String(input.userid || input.userId || '');
        if (!actor?.id || (!/^[1-9]\d{0,19}$/.test(khid) && !/^[1-9]\d{0,44}$/.test(userid)))
            throw Object.assign(
                new Error('Chưa xác định được khách hàng. Quét hoặc chọn lại khách trước khi lên đơn.'),
                { status: 400 }
            );
        const [[customer]] = await db.query(
            'SELECT CAST(id AS CHAR) AS id,CAST(userid AS CHAR) AS userid,fbname FROM khachhang WHERE ' +
                (/^[1-9]\d{0,19}$/.test(khid) ? 'id' : 'userid') +
                '=? LIMIT 1',
            [/^[1-9]\d{0,19}$/.test(khid) ? khid : userid]
        );
        if (!customer || (userid && userid !== String(customer.userid)))
            throw Object.assign(new Error('Thông tin khách đã thay đổi. Quét hoặc chọn lại khách trước khi lên đơn.'), {
                status: 400
            });
        const [rows] = await db.query(
            `SELECT l.id,l.realorderid,l.orderid,l.provider,l.statuscode,l.statustext,l.issue,l.ordernote,
   CASE WHEN l.statuscode=102 THEN EXISTS(SELECT 1 FROM gb_zalo_group_shipment_alerts a
    WHERE a.carrier='Viettel' AND CONVERT(a.bill_code USING utf8mb4) COLLATE utf8mb4_unicode_ci=l.realorderid AND a.status_code=102 AND a.state<>'skipped') ELSE 0 END AS group_issue_recorded,
   (SELECT g.note FROM order_logs g WHERE g.order_number=l.realorderid AND g.status_code=l.statuscode
    ORDER BY STR_TO_DATE(g.status_date_raw,'%d/%m/%Y %H:%i:%s') DESC,g.id DESC LIMIT 1) AS carrier_note
   FROM lendon l WHERE (l.khid=? OR l.userid=?) AND l.statuscode IN (102,505,506,507,118,120) ORDER BY l.id DESC`,
            [customer.id, customer.userid]
        );
        const problems = rows.map(actionable).filter(Boolean);
        if (!problems.length) return null;
        const scope = {
            customer: String(customer.id),
            actor: String(actor.id),
            carrier,
            payload: hash(canonical(input)),
            problems: hash(problems)
        };
        const token = input.problemConfirmationToken;
        if (typeof token === 'string' && token.length < 4096) {
            try {
                const [body, sig, ...rest] = token.split('.'),
                    expected = sign(body),
                    a = Buffer.from(sig || ''),
                    b = Buffer.from(expected);
                if (!rest.length && a.length === b.length && crypto.timingSafeEqual(a, b)) {
                    const claims = JSON.parse(Buffer.from(body, 'base64url').toString());
                    if (
                        claims.expires > now() &&
                        claims.expires <= now() + 300000 &&
                        Object.keys(scope).every(k => claims[k] === scope[k])
                    )
                        return null;
                }
            } catch (_) {}
        }
        const body = Buffer.from(JSON.stringify({ ...scope, expires: now() + 300000 })).toString('base64url');
        const message = 'Khách đang có đơn có vấn đề. Xác nhận để tiếp tục lên đơn mới.';
        return {
            success: false,
            status: 409,
            code: 'CUSTOMER_ORDER_PROBLEM',
            requiresProblemConfirmation: true,
            message,
            error: message,
            customerName: customer.fbname || input.fbname || 'Khách hàng',
            problems,
            problemConfirmationToken: body + '.' + sign(body)
        };
    }
    async function check(input, actor, carrier) {
        try {
            return await review(input || {}, actor, carrier);
        } catch (error) {
            const message =
                error.status === 400
                    ? error.message
                    : 'Chưa kiểm tra được đơn có vấn đề của khách. Vui lòng thử lại, đơn mới chưa được tạo.';
            if (!error.status) console.warn('[Kiểm tra đơn vấn đề]', error.code || error.name);
            return { success: false, status: error.status || 503, problemCheckFailed: true, message, error: message };
        }
    }
    return { review, check };
}
let singleton;
module.exports = {
    actionable,
    createGuard,
    check: (...args) => (singleton || (singleton = createGuard(require('../../configs/DBConnection')))).check(...args)
};
