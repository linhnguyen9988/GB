'use strict';

const { createHash, randomInt } = require('node:crypto');
const db = require('../../configs/DBConnection');
const capability = require('./zaloMessageCapability');
const { getFriendWindow } = require('./zaloFriendHours');
const capacity = require('./zaloFriendCapacity');
const slotGate = require('./zaloFriendSlotGate');
const idOk = value => typeof value === 'string' && /^[1-9]\d{0,63}$/.test(value);
const sleepUntil = new Map();
const tickHealth = new Map();
const greeting = 'Áo Dài Gia Bảo xin kết bạn để hỗ trợ đơn hàng của chị.';
const details = error => String(error?.message || error?.code || 'Chưa nhận được kết quả Zalo.').slice(0, 480);
const customerFields =
    'CAST(k.id AS CHAR) AS customer_id, k.fbname, k.phone, k.zaloid, k.zalo_account_id, k.zalo_phone';

async function settings(accountId, conn = db) {
    await conn.query(
        'INSERT IGNORE INTO gb_zalo_friend_queue_settings (account_id, next_api_at) VALUES (?, UTC_TIMESTAMP(3))',
        [accountId]
    );
    const [[row]] = await conn.query(
        "SELECT s.*, CAST(s.message_cursor AS CHAR) AS message_cursor, CAST(s.customer_cursor AS CHAR) AS customer_cursor, IF(s.invite_day = DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 HOUR)), s.invite_count, 0) AS used_today, GREATEST(0, TIMESTAMPDIFF(MICROSECOND, UTC_TIMESTAMP(3), s.next_api_at) / 1000, IF(s.pause_reason = 'capacity', 0, IFNULL(TIMESTAMPDIFF(MICROSECOND, UTC_TIMESTAMP(3), s.paused_until) / 1000, 0))) AS wait_ms FROM gb_zalo_friend_queue_settings s WHERE account_id = ?",
        [accountId]
    );
    return row;
}

async function event(accountId, key, detail, conn = db) {
    await conn.query(
        'INSERT INTO gb_zalo_friend_queue_events (account_id, job_key, detail, created_at) VALUES (?, ?, ?, UTC_TIMESTAMP())',
        [accountId, key, String(detail).slice(0, 500)]
    );
}

async function enqueueCustomer(session, customer, priority = '0') {
    const zalo = require('./zaloConnection');
    let phone;
    try {
        phone = zalo.normalizePhone(customer.phone);
    } catch (_) {
        await capability.lookupFailure(session, customer, 'invalid_phone', 'Số điện thoại chưa hợp lệ để tra Zalo.');
        return;
    }
    // A phone has one queue entry even when several Facebook profiles share it.
    const key = 'p:' + phone;
    await db.query(
        `INSERT INTO gb_zalo_friend_queue
        (account_id, job_key, customer_id, customer_name, phone, priority_message_id, next_attempt_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())
        ON DUPLICATE KEY UPDATE customer_id = IF(VALUES(priority_message_id) >= priority_message_id, VALUES(customer_id), customer_id),
        customer_name = IF(VALUES(priority_message_id) >= priority_message_id, VALUES(customer_name), customer_name),
        priority_message_id = GREATEST(priority_message_id, VALUES(priority_message_id))`,
        [session.accountId, key, customer.customer_id, customer.fbname || '', phone, priority]
    );
}

async function enqueueUid(session, uid) {
    if (!idOk(session?.accountId) || !idOk(uid) || uid === session.accountId) return 'ignored';
    const [rows] = await db.query(
        `SELECT ${customerFields},
        COALESCE((SELECT MAX(m.id) FROM messaging m WHERE m.sender = k.userid AND m.channel = 'facebook' AND m.is_echo = 0), 0) AS priority_id
        FROM khachhang k WHERE k.zalo_account_id = ? AND k.zaloid = ? ORDER BY priority_id DESC, k.id DESC LIMIT 1`,
        [session.accountId, uid]
    );
    if (rows.length) await enqueueCustomer(session, rows[0], String(rows[0].priority_id || '0'));
    await db.query(
        `INSERT INTO gb_zalo_friend_queue (account_id, job_key, uid, stage, state, next_attempt_at, updated_at)
        VALUES (?, ?, ?, 'status', 'waiting', UTC_TIMESTAMP(), UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE uid = uid`,
        [session.accountId, 'u:' + uid, uid]
    );
    sleepUntil.delete(session.accountId);
    return 'queued';
}

