'use strict';
const EXPIRY_MS = 3 * 86400000;
function sentTime(value, now = Date.now()) {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    let n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return null;
    if (n < 1e12) n *= 1000;
    if (n < Date.UTC(2000, 0, 1) || n > now + 300000) return null;
    return new Date(n).toISOString().slice(0, 23).replace('T', ' ');
}
function relationship(value) {
    const raw = [value?.is_friend, value?.is_requested, value?.is_requesting];
    if (raw.some(v => ![0, 1, '0', '1'].includes(v))) throw Error('Zalo chưa trả đủ trạng thái kết bạn.');
    return { friend: Number(raw[0]) === 1, pending: Number(raw[1]) === 1 || Number(raw[2]) === 1 };
}
function createRecycler({ db, capacity, allowed, current, now = () => Date.now() }) {
    const synchronized = new Map();
    const log = (account, key, text) =>
        db.query(
            'INSERT INTO gb_zalo_friend_queue_events (account_id,job_key,detail,created_at) VALUES(?,?,?,UTC_TIMESTAMP())',
            [account, key, text.slice(0, 500)]
        );
    async function live(session) {
        return allowed() && (await current(session));
    }
    async function sync(session, list) {
        const version = session.encrypted + ':' + list.snapshot.checkedAt;
        if (synchronized.get(session.accountId) === version) return;
        const entries = Object.entries(list.requests),
            uids = entries.map(([uid]) => uid);
        const [known] = uids.length
            ? await db.query(
                  'SELECT CAST(id AS CHAR) AS id,CAST(zaloid AS CHAR) AS uid,fbname,zalo_phone AS phone FROM khachhang WHERE zalo_account_id=? AND zaloid IN (?)',
                  [session.accountId, uids]
              )
            : [[]];
        const customers = new Map(known.map(c => [c.uid, c]));
        for (const [uid, info] of entries) {
            const c = customers.get(uid),
                name = String(c?.fbname || info.displayName || info.zaloName || 'Khách Zalo').slice(0, 255);
            const stamp = sentTime(info.fReqInfo?.time, now());
            // Store provider age in the same clock domain as the existing SQL queue.
            const age = stamp === null ? null : Math.max(0, now() - Date.parse(stamp.replace(' ', 'T') + 'Z')) * 1000;
            await db.query(
                `INSERT INTO gb_zalo_friend_queue
    (account_id,job_key,customer_id,customer_name,phone,uid,stage,state,invite_sent_at,pending_seen_at,next_attempt_at,updated_at)
    VALUES(?,?,?,?,?,?,'status','pending_request',IF(? IS NULL,NULL,DATE_SUB(UTC_TIMESTAMP(3),INTERVAL ? MICROSECOND)),UTC_TIMESTAMP(3),UTC_TIMESTAMP(),UTC_TIMESTAMP())
    ON DUPLICATE KEY UPDATE
     invite_sent_at=CASE WHEN VALUES(invite_sent_at) IS NULL THEN invite_sent_at WHEN invite_sent_at IS NULL THEN VALUES(invite_sent_at) ELSE GREATEST(invite_sent_at,VALUES(invite_sent_at)) END,
     pending_seen_at=COALESCE(pending_seen_at,UTC_TIMESTAMP(3)),capacity_wait_at=NULL,
     customer_name=IF(customer_name IS NULL OR customer_name='',VALUES(customer_name),customer_name),
     state=IF(state IN ('waiting','uncertain','failed','not_found') AND withdraw_attempted_at IS NULL,'pending_request',state),
     stage=IF(stage='lookup','status',stage)`,
                [session.accountId, 'u:' + uid, c?.id || null, name, c?.phone || null, uid, age, age]
            );
        }
        synchronized.set(session.accountId, version);
    }
    async function friends(session, job) {
        await db.query(
            `UPDATE gb_zalo_friend_queue SET state='friends',stage='status',capacity_wait_at=NULL,last_error=NULL,lease_until=NULL,pending_seen_at=NULL,
   withdraw_attempted_at=NULL,withdraw_attempts=0,updated_at=UTC_TIMESTAMP() WHERE account_id=? AND job_key=?`,
            [session.accountId, job.job_key]
        );
        capacity.invalidate(session.accountId);
        await log(session.accountId, job.job_key, 'Khách đã là bạn bè; giữ nguyên quan hệ, không thu hồi lời mời.');
    }
    async function requeue(session, job, reason) {
        const [result] = await db.query(
            `UPDATE gb_zalo_friend_queue SET state='waiting',stage='status',invite_attempted_at=NULL,invite_sent_at=NULL,
   pending_seen_at=NULL,capacity_wait_at=NULL,withdraw_attempted_at=NULL,withdraw_attempts=0,lease_until=NULL,last_error=NULL,attempts=0,
   requeued_at=UTC_TIMESTAMP(3),recycle_count=recycle_count+1,next_attempt_at=DATE_ADD(UTC_TIMESTAMP(),INTERVAL ? SECOND),updated_at=UTC_TIMESTAMP()
   WHERE account_id=? AND job_key=? AND state<>'friends'`,
            [Math.max(0, Math.ceil((EXPIRY_MS - Number(job.age_ms || 0)) / 1000)), session.accountId, job.job_key]
        );
        if (result.affectedRows)
            await log(session.accountId, job.job_key, reason + ' Đưa khách xuống cuối hàng chờ để kết bạn lại sau.');
    }
    async function pendingIncoming(session, job) {
        await db.query(
            `UPDATE gb_zalo_friend_queue SET state=IF(withdraw_attempted_at IS NULL,'pending_request','withdraw_uncertain'),
   stage=IF(withdraw_attempted_at IS NULL,'status','withdraw'),lease_until=NULL,next_attempt_at=DATE_ADD(UTC_TIMESTAMP(),INTERVAL 1 MINUTE),
   last_error='Zalo còn báo quan hệ đang chờ; tiếp tục kiểm tra trước khi mời lại.',updated_at=UTC_TIMESTAMP()
   WHERE account_id=? AND job_key=? AND state<>'friends'`,
            [session.accountId, job.job_key]
        );
        if (!job.last_error)
            await log(
                session.accountId,
                job.job_key,
                'Danh sách gửi đã trống nhưng quan hệ vẫn đang chờ; chưa mời lại và không thu hồi lời mời theo chiều ngược lại.'
            );
    }
    async function settleMissing(session, job, list) {
        const state = relationship(await session.api.getFriendRequestStatus(job.uid));
        if (!(await live(session))) return;
        if (state.friend) return friends(session, job);
        if (state.pending) return pendingIncoming(session, job);
        return requeue(
            session,
            job,
            job.withdraw_attempted_at
                ? 'Đã xác nhận lời mời đã được gỡ khỏi Zalo.'
                : 'Zalo xác nhận không còn lời mời đang gửi.'
        );
    }
    async function step(session, { allowWithdraw = true } = {}) {
        if (!(await live(session))) return null;
        let list = await capacity.pending(session);
        await sync(session, list);
        const ids = Object.keys(list.requests);
        const inList = ids.length ? ids : ['0'];
        const [[job]] = await db.query(
            `SELECT q.*,CAST(q.customer_id AS CHAR) AS customer_id,
   TIMESTAMPDIFF(MICROSECOND,COALESCE(GREATEST(invite_sent_at,invite_attempted_at),invite_sent_at,IF(pending_seen_at IS NOT NULL,pending_seen_at,invite_attempted_at)),UTC_TIMESTAMP(3))/1000 AS age_ms,
   TIMESTAMPDIFF(SECOND,withdraw_attempted_at,UTC_TIMESTAMP()) AS withdraw_wait_seconds
   FROM gb_zalo_friend_queue q WHERE account_id=? AND uid IS NOT NULL
    AND state IN ('sent','pending_request','waiting','uncertain','withdraw_uncertain')
    AND COALESCE(invite_sent_at,invite_attempted_at,pending_seen_at) IS NOT NULL
    AND next_attempt_at<=UTC_TIMESTAMP()
    AND (uid NOT IN (?) OR (?=1 AND TIMESTAMPDIFF(MICROSECOND,COALESCE(GREATEST(invite_sent_at,invite_attempted_at),invite_sent_at,IF(pending_seen_at IS NOT NULL,pending_seen_at,invite_attempted_at)),UTC_TIMESTAMP(3))>=?))
    AND (withdraw_attempted_at IS NULL OR uid NOT IN (?) OR TIMESTAMPDIFF(SECOND,withdraw_attempted_at,UTC_TIMESTAMP())>=300)
   ORDER BY (withdraw_attempted_at IS NOT NULL) DESC,age_ms DESC,job_key LIMIT 1`,
            [session.accountId, inList, allowWithdraw ? 1 : 0, EXPIRY_MS * 1000, inList]
        );
        if (!job) return null;
        const outcome = { jobKey: job.job_key, uid: job.uid };
        try {
            if (!(await live(session))) return null;
            if (!Object.hasOwn(list.requests, job.uid)) {
                await settleMissing(session, job, list);
                return outcome;
            }
            // Recheck against Zalo immediately before a destructive request, never rely on a cached roster.
            list = await capacity.pending(session, { force: true });
            if (!(await live(session))) return null;
            if (!Object.hasOwn(list.requests, job.uid)) {
                await settleMissing(session, job, list);
                return outcome;
            }
            const state = relationship(await session.api.getFriendRequestStatus(job.uid));
            if (!(await live(session))) return null;
            if (state.friend) {
                await friends(session, job);
                return outcome;
            }
            const rosterTime = sentTime(list.requests[job.uid].fReqInfo?.time, now());
            if (rosterTime && now() - Date.parse(rosterTime.replace(' ', 'T') + 'Z') < EXPIRY_MS) {
                await sync(session, list);
                return outcome;
            }
            if (Number(job.withdraw_attempts) >= 3) {
                await db.query(
                    "UPDATE gb_zalo_friend_queue SET state='withdraw_failed',lease_until=NULL,last_error='Thu hồi chưa thành công sau 3 lần; cần kiểm tra lại.',updated_at=UTC_TIMESTAMP() WHERE account_id=? AND job_key=? AND state<>'friends'",
                    [session.accountId, job.job_key]
                );
                await log(
                    session.accountId,
                    job.job_key,
                    'Chưa thu hồi được sau 3 lần kiểm tra. Tạm dừng riêng khách này; các khách khác tiếp tục khi còn chỗ.'
                );
                return outcome;
            }
            const [claim] = await db.query(
                `UPDATE gb_zalo_friend_queue SET state='working',stage='withdraw',withdraw_attempted_at=UTC_TIMESTAMP(3),
    withdraw_attempts=withdraw_attempts+1,lease_until=DATE_ADD(UTC_TIMESTAMP(),INTERVAL 5 MINUTE),updated_at=UTC_TIMESTAMP()
    WHERE account_id=? AND job_key=? AND state<>'friends'`,
                [session.accountId, job.job_key]
            );
            if (!claim.affectedRows) return outcome;
            await log(
                session.accountId,
                job.job_key,
                'Lời mời đã quá 3 ngày chưa được chấp nhận. Đang thu hồi trên Zalo.'
            );
            if (!(await live(session))) {
                await db.query(
                    "UPDATE gb_zalo_friend_queue SET state='withdraw_uncertain',next_attempt_at=UTC_TIMESTAMP(),lease_until=NULL WHERE account_id=? AND job_key=? AND state<>'friends'",
                    [session.accountId, job.job_key]
                );
                return outcome;
            }
            await session.api.undoFriendRequest(job.uid);
            capacity.invalidate(session.accountId);
            if (!(await live(session))) return outcome;
            list = await capacity.pending(session, { force: true });
            if (!(await live(session))) return outcome;
            if (Object.hasOwn(list.requests, job.uid))
                throw Error('Zalo vẫn còn lời mời sau khi thu hồi; chờ kiểm tra lại.');
            const finalState = relationship(await session.api.getFriendRequestStatus(job.uid));
            if (!(await live(session))) return outcome;
            if (finalState.friend) {
                await friends(session, job);
                outcome.slotFreed = list.snapshot.count < list.snapshot.limit;
            } else if (finalState.pending) await pendingIncoming(session, job);
            else {
                await requeue(
                    session,
                    { ...job, withdraw_attempted_at: true },
                    'Đã thu hồi lời mời quá 3 ngày trên Zalo.'
                );
                outcome.slotFreed = list.snapshot.count < list.snapshot.limit;
            }
        } catch (error) {
            capacity.invalidate(session.accountId);
            await db.query(
                `UPDATE gb_zalo_friend_queue SET state=IF(withdraw_attempted_at IS NULL,'pending_request','withdraw_uncertain'),stage=IF(withdraw_attempted_at IS NULL,'status','withdraw'),
    next_attempt_at=DATE_ADD(UTC_TIMESTAMP(),INTERVAL 1 MINUTE),lease_until=NULL,last_error=?,updated_at=UTC_TIMESTAMP()
    WHERE account_id=? AND job_key=? AND state<>'friends'`,
                [
                    String(error?.message || error?.code || 'Chưa xác nhận được kết quả thu hồi.').slice(0, 480),
                    session.accountId,
                    job.job_key
                ]
            );
            await log(
                session.accountId,
                job.job_key,
                'Chưa xác nhận được việc thu hồi. Giữ mốc gửi cũ, kiểm tra lại trước khi mời lại.'
            );
            outcome.error = error;
        }
        return outcome;
    }
    return { step };
}
let singleton;
function service() {
    return (
        singleton ||
        (singleton = createRecycler({
            db: require('../../configs/DBConnection'),
            capacity: require('./zaloFriendCapacity'),
            allowed: () => require('./zaloFriendHours').getFriendWindow(Date.now()).allowed,
            current: session => require('./zaloConnection').isSavedSessionCurrent(session)
        }))
    );
}
module.exports = { EXPIRY_MS, sentTime, relationship, createRecycler, step: (...args) => service().step(...args) };
