'use strict';
const CHECK_SECONDS = 600;
function createGate({ db, capacity, live = async () => true }) {
    async function status(accountId) {
        const [[r]] = await db.query(
            `SELECT capacity_snapshot IS NOT NULL AND capacity_slots=0 AS blocked, capacity_snapshot IS NOT NULL AS tracking,capacity_slots,
   GREATEST(0,IFNULL(TIMESTAMPDIFF(MICROSECOND,UTC_TIMESTAMP(3),capacity_check_at)/1000,0)) AS wait_ms
   FROM gb_zalo_friend_queue_settings WHERE account_id=?`,
            [accountId]
        );
        return {
            blocked: Boolean(Number(r?.blocked)),
            tracking: Boolean(Number(r?.tracking)),
            permits: Number(r?.capacity_slots || 0),
            checkSeconds: CHECK_SECONDS,
            nextCheckAt: r?.blocked ? new Date(Date.now() + Number(r.wait_ms || 0)).toISOString() : null,
            waitMs: Number(r?.wait_ms || 0)
        };
    }
    async function hold(session, ids) {
        const baseline = Array.isArray(ids)
            ? ids.filter(x => typeof x === 'string' && /^[1-9]\d{0,63}$/.test(x))
            : null;
        const [r] = await db.query(
            `UPDATE gb_zalo_friend_queue_settings SET capacity_snapshot=IF(? IS NULL,COALESCE(capacity_snapshot,JSON_ARRAY()),?),
   capacity_slots=0,capacity_check_at=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 10 MINUTE),
   paused_until=IF(pause_reason='rate_limit',paused_until,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 10 MINUTE)),
   pause_reason=IF(pause_reason='rate_limit',pause_reason,'capacity_remote')
   WHERE account_id=?`,
            [
                baseline === null ? null : JSON.stringify(baseline),
                baseline === null ? null : JSON.stringify(baseline),
                session.accountId
            ]
        );
        return Boolean(r.affectedRows);
    }
    async function permit(session, count, baseline) {
        await db.query(
            `UPDATE gb_zalo_friend_queue_settings SET capacity_snapshot=?,capacity_slots=?,
   paused_until=IF(pause_reason IN ('capacity','capacity_remote','capacity_error'),NULL,paused_until),
   pause_reason=IF(pause_reason IN ('capacity','capacity_remote','capacity_error'),NULL,pause_reason)
   WHERE account_id=? AND capacity_snapshot IS NOT NULL`,
            [JSON.stringify(baseline), count, session.accountId]
        );
    }
    async function release(session, uid) {
        const [[r]] = await db.query(
            'SELECT capacity_snapshot,capacity_slots FROM gb_zalo_friend_queue_settings WHERE account_id=?',
            [session.accountId]
        );
        let previous = r.capacity_snapshot;
        if (typeof previous === 'string') previous = JSON.parse(previous);
        if (!Array.isArray(previous)) return;
        if (!previous.length) previous = capacity.cachedIds(session) || [];
        await permit(
            session,
            Number(r.capacity_slots || 0) + 1,
            previous.filter(x => x !== uid)
        );
    }
    async function reserve(session) {
        const state = await status(session.accountId);
        if (!state.tracking) return true;
        const [r] = await db.query(
            `UPDATE gb_zalo_friend_queue_settings SET capacity_slots=capacity_slots-1,
   capacity_check_at=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 10 MINUTE)
   WHERE account_id=? AND capacity_snapshot IS NOT NULL AND capacity_slots>0`,
            [session.accountId]
        );
        return Boolean(r.affectedRows);
    }
    async function sent(session, uid) {
        const [[r]] = await db.query('SELECT capacity_snapshot FROM gb_zalo_friend_queue_settings WHERE account_id=?', [
            session.accountId
        ]);
        let ids = r.capacity_snapshot;
        if (typeof ids === 'string') ids = JSON.parse(ids);
        if (!Array.isArray(ids)) return;
        if (!ids.includes(uid)) ids.push(uid);
        await db.query(
            'UPDATE gb_zalo_friend_queue_settings SET capacity_snapshot=?,capacity_check_at=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 10 MINUTE) WHERE account_id=? AND capacity_snapshot IS NOT NULL',
            [JSON.stringify(ids), session.accountId]
        );
    }
    async function refund(session) {
        await db.query(
            'UPDATE gb_zalo_friend_queue_settings SET capacity_slots=capacity_slots+1 WHERE account_id=? AND capacity_snapshot IS NOT NULL',
            [session.accountId]
        );
    }
    async function poll(session) {
        const state = await status(session.accountId);
        if (!state.blocked) return { ...state, checked: false };
        if (state.waitMs > 0 || !(await live(session))) return { ...state, checked: false };
        const [[r]] = await db.query('SELECT capacity_snapshot FROM gb_zalo_friend_queue_settings WHERE account_id=?', [
            session.accountId
        ]);
        let previous = r.capacity_snapshot;
        if (typeof previous === 'string') previous = JSON.parse(previous);
        if (!Array.isArray(previous)) throw Error('Mốc kiểm tra slot chưa hợp lệ.');
        // Claim the next polling window before contacting Zalo; errors/restarts never turn into rapid retries.
        const [claimed] = await db.query(
            `UPDATE gb_zalo_friend_queue_settings SET capacity_check_at=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 10 MINUTE)
   WHERE account_id=? AND capacity_snapshot IS NOT NULL AND (capacity_check_at IS NULL OR capacity_check_at<=UTC_TIMESTAMP(3))`,
            [session.accountId]
        );
        if (!claimed.affectedRows) return { blocked: true, checked: false, waitMs: CHECK_SECONDS * 1000 };
        const list = await capacity.pending(session, { force: true }),
            ids = Object.keys(list.requests);
        const freed = [];
        if (list.snapshot.count < list.snapshot.limit && previous.length > 0 && ids.length < previous.length) {
            // A smaller/stale count alone is not proof of an available slot after an explicit full response.
            const missing = previous.filter(uid => !Object.hasOwn(list.requests, uid)).slice(0, 3);
            for (const uid of missing) {
                if (!(await live(session))) break;
                const raw = await session.api.getFriendRequestStatus(uid);
                const flags = [raw?.is_friend, raw?.is_requested, raw?.is_requesting];
                if (flags.some(x => ![0, 1, '0', '1'].includes(x))) continue;
                if (Number(flags[0]) === 1 || (Number(flags[1]) === 0 && Number(flags[2]) === 0)) freed.push(uid);
            }
        }
        if (freed.length && (await live(session))) {
            const credited = freed.slice(0, Math.min(freed.length, previous.length - ids.length));
            await permit(
                session,
                credited.length,
                previous.filter(uid => !credited.includes(uid))
            );
            return { blocked: false, checked: true, waitMs: 0 };
        }
        if (!previous.length || list.snapshot.count >= list.snapshot.limit)
            await db.query(
                'UPDATE gb_zalo_friend_queue_settings SET capacity_snapshot=? WHERE account_id=? AND capacity_snapshot IS NOT NULL',
                [JSON.stringify(ids), session.accountId]
            );
        return { blocked: true, checked: true, waitMs: CHECK_SECONDS * 1000 };
    }
    return { status, hold, release, poll, reserve, sent, refund };
}
let singleton;
function service() {
    return (
        singleton ||
        (singleton = createGate({
            db: require('../../configs/DBConnection'),
            capacity: require('./zaloFriendCapacity'),
            live: async session =>
                require('./zaloFriendHours').getFriendWindow(Date.now()).allowed &&
                (await require('./zaloConnection').isSavedSessionCurrent(session))
        }))
    );
}
module.exports = {
    CHECK_SECONDS,
    createGate,
    status: (...a) => service().status(...a),
    hold: (...a) => service().hold(...a),
    release: (...a) => service().release(...a),
    poll: (...a) => service().poll(...a),
    reserve: (...a) => service().reserve(...a),
    sent: (...a) => service().sent(...a),
    refund: (...a) => service().refund(...a)
};