async function seed(session, config) {
    // The initial pass takes newest inbound Messenger conversations first. A
    // separate PK cursor fills the remaining customer history without dropping it.
    const recent = config.message_cursor == null;
    const [messages] = await db.query(
        `SELECT CAST(id AS CHAR) AS id, CAST(sender AS CHAR) AS sender FROM messaging
        WHERE channel = 'facebook' AND is_echo = 0 ${recent ? '' : 'AND id > ?'}
        ORDER BY id ${recent ? 'DESC' : 'ASC'} LIMIT 500`,
        recent ? [] : [String(config.message_cursor)]
    );
    const senders = new Map();
    let high = recent ? '0' : String(config.message_cursor);
    for (const message of messages) {
        if (BigInt(message.id) > BigInt(high)) high = message.id;
        const previous = senders.get(message.sender) || '0';
        if (BigInt(message.id) > BigInt(previous)) senders.set(message.sender, message.id);
    }
    if (senders.size) {
        const [customers] = await db.query(
            `SELECT ${customerFields}, CAST(k.userid AS CHAR) AS fbuid FROM khachhang k
            WHERE k.userid IN (?) AND k.phone IS NOT NULL AND k.phone <> '' ORDER BY k.id`,
            [[...senders.keys()]]
        );
        for (const customer of customers) await enqueueCustomer(session, customer, senders.get(customer.fbuid) || '0');
    }
    await db.query('UPDATE gb_zalo_friend_queue_settings SET message_cursor = ? WHERE account_id = ?', [
        high,
        session.accountId
    ]);
    const [customers] = await db.query(
        `SELECT ${customerFields},
        COALESCE((SELECT MAX(m.id) FROM messaging m WHERE m.sender = k.userid AND m.channel = 'facebook' AND m.is_echo = 0), 0) AS priority_id
        FROM khachhang k WHERE k.id > ? AND k.phone IS NOT NULL AND k.phone <> '' ORDER BY k.id LIMIT 100`,
        [String(config.customer_cursor)]
    );
    for (const customer of customers) await enqueueCustomer(session, customer, String(customer.priority_id || '0'));
    await db.query('UPDATE gb_zalo_friend_queue_settings SET customer_cursor = ? WHERE account_id = ?', [
        customers.length ? customers.at(-1).customer_id : '0',
        session.accountId
    ]);
}

async function finish(session, job, state, detail, options = {}) {
    await db.query(
        `UPDATE gb_zalo_friend_queue SET state = ?, stage = ?, last_error = ?,
        next_attempt_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? SECOND), lease_until = NULL, capacity_wait_at = IF(? = 'waiting', capacity_wait_at, NULL), updated_at = UTC_TIMESTAMP()
        WHERE account_id = ? AND job_key = ? AND NOT (state = 'friends' AND ? <> 'friends')`,
        [
            state,
            options.stage || job.stage,
            options.error ? detail : null,
            options.delay || 0,
            state,
            session.accountId,
            job.job_key,
            state
        ]
    );
    await event(session.accountId, job.job_key, detail);
}

async function advance(session, job, stage, detail) {
    await db.query(
        `UPDATE gb_zalo_friend_queue SET stage = ?, last_error = NULL, updated_at = UTC_TIMESTAMP(),
        lease_until = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 MINUTE) WHERE account_id = ? AND job_key = ?`,
        [stage, session.accountId, job.job_key]
    );
    await event(session.accountId, job.job_key, detail);
    return { ...job, stage };
}

function withinHours() {
    return getFriendWindow(Date.now()).allowed;
}

async function deferUntilMorning(session, job, reserved = false) {
    if (reserved) {
        // No API request has started yet. Undo this attempt marker so tomorrow's
        // status check will not mistake a time-window deferral for an unknown send.
        await db.query(
            `UPDATE gb_zalo_friend_queue SET invite_attempted_at = NULL
            WHERE account_id = ? AND job_key = ? AND state = 'working'`,
            [session.accountId, job.job_key]
        );
        await db.query(
            `UPDATE gb_zalo_friend_queue_settings SET invite_count = GREATEST(invite_count - 1, 0)
            WHERE account_id = ? AND invite_day = DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 HOUR))`,
            [session.accountId]
        );
    }
    await finish(session, job, 'waiting', 'Ngoài giờ kết bạn 07:00–23:00 GMT+7. Chờ đến 07:00 sáng.');
}

async function linkCustomer(session, job, customer, uid) {
    const zalo = require('./zaloConnection');
    let normalized;
    try {
        normalized = zalo.normalizePhone(customer.phone);
    } catch (_) {
        return false;
    }
    if (normalized !== job.phone) return false;
    const [saved] = await db.query(
        `UPDATE khachhang SET zaloid = ?, zalo_account_id = ?, zalo_phone = ?, zalo_linked_at = UTC_TIMESTAMP(6)
        WHERE id = ? AND phone <=> ?`,
        [uid, session.accountId, job.phone, customer.customer_id, customer.phone]
    );
    if (!saved.affectedRows) return false;
    await capability.found(session, customer, uid);
    await require('./zaloCustomerProfileSync').enqueueWhere(db, 'k.id = ?', [customer.customer_id]);
    return true;
}

