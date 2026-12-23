'use strict';
const LIMIT = 100,
    REFRESH_MS = 30000,
    snapshots = new Map();
function entry(session) {
    let item = snapshots.get(session.accountId);
    if (!item || item.identity !== session.encrypted) {
        item = { identity: session.encrypted, ids: null, requests: null, checkedAt: 0, error: null };
        snapshots.set(session.accountId, item);
    }
    return item;
}
function status(accountId) {
    const item = snapshots.get(accountId);
    return {
        limit: LIMIT,
        count: item?.ids ? item.ids.size : null,
        checkedAt: item?.checkedAt || null,
        error: item?.error || null,
        refreshSeconds: REFRESH_MS / 1000
    };
}
async function check(session, { force = false } = {}) {
    const item = entry(session);
    if (!force && item.ids && Date.now() - item.checkedAt < REFRESH_MS) return status(session.accountId);
    try {
        let result;
        try {
            result = await session.api.getSentFriendRequest();
        } catch (error) {
            if (Number(error.code) !== 112) throw error;
            result = {};
        }
        if (
            !result ||
            typeof result !== 'object' ||
            Array.isArray(result) ||
            Object.entries(result).some(
                ([uid, value]) =>
                    !/^[1-9]\d{0,63}$/.test(uid) ||
                    !value ||
                    typeof value !== 'object' ||
                    (value.userId !== undefined && String(value.userId) !== uid)
            )
        )
            throw Error('Danh sách lời mời Zalo trả về không hợp lệ.');
        item.ids = new Set(Object.keys(result));
        item.requests = result;
        item.checkedAt = Date.now();
        item.error = null;
    } catch (error) {
        item.ids = null;
        item.requests = null;
        item.checkedAt = 0;
        item.error = 'Chưa đọc được số lời mời đang chờ. Tạm dừng gửi và kiểm tra lại sau.';
        throw error;
    }
    return status(session.accountId);
}
async function pending(session, options) {
    const snapshot = await check(session, options),
        item = entry(session);
    if (!Number.isInteger(snapshot.count) || !item.requests) throw Error('Chưa xác nhận được danh sách lời mời.');
    return { snapshot, requests: item.requests };
}
function sent(session, uid) {
    const item = entry(session);
    item.ids?.add(uid);
    if (item.requests) item.requests[uid] = { userId: uid, fReqInfo: { time: Date.now() } };
}
function invalidate(accountId) {
    snapshots.delete(accountId);
}
function cachedIds(session) {
    const item = snapshots.get(session.accountId);
    return item?.identity === session.encrypted && item.ids ? [...item.ids] : null;
}
module.exports = { cachedIds, check, pending, status, sent, invalidate, REFRESH_MS };