async function resolveUid(session, job) {
    if (!withinHours()) return deferUntilMorning(session, job);
    const [[customer]] = await db.query(`SELECT ${customerFields} FROM khachhang k WHERE k.id = ? LIMIT 1`, [
        String(job.customer_id)
    ]);
    const zalo = require('./zaloConnection');
    let samePhone = false;
    try {
        samePhone = customer && zalo.normalizePhone(customer.phone) === job.phone;
    } catch (_) {}
    if (!samePhone) {
        await finish(session, job, 'skipped', 'Số điện thoại khách đã thay đổi, bỏ lượt cũ.');
        return;
    }
    let uid;
    if (customer.zalo_account_id === session.accountId && customer.zalo_phone === job.phone && idOk(customer.zaloid)) {
        uid = customer.zaloid;
        await event(session.accountId, job.job_key, 'Dùng UID đã liên kết đúng số điện thoại.');
    } else {
        await event(session.accountId, job.job_key, 'Đang tra số điện thoại trên Zalo.');
        if (!withinHours()) return deferUntilMorning(session, job);
        const recipient = await session.api.findUser(job.phone);
        uid = zalo.eventId(recipient?.uid);
        if (!uid || uid === session.accountId) {
            await capability.lookupFailure(
                session,
                customer,
                'lookup_unavailable',
                'Chưa tra được UID Zalo bằng số này; chưa xác định khả năng nhận tin.'
            );
            await finish(session, job, 'not_found', 'Không tra được UID bằng SĐT. Không kết luận khách không có Zalo.');
            return;
        }
    }
    if (!(await zalo.isSavedSessionCurrent(session)) || !(await linkCustomer(session, job, customer, uid))) {
        await finish(session, job, 'skipped', 'Thông tin khách hoặc kết nối đã đổi, không ghép UID cũ.');
        return;
    }
    try {
        await db.query('UPDATE gb_zalo_friend_queue SET uid = ? WHERE account_id = ? AND job_key = ?', [
            uid,
            session.accountId,
            job.job_key
        ]);
    } catch (error) {
        if (error.code !== 'ER_DUP_ENTRY') throw error;
        await db.query(
            `UPDATE gb_zalo_friend_queue SET priority_message_id = GREATEST(priority_message_id, ?),
            customer_id = ?, customer_name = ?, phone = ?
            WHERE account_id = ? AND uid = ?`,
            [job.priority_message_id, job.customer_id, job.customer_name, job.phone, session.accountId, uid]
        );
        await finish(session, job, 'duplicate', 'UID ' + uid + ' đã có một lượt xử lý, không gửi lời mời trùng.');
        return;
    }
    return advance(session, { ...job, uid }, 'status', 'Đã lấy UID ' + uid + '. Kiểm tra quan hệ bạn bè.');
}

async function validateJob(session, job) {
    const zalo = require('./zaloConnection');
    if (!(await zalo.isSavedSessionCurrent(session))) throw new Error('Kết nối Zalo đã thay đổi.');
    if (!job.customer_id) return true;
    const [[customer]] = await db.query(`SELECT ${customerFields} FROM khachhang k WHERE k.id = ? LIMIT 1`, [
        String(job.customer_id)
    ]);
    let valid = false;
    try {
        valid =
            customer &&
            customer.zalo_account_id === session.accountId &&
            customer.zaloid === job.uid &&
            (!job.phone || (zalo.normalizePhone(customer.phone) === job.phone && customer.zalo_phone === job.phone));
    } catch (_) {}
    if (!valid) await finish(session, job, 'skipped', 'Thông tin khách hoặc liên kết Zalo đã thay đổi; bỏ lượt cũ.');
    return valid;
}

async function checkStatus(session, job, manual = false) {
    if (!manual && !withinHours()) return deferUntilMorning(session, job);
    if (!(await validateJob(session, job))) return;
    await event(session.accountId, job.job_key, 'Đang kiểm tra đã là bạn hoặc có lời mời đang chờ.');
    if (!manual && !withinHours()) return deferUntilMorning(session, job);
    const status = await session.api.getFriendRequestStatus(job.uid);
    const raw = [status?.is_friend, status?.is_requested, status?.is_requesting];
    if (raw.some(value => ![0, 1, '0', '1'].includes(value)))
        throw new Error('Trạng thái kết bạn Zalo trả về không đầy đủ.');
    if (Number(raw[0]) === 1) return finish(session, job, 'friends', 'Đã là bạn bè, hoàn tất.');
    if (job.withdraw_attempted_at)
        return finish(session, job, 'withdraw_uncertain', 'Chờ xác nhận lời mời đã thu hồi trước khi kết bạn lại.', {
            stage: 'withdraw',
            delay: 60
        });
    if (Number(raw[1]) === 1 || Number(raw[2]) === 1)
        return finish(session, job, 'pending_request', 'Đã có lời mời đang chờ, không gửi thêm.');
    if (job.invite_attempted_at)
        return finish(
            session,
            job,
            'uncertain',
            'Chưa xác nhận lời mời trước. Cần kiểm tra trực tiếp, không tự gửi lặp.',
            { error: true }
        );
    return advance(session, job, 'invite', 'Chưa kết bạn, chuyển sang gửi lời mời.');
}

async function hasInviteCapacity(session) {
    const gate = await slotGate.status(session.accountId);
    if (gate.blocked) return false;
    if (gate.tracking && gate.permits > 0) return true;
    let snapshot;
    try {
        snapshot = await capacity.check(session);
    } catch (_) {
        await db.query(
            "UPDATE gb_zalo_friend_queue_settings SET paused_until = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 MINUTE), pause_reason = 'capacity_error' WHERE account_id = ?",
            [session.accountId]
        );
        await event(
            session.accountId,
            'system',
            'Chưa đọc được số lời mời đang chờ. Tạm dừng kết bạn, kiểm tra lại sau 5 phút.'
        );
        return false;
    }
    if (Number.isInteger(snapshot.count) && snapshot.count < snapshot.limit) {
        await db.query(
            "UPDATE gb_zalo_friend_queue_settings SET paused_until = NULL, pause_reason = NULL WHERE account_id = ? AND pause_reason IN ('capacity','capacity_error','capacity_remote')",
            [session.accountId]
        );
        return true;
    }
    await db.query(
        "UPDATE gb_zalo_friend_queue_settings SET paused_until = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 10 MINUTE), pause_reason = 'capacity' WHERE account_id = ?",
        [session.accountId]
    );
    await slotGate.hold(session, capacity.cachedIds(session));
    sleepUntil.set(session.accountId, Date.now() + 600000);
    await event(
        session.accountId,
        'system',
        'Đang có ' +
            snapshot.count +
            '/' +
            snapshot.limit +
            ' lời mời chưa được chấp nhận. Dừng gửi thêm, kiểm tra slot lại sau 10 phút; có chỗ trống sẽ tự bù theo nhịp gửi.'
    );
    return false;
}

function explicitlyFull(error) {
    return /^Danh sách yêu cầu kết bạn đã đầy[.!]?$/iu.test(String(error?.message || '').trim());
}
async function holdForCapacity(session, job, rejected = false, ids = null) {
    // A definitive capacity rejection did not create an invitation. Unknown failures keep their marker.
    await db.query(
        `UPDATE gb_zalo_friend_queue SET state='waiting',stage='status',lease_until=NULL,
        capacity_wait_at=COALESCE(capacity_wait_at,UTC_TIMESTAMP(3)),
        invite_attempted_at=IF(?=1,NULL,invite_attempted_at),next_attempt_at=UTC_TIMESTAMP(),
        last_error='Zalo đã đầy lời mời. Giữ khách này ở đầu hàng chờ để thử lại khi có chỗ.',updated_at=UTC_TIMESTAMP()
        WHERE account_id=? AND job_key=? AND state<>'friends'`,
        [rejected ? 1 : 0, session.accountId, job.job_key]
    );
    await slotGate.hold(session, ids || capacity.cachedIds(session));
    sleepUntil.set(session.accountId, Date.now() + 600000);
    await event(
        session.accountId,
        job.job_key,
        'Zalo đã đầy lời mời. Giữ nguyên khách này, tạm dừng gửi; chỉ kiểm tra slot mỗi 10 phút; xác nhận có chỗ mới thử lại khách này.'
    );
    return { capacityBlocked: true };
}

async function sendInvite(session, job, config, manual = false) {
    if (!manual && !withinHours()) return deferUntilMorning(session, job);
    if (!(await validateJob(session, job))) return;
    if (!(await hasInviteCapacity(session))) {
        if ((await slotGate.status(session.accountId)).blocked) return holdForCapacity(session, job);
        await finish(session, job, 'waiting', 'Chưa đọc được số lời mời; tạm dừng trước khi thử lại.', {
            stage: 'status',
            delay: 300,
            error: true
        });
        return { capacityBlocked: true };
    }
    const [reserve] = await db.query(
        `UPDATE gb_zalo_friend_queue_settings SET
        invite_count = IF(invite_day = DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 HOUR)), invite_count, 0) + 1,
        invite_day = DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 HOUR))
        WHERE account_id = ? AND (enabled = 1 OR ? = 1) AND (paused_until IS NULL OR paused_until <= UTC_TIMESTAMP())`,
        [session.accountId, manual ? 1 : 0]
    );
    if (!reserve.affectedRows) return finish(session, job, 'waiting', 'Hàng chờ đang tạm dừng, chưa gửi lời mời.');
    if (!manual && !withinHours()) return deferUntilMorning(session, job, true);
    await db.query(
        'UPDATE gb_zalo_friend_queue SET invite_attempted_at = UTC_TIMESTAMP() WHERE account_id = ? AND job_key = ?',
        [session.accountId, job.job_key]
    );
    await event(session.accountId, job.job_key, 'Đang gửi lời mời kết bạn.');
    const idsBeforeSend = capacity.cachedIds(session);
    let slotReserved = false;
    try {
        if (!(await require('./zaloConnection').isSavedSessionCurrent(session)))
            throw new Error('Kết nối Zalo đã thay đổi.');
        if (!manual && !withinHours()) return deferUntilMorning(session, job, true);
        if (!(await slotGate.reserve(session))) return holdForCapacity(session, job, true, idsBeforeSend);
        slotReserved = true;
        if (!manual && !withinHours()) {
            await slotGate.refund(session);
            return deferUntilMorning(session, job, true);
        }
        await session.api.sendFriendRequest(greeting, job.uid);
        capacity.sent(session, job.uid);
        await slotGate.sent(session, job.uid);
        await db.query(
            'UPDATE gb_zalo_friend_queue SET invite_sent_at = UTC_TIMESTAMP(3) WHERE account_id = ? AND job_key = ?',
            [session.accountId, job.job_key]
        );
        await finish(session, job, 'sent', 'Zalo đã nhận lời mời kết bạn. Chờ khách đồng ý.');
    } catch (error) {
        capacity.invalidate(session.accountId);
        if (explicitlyFull(error)) return holdForCapacity(session, job, true, idsBeforeSend);
        if (slotReserved && [225, 222].includes(Number(error.code))) await slotGate.refund(session);
        if (Number(error.code) === 225) return finish(session, job, 'friends', 'Zalo xác nhận đã là bạn.');
        if (Number(error.code) === 222)
            return finish(session, job, 'pending_request', 'Zalo xác nhận đã có lời mời/đã tiếp nhận quan hệ bạn bè.');
        await finish(
            session,
            job,
            'waiting',
            'Chưa xác nhận kết quả gửi: ' + details(error) + '. Chờ kiểm tra lại, không tự gửi lại.',
            { stage: 'status', delay: 600, error: true }
        );
        if (limited(error)) await pauseForLimit(session, error);
    }
}

const limited = error =>
    Number(error?.code) === 429 ||
    /too many|rate.?limit|captcha|spam|quá nhiều|thường xuyên|tạm khóa/i.test(details(error));
async function pauseForLimit(session, error) {
    await db.query(
        "UPDATE gb_zalo_friend_queue_settings SET paused_until = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 30 MINUTE), pause_reason = 'rate_limit' WHERE account_id = ?",
        [session.accountId]
    );
    await event(session.accountId, 'system', 'Zalo có dấu hiệu giới hạn. Tự nghỉ 30 phút: ' + details(error));
}

// Manual admin actions use the same lock, capacity and durable attempt marker
// as the automatic worker. Clicking explicitly may run outside automatic hours.
async function inviteNow(session, uid) {
    const zalo = require('./zaloConnection');
    if (!idOk(session?.accountId) || !idOk(uid) || uid === session.accountId) {
        throw new zalo.ZaloActionError(400, 'Chọn tài khoản khách Zalo hợp lệ.');
    }
    const conn = await db.getConnection();
    const lockName = 'gb_zalo_friend_' + createHash('sha256').update(session.accountId).digest('hex').slice(0, 32);
    let locked = false;
    let job;
    try {
        const [[lock]] = await conn.query('SELECT GET_LOCK(?, 0) AS acquired', [lockName]);
        if (Number(lock.acquired) !== 1)
            throw new zalo.ZaloActionError(409, 'GB đang xử lý kết bạn. Vui lòng bấm lại sau vài giây.');
        locked = true;
        if (!(await zalo.isSavedSessionCurrent(session)))
            throw new zalo.ZaloActionError(409, 'Kết nối Zalo đã thay đổi. Hãy tải lại.');
        const config = await settings(session.accountId);
        if ((await slotGate.status(session.accountId)).blocked)
            throw new zalo.ZaloActionError(409, 'Zalo đang đầy lời mời. Chờ kiểm tra slot mỗi 10 phút; chưa gửi lại.');
        const [[pause]] = await db.query(
            'SELECT account_id FROM gb_zalo_friend_queue_settings WHERE account_id = ? AND paused_until > UTC_TIMESTAMP()',
            [session.accountId]
        );
        if (pause)
            throw new zalo.ZaloActionError(
                409,
                'Zalo đang tạm nghỉ do giới hạn hoặc chờ kiểm tra số lời mời. Hãy thử lại sau.'
            );
        const [[existing]] = await db.query(
            'SELECT * FROM gb_zalo_friend_queue WHERE account_id = ? AND uid = ? LIMIT 1',
            [session.accountId, uid]
        );
        if (existing?.state === 'working')
            throw new zalo.ZaloActionError(409, 'Khách này đang được xử lý. Hãy chờ cập nhật trạng thái.');
        job = existing || { job_key: 'u:' + uid, uid, stage: 'status' };
        if (!existing)
            await db.query(
                `INSERT INTO gb_zalo_friend_queue (account_id, job_key, uid, stage, state, next_attempt_at, updated_at)
            VALUES (?, ?, ?, 'status', 'waiting', UTC_TIMESTAMP(), UTC_TIMESTAMP())`,
                [session.accountId, job.job_key, uid]
            );
        await db.query(
            "UPDATE gb_zalo_friend_queue SET state = 'working', stage = 'status', lease_until = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 MINUTE), updated_at = UTC_TIMESTAMP() WHERE account_id = ? AND job_key = ?",
            [session.accountId, job.job_key]
        );
        job.stage = 'status';
        await event(session.accountId, job.job_key, 'Admin bấm kết bạn trực tiếp. Kiểm tra quan hệ trước khi gửi.');
        const active = await checkStatus(session, job, true);
        if (active?.stage === 'invite') await sendInvite(session, active, config, true);
        const [[result]] = await db.query(
            'SELECT state, last_error FROM gb_zalo_friend_queue WHERE account_id = ? AND job_key = ?',
            [session.accountId, job.job_key]
        );
        const messages = {
            friends: 'Đã là bạn bè trên Zalo.',
            pending_request: 'Đã có lời mời kết bạn đang chờ.',
            sent: 'Đã gửi lời mời kết bạn. Chờ khách đồng ý.'
        };
        if (!messages[result?.state]) {
            const snapshot = capacity.status(session.accountId);
            const reason =
                snapshot.count >= snapshot.limit
                    ? 'Đã đủ ' + snapshot.limit + ' lời mời chưa được chấp nhận. Chưa thể gửi thêm.'
                    : snapshot.error;
            throw new zalo.ZaloActionError(
                409,
                result?.last_error || reason || 'Chưa gửi lời mời. Kiểm tra tiến độ kết bạn hoặc thử lại sau.'
            );
        }
        return { accountId: session.accountId, uid, state: result.state, message: messages[result.state] };
    } catch (error) {
        if (job)
            await db.query(
                `UPDATE gb_zalo_friend_queue SET state = 'waiting', stage = 'status', lease_until = NULL,
            next_attempt_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 10 MINUTE), last_error = ?, updated_at = UTC_TIMESTAMP()
            WHERE account_id = ? AND job_key = ? AND state = 'working'`,
                [details(error), session.accountId, job.job_key]
            );
        if (limited(error)) await pauseForLimit(session, error);
        throw error;
    } finally {
        try {
            if (locked) await conn.query('SELECT RELEASE_LOCK(?)', [lockName]);
        } finally {
            conn.release();
        }
    }
}

async function pace(session, config, jobKey) {
    const count = Number(config.batch_count) + 1,
        resting = count >= Number(config.batch_size);
    const delay = resting
        ? randomInt(Number(config.rest_min_seconds), Number(config.rest_max_seconds) + 1)
        : randomInt(Number(config.gap_min_seconds), Number(config.gap_max_seconds) + 1);
    sleepUntil.set(session.accountId, Date.now() + delay * 1000);
    await db.query(
        'UPDATE gb_zalo_friend_queue_settings SET batch_count = ?, next_api_at = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? SECOND) WHERE account_id = ?',
        [resting ? 0 : count, delay, session.accountId]
    );
    await event(
        session.accountId,
        jobKey,
        resting
            ? 'Đã xử lý đủ ' + config.batch_size + ' khách, nghỉ ngẫu nhiên ' + delay + ' giây.'
            : 'Nghỉ ngẫu nhiên ' + delay + ' giây trước khách tiếp theo.'
    );
}
async function capacityChanged(session) {
    capacity.invalidate(session.accountId);
    await db.query(
        "UPDATE gb_zalo_friend_queue_settings SET paused_until = NULL, pause_reason = NULL WHERE account_id = ? AND capacity_snapshot IS NULL AND pause_reason IN ('capacity','capacity_error','capacity_remote')",
        [session.accountId]
    );
    sleepUntil.delete(session.accountId);
}

async function tick(session) {
    const health = state => tickHealth.set(session.accountId, { state, updatedAt: Date.now() });
    health('starting');
    if (!withinHours()) {
        health('outside_hours');
        return;
    }
    if ((sleepUntil.get(session.accountId) || 0) > Date.now()) {
        health('pacing');
        return;
    }
    const zalo = require('./zaloConnection');
    if (!(await zalo.isSavedSessionCurrent(session))) {
        health('session_changed');
        return;
    }
    health('database_lock');
    const conn = await db.getConnection();
    const lockName = 'gb_zalo_friend_' + createHash('sha256').update(session.accountId).digest('hex').slice(0, 32);
    let locked = false;
    try {
        const [[lock]] = await conn.query('SELECT GET_LOCK(?, 0) AS acquired', [lockName]);
        if (Number(lock.acquired) !== 1) {
            health('busy');
            return;
        }
        locked = true;
        health('settings');
        const config = await settings(session.accountId);
        await db.query(
            `UPDATE gb_zalo_friend_queue SET state = 'waiting',
            stage = IF(withdraw_attempted_at IS NOT NULL, 'withdraw', IF(invite_attempted_at IS NULL, stage, 'status')), lease_until = NULL,
            last_error = 'Khôi phục sau gián đoạn; kiểm tra lại trước khi thực hiện.', updated_at = UTC_TIMESTAMP()
            WHERE account_id = ? AND state = 'working' AND lease_until < UTC_TIMESTAMP()`,
            [session.accountId]
        );
        if (!Number(config.enabled)) {
            sleepUntil.set(session.accountId, Date.now() + 5000);
            return;
        }
        const [[ready]] = await db.query(
            `SELECT account_id FROM gb_zalo_friend_queue_settings
            WHERE account_id = ? AND enabled = 1 AND next_api_at <= UTC_TIMESTAMP(3)
              AND (paused_until IS NULL OR paused_until <= UTC_TIMESTAMP() OR pause_reason = 'capacity')`,
            [session.accountId]
        );
        if (!ready) {
            health('paused');
            sleepUntil.set(session.accountId, Date.now() + Math.max(100, Number(config.wait_ms) || 1000));
            return;
        }
        let gate;
        try {
            gate = await slotGate.poll(session);
        } catch (error) {
            if (limited(error)) await pauseForLimit(session, error);
            sleepUntil.set(session.accountId, Date.now() + 600000);
            return;
        }
        if (gate.blocked) {
            health('waiting_slot');
            if (gate.checked) {
                const expired = await require('./zaloFriendRecycle').step(session, { allowWithdraw: true });
                if (expired?.error && limited(expired.error)) await pauseForLimit(session, expired.error);
                if (expired?.slotFreed) {
                    await slotGate.release(session, expired.uid);
                    await pace(session, config, expired.jobKey);
                    return;
                }
                await event(
                    session.accountId,
                    'system',
                    'Chưa xác nhận có slot kết bạn trống. Giữ nguyên khách đang chờ, kiểm tra lại sau 10 phút.'
                );
            }
            sleepUntil.set(session.accountId, Date.now() + Math.max(1000, gate.waitMs || 600000));
            return;
        }
        let recycled;
        try {
            if (!withinHours()) return;
            health('reading_pending');
            const snapshot = await capacity.check(session);
            // Refill an open slot before withdrawing the next expired invitation.
            recycled =
                snapshot.count >= snapshot.limit
                    ? await require('./zaloFriendRecycle').step(session, { allowWithdraw: true })
                    : null;
        } catch (error) {
            capacity.invalidate(session.accountId);
            if (limited(error)) await pauseForLimit(session, error);
            else {
                await db.query(
                    "UPDATE gb_zalo_friend_queue_settings SET paused_until = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 MINUTE), pause_reason = 'capacity_error' WHERE account_id = ?",
                    [session.accountId]
                );
                await event(
                    session.accountId,
                    'system',
                    'Chưa đối chiếu được lời mời đang gửi. Tạm dừng một phút trước khi kiểm tra lại.'
                );
            }
            return;
        }
        if (recycled) {
            if (recycled.error && limited(recycled.error)) await pauseForLimit(session, recycled.error);
            await pace(session, config, recycled.jobKey);
            return;
        }
        if (!(await hasInviteCapacity(session))) return;
        await seed(session, config);
        if (!withinHours()) return;
        const [[held]] = await db.query(
            "SELECT job_key FROM gb_zalo_friend_queue WHERE account_id=? AND state='waiting' AND capacity_wait_at IS NOT NULL ORDER BY capacity_wait_at,job_key LIMIT 1",
            [session.accountId]
        );
        const [[job]] = await db.query(
            `SELECT q.*, CAST(q.priority_message_id AS CHAR) AS priority_message_id, CAST(q.customer_id AS CHAR) AS customer_id FROM gb_zalo_friend_queue q JOIN gb_zalo_friend_queue_settings s ON s.account_id = q.account_id
            WHERE q.account_id = ? AND q.state = 'waiting' AND q.next_attempt_at <= UTC_TIMESTAMP() AND q.withdraw_attempted_at IS NULL AND q.pending_seen_at IS NULL
              AND (? IS NULL OR q.job_key=?)
            ORDER BY (q.capacity_wait_at IS NOT NULL) DESC, q.capacity_wait_at, (q.requeued_at IS NOT NULL), q.requeued_at, q.priority_message_id DESC, q.customer_id DESC, q.job_key LIMIT 1`,
            [session.accountId, held?.job_key || null, held?.job_key || null]
        );
        if (!job) {
            // Still retire expired requests if there are no ready customers to refill with.
            let expired;
            try {
                expired = await require('./zaloFriendRecycle').step(session, { allowWithdraw: true });
            } catch (error) {
                if (limited(error)) await pauseForLimit(session, error);
                else {
                    await db.query(
                        "UPDATE gb_zalo_friend_queue_settings SET paused_until = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 MINUTE), pause_reason = 'capacity_error' WHERE account_id = ?",
                        [session.accountId]
                    );
                }
                return;
            }
            if (expired) {
                if (expired.error && limited(expired.error)) await pauseForLimit(session, expired.error);
                await pace(session, config, expired.jobKey);
            } else sleepUntil.set(session.accountId, Date.now() + 30000);
            return;
        }
        await db.query(
            "UPDATE gb_zalo_friend_queue SET state = 'working', lease_until = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 MINUTE), updated_at = UTC_TIMESTAMP() WHERE account_id = ? AND job_key = ?",
            [session.accountId, job.job_key]
        );
        await event(
            session.accountId,
            job.job_key,
            'Bắt đầu bước ' +
                ({ lookup: 'tra số', status: 'kiểm tra kết bạn', invite: 'gửi lời mời' }[job.stage] || job.stage)
        );
        let active = job,
            capacityStopped = false;
        try {
            if (!(await zalo.isSavedSessionCurrent(session))) throw new Error('Kết nối Zalo đã thay đổi.');
            if (active.stage === 'lookup') active = await resolveUid(session, active);
            if (active?.stage === 'status') active = await checkStatus(session, active);
            if (active?.stage === 'invite')
                capacityStopped = Boolean((await sendInvite(session, active, config))?.capacityBlocked);
        } catch (error) {
            const failedJob = active || job;
            const attempts = Math.min(10, Number(job.attempts) + 1);
            await db.query('UPDATE gb_zalo_friend_queue SET attempts = ? WHERE account_id = ? AND job_key = ?', [
                attempts,
                session.accountId,
                job.job_key
            ]);
            await finish(session, failedJob, attempts >= 3 ? 'failed' : 'waiting', details(error), {
                delay: 300 * attempts,
                error: true
            });
            if (failedJob.stage === 'lookup' && job.customer_id) {
                const [[customer]] = await db.query(`SELECT ${customerFields} FROM khachhang k WHERE k.id = ?`, [
                    String(job.customer_id)
                ]);
                if (customer)
                    await capability.lookupFailure(
                        session,
                        customer,
                        'lookup_error',
                        'Tra Zalo chưa thành công: ' + details(error)
                    );
            }
            if (limited(error)) await pauseForLimit(session, error);
        } finally {
            if (!capacityStopped) await pace(session, config, job.job_key);
        }
    } finally {
        try {
            if (locked) await conn.query('SELECT RELEASE_LOCK(?)', [lockName]);
        } finally {
            conn.release();
        }
    }
}

async function account() {
    const [[row]] = await db.query(
        'SELECT zalo_user_id FROM gb_zalo_connection WHERE id = 1 AND credentials_enc IS NOT NULL'
    );
    if (!idOk(row?.zalo_user_id))
        throw new (require('./zaloConnection').ZaloActionError)(409, 'Chưa kết nối tài khoản Zalo.');
    return row.zalo_user_id;
}

async function progress() {
    const accountId = await account();
    const config = await settings(accountId);
    const [counts] = await db.query(
        'SELECT state, COUNT(*) AS count FROM gb_zalo_friend_queue WHERE account_id = ? GROUP BY state',
        [accountId]
    );
    const [current] = await db.query(
        "SELECT q.*, CAST(q.priority_message_id AS CHAR) AS priority_message_id, CAST(q.customer_id AS CHAR) AS customer_id, k.zalo_can_message, k.zalo_message_status, k.zalo_message_note, m.timestamp AS messenger_timestamp FROM gb_zalo_friend_queue q LEFT JOIN khachhang k ON k.id = q.customer_id LEFT JOIN messaging m ON m.id = q.priority_message_id WHERE q.account_id = ? AND q.state = 'working' ORDER BY q.updated_at DESC LIMIT 1",
        [accountId]
    );
    const [waiting] = await db.query(
        "SELECT q.*, CAST(q.priority_message_id AS CHAR) AS priority_message_id, CAST(q.customer_id AS CHAR) AS customer_id, k.zalo_can_message, k.zalo_message_status, k.zalo_message_note, m.timestamp AS messenger_timestamp FROM gb_zalo_friend_queue q LEFT JOIN khachhang k ON k.id = q.customer_id LEFT JOIN messaging m ON m.id = q.priority_message_id WHERE q.account_id = ? AND q.state = 'waiting' AND q.pending_seen_at IS NULL AND q.withdraw_attempted_at IS NULL ORDER BY (q.capacity_wait_at IS NOT NULL) DESC, q.capacity_wait_at, (q.requeued_at IS NOT NULL), q.requeued_at, q.priority_message_id DESC, q.customer_id DESC LIMIT 10",
        [accountId]
    );
    const [recent] = await db.query(
        "SELECT q.*, CAST(q.priority_message_id AS CHAR) AS priority_message_id, CAST(q.customer_id AS CHAR) AS customer_id, k.zalo_can_message, k.zalo_message_status, k.zalo_message_note, m.timestamp AS messenger_timestamp FROM gb_zalo_friend_queue q LEFT JOIN khachhang k ON k.id = q.customer_id LEFT JOIN messaging m ON m.id = q.priority_message_id WHERE q.account_id = ? AND q.state NOT IN ('working','waiting') ORDER BY q.updated_at DESC LIMIT 10",
        [accountId]
    );
    const [events] = await db.query(
        'SELECT CAST(e.id AS CHAR) AS id, e.job_key, e.detail, e.created_at, q.customer_name, CAST(q.customer_id AS CHAR) AS customer_id, q.phone FROM gb_zalo_friend_queue_events e LEFT JOIN gb_zalo_friend_queue q ON q.account_id = e.account_id AND q.job_key = e.job_key WHERE e.account_id = ? ORDER BY e.id DESC LIMIT 80',
        [accountId]
    );
    const [[recycling]] = await db.query(
        'SELECT COALESCE(SUM(recycle_count), 0) AS recycled FROM gb_zalo_friend_queue WHERE account_id = ?',
        [accountId]
    );
    const slot = await slotGate.status(accountId);
    delete config.capacity_snapshot;
    return {
        accountId,
        config,
        counts,
        current,
        waiting,
        recent,
        events,
        slot,
        listener: require('./zaloCustomerChat').getListenerHealth(),
        tick: tickHealth.get(accountId) || null,
        recycling: { days: 3, recycled: Number(recycling.recycled) },
        schedule: getFriendWindow(Date.now()),
        capacity: capacity.status(accountId)
    };
}

async function configure(body) {
    const accountId = await account();
    await settings(accountId);
    if (typeof body.enabled !== 'boolean')
        throw new (require('./zaloConnection').ZaloActionError)(400, 'Trạng thái hàng chờ không hợp lệ.');
    await db.query('UPDATE gb_zalo_friend_queue_settings SET enabled = ? WHERE account_id = ?', [
        body.enabled ? 1 : 0,
        accountId
    ]);
    sleepUntil.delete(accountId);
    await event(
        accountId,
        'system',
        body.enabled
            ? 'Admin đã bật hàng chờ: nghỉ 10–15 giây/khách, đủ 10 khách nghỉ 1–2 phút.'
            : 'Admin đã tạm dừng hàng chờ.'
    );
}

async function retryFailed() {
    const accountId = await account();
    const [result] = await db.query(
        `UPDATE gb_zalo_friend_queue SET state = 'waiting',
        stage = IF(withdraw_attempted_at IS NOT NULL, 'withdraw', IF(uid IS NULL, 'lookup', 'status')), attempts = 0, withdraw_attempts = 0, next_attempt_at = UTC_TIMESTAMP(),
        last_error = NULL, lease_until = NULL, updated_at = UTC_TIMESTAMP()
        WHERE account_id = ? AND state IN ('failed','not_found','withdraw_failed')`,
        [accountId]
    );
    await event(accountId, 'system', 'Admin xếp thử lại ' + result.affectedRows + ' lượt tra lỗi.');
    return { count: result.affectedRows };
}

async function friendAccepted(session, uid) {
    await capacityChanged(session);
    const [[job]] = await db.query(
        'SELECT job_key FROM gb_zalo_friend_queue WHERE account_id = ? AND uid = ? LIMIT 1',
        [session.accountId, uid]
    );
    if (!job) return;
    const [result] = await db.query(
        `UPDATE gb_zalo_friend_queue SET state = 'friends', stage = 'status', last_error = NULL,
        pending_seen_at = NULL, capacity_wait_at = NULL, withdraw_attempted_at = NULL, withdraw_attempts = 0, lease_until = NULL, updated_at = UTC_TIMESTAMP() WHERE account_id = ? AND job_key = ? AND state <> 'friends'`,
        [session.accountId, job.job_key]
    );
    if (result.affectedRows) await event(session.accountId, job.job_key, 'Zalo thông báo đã trở thành bạn bè.');
}

module.exports = { inviteNow, enqueueUid, tick, progress, configure, retryFailed, friendAccepted, capacityChanged };
