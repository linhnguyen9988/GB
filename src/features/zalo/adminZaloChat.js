'use strict';
const { createHash } = require('node:crypto'),
    db = require('../../configs/DBConnection'),
    zalo = require('./zaloConnection');
const { readZaloContent } = require('./zaloMessageContent');
const valid = x => typeof x === 'string' && /^\d{1,64}$/.test(x);
const error = (status, message) => Object.assign(new Error(message), { status });
const seeded = new Map(),
    profileChecks = new Map(),
    profileRefreshes = new Map(),
    friendSyncAt = new Map(),
    friendSyncJobs = new Map();
async function account() {
    const [[r]] = await db.query('SELECT zalo_user_id FROM gb_zalo_connection WHERE id=1');
    const id = String(r?.zalo_user_id || '');
    if (!valid(id)) throw error(409, 'Chưa kết nối Zalo. Bạn đăng nhập trong tab Zalo.');
    return id;
}
function isLinked(row) {
    try {
        return (
            valid(String(row.userid)) && valid(String(row.pageid)) && zalo.normalizePhone(row.phone) === row.zalo_phone
        );
    } catch (_) {
        return false;
    }
}
async function links(accountId, uid) {
    const [rows] = await db.query(
        'SELECT CAST(id AS CHAR) khid,userid,pageid,fbname,phone,zalo_phone FROM khachhang WHERE zalo_account_id=? AND zaloid=? ORDER BY zalo_linked_at DESC,id DESC',
        [accountId, uid]
    );
    return rows
        .filter(isLinked)
        .map(r => ({
            khid: r.khid,
            customerId: String(r.userid),
            pageId: String(r.pageid),
            name: r.fbname || '',
            phone: r.phone || ''
        }));
}
async function seed(id) {
    if (Date.now() - (seeded.get(id) || 0) < 300000) return;
    await db.query(
        `INSERT IGNORE INTO gb_admin_zalo_threads (account_id,uid,display_name) SELECT zalo_account_id,zaloid,LEFT(COALESCE(fbname,''),255) FROM khachhang WHERE zalo_account_id=? AND zaloid REGEXP '^[0-9]{1,64}$'`,
        [id]
    );
    seeded.set(id, Date.now());
}
async function list(query = {}) {
    const __timing = Date.now();
    const id = await account();
    void seed(id).catch(() => {});
    const [[identity]] = await db.query('SELECT display_name FROM gb_zalo_connection WHERE id=1 AND zalo_user_id=?', [
        id
    ]);
    if (!identity) throw error(409, 'Tài khoản Zalo đã thay đổi.');
    const q = typeof query.q === 'string' ? query.q.trim().slice(0, 100) : '',
        offset = Math.min(5000, Math.max(0, Number.parseInt(query.offset, 10) || 0)),
        limit = 20;
    const [page] = await db.query(
        `SELECT uid,display_name,avatar,last_at,last_text FROM gb_admin_zalo_threads t WHERE t.account_id=? AND t.is_friend=1 AND (?='' OR t.uid LIKE CONCAT('%',?,'%') OR t.display_name LIKE CONCAT('%',?,'%') OR EXISTS (SELECT 1 FROM khachhang ks WHERE ks.zalo_account_id=t.account_id AND ks.zaloid=t.uid AND (ks.userid LIKE CONCAT('%',?,'%') OR ks.phone LIKE CONCAT('%',?,'%') OR ks.fbname LIKE CONCAT('%',?,'%') OR CONCAT('KH',ks.id) LIKE CONCAT('%',?,'%')))) ORDER BY t.last_at DESC,t.uid LIMIT ?,?`,
        [id, q, q, q, q, q, q, q, offset, limit]
    );
    const uids = page.map(r => r.uid);
    const [linkedRows] = uids.length
        ? await db.query(
              'SELECT CAST(id AS CHAR) khid,userid,pageid,fbname,phone,zalo_phone,zaloid uid FROM khachhang WHERE zalo_account_id=? AND zaloid IN (?) ORDER BY zalo_linked_at DESC,id DESC',
              [id, uids]
          )
        : [[]];
    const threads = new Map(
        page.map(r => [
            r.uid,
            {
                uid: r.uid,
                name: r.display_name || 'Người dùng Zalo',
                avatar: r.avatar || '',
                lastAt: Number(r.last_at) || 0,
                lastText: r.last_text || '',
                channel: 'zalo',
                links: []
            }
        ])
    );
    for (const r of linkedRows) {
        const item = threads.get(r.uid);
        if (item && isLinked(r))
            item.links.push({
                khid: r.khid,
                customerId: String(r.userid),
                pageId: String(r.pageid),
                name: r.fbname || '',
                phone: r.phone || ''
            });
    }
    //console.warn('[ZaloChatTiming] page+links',Date.now()-__timing);
    const [[totalRow]] = await db.query(
        `SELECT COUNT(*) total FROM gb_admin_zalo_threads t WHERE t.account_id=? AND t.is_friend=1 AND (?='' OR t.uid LIKE CONCAT('%',?,'%') OR t.display_name LIKE CONCAT('%',?,'%') OR EXISTS (SELECT 1 FROM khachhang ks WHERE ks.zalo_account_id=t.account_id AND ks.zaloid=t.uid AND (ks.userid LIKE CONCAT('%',?,'%') OR ks.phone LIKE CONCAT('%',?,'%') OR ks.fbname LIKE CONCAT('%',?,'%') OR CONCAT('KH',ks.id) LIKE CONCAT('%',?,'%'))))`,
        [id, q, q, q, q, q, q, q]
    );
    //console.warn('[ZaloChatTiming] total',Date.now()-__timing);
    return {
        success: true,
        accountId: id,
        accountName: identity.display_name || 'Zalo',
        threads: [...threads.values()],
        hasMore: offset + threads.size < Number(totalRow.total),
        total: Number(totalRow.total)
    };
}
async function history(uid, query = {}) {
    if (!valid(uid)) throw error(400, 'Cuộc trò chuyện không hợp lệ.');
    const id = await account(),
        mapped = await links(id, uid),
        params = [id, uid, id, uid];
    let sql = `SELECT CONCAT('r',LPAD(id,20,'0')) history_key,messid,message,image,template_json,is_echo,timestamp,'zalo' channel,sent_by_username,IF(is_echo=1,account_id,uid) sender,IF(is_echo=1,uid,account_id) recipient,NULL time,0 isread,NULL reply_to_mid,NULL reply_to_text,NULL reply_to_image,NULL reply_to_sender FROM gb_admin_zalo_messages WHERE account_id=? AND uid=? AND canonical_mid IS NULL`;
    const conditions = [];
    for (const l of mapped) {
        conditions.push('(sender=? AND recipient=?) OR (sender=? AND recipient=?)');
        params.push(l.customerId, l.pageId, l.pageId, l.customerId);
    }
    sql += ` UNION ALL SELECT CONCAT('m',LPAD(id,20,'0')) history_key,messid,message,image,template_json,is_echo,timestamp,COALESCE(channel,'facebook') channel,sent_by_username,sender,recipient,time,isread,reply_to_mid,reply_to_text,reply_to_image,reply_to_sender FROM messaging WHERE (channel='zalo' AND zalo_account_id=? AND zalo_thread_id=?)${conditions.length ? ` OR (COALESCE(channel,'facebook')<>'zalo' AND (${conditions.join(' OR ')}))` : ''}`;
    let outer = 'SELECT * FROM (' + sql + ') z';
    if (query.beforeTime !== undefined || query.beforeKey !== undefined) {
        if (
            typeof query.beforeTime !== 'string' ||
            !/^\d{1,16}$/.test(query.beforeTime) ||
            typeof query.beforeKey !== 'string' ||
            !/^[rm]\d{20}$/.test(query.beforeKey)
        )
            throw error(400, 'Mốc lịch sử không hợp lệ.');
        outer += ' WHERE (timestamp<? OR (timestamp=? AND history_key<?))';
        params.push(query.beforeTime, query.beforeTime, query.beforeKey);
    }
    outer += ' ORDER BY timestamp DESC,history_key DESC LIMIT 51';
    const [rows] = await db.query(outer, params);
    const hasMore = rows.length > 50;
    const messages = rows
        .slice(0, 50)
        .reverse()
        .map(r => ({ ...r, cursor: r.history_key }));
    for (const m of messages) if (!m.time) m.time = new Date(Number(m.timestamp)).toISOString();
    await require('../chat/reactionService').attachReactionSummaries(messages);
    return { success: true, accountId: id, uid, links: mapped, messages, hasMore };
}
async function upsertThread(id, uid, name = '', avatar = '') {
    await db.query(
        `INSERT INTO gb_admin_zalo_threads (account_id,uid,display_name,avatar) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE display_name=IF(VALUES(display_name)<>'',VALUES(display_name),display_name),avatar=IF(VALUES(avatar)<>'',VALUES(avatar),avatar)`,
        [id, uid, String(name).slice(0, 255), String(avatar).slice(0, 1000)]
    );
}
async function capture(session, event, normalized) {
    if (!event || event.type !== session.userThread) return;
    const uid = event.isSelf
            ? zalo.eventId(event.threadId) || zalo.eventId(event.data?.idTo)
            : zalo.eventId(event.data?.uidFrom),
        mid = zalo.eventId(event.data?.msgId) || zalo.eventId(event.data?.realMsgId);
    if (!valid(uid) || !mid || uid === session.accountId) return;
    let raw = event.data?.content;
    if (!normalized && event.data?.msgType === 'chat.sticker') {
        try {
            raw = await require('./zaloStickerService').resolveSticker(session, raw);
        } catch (_) {}
    }
    const content = normalized || readZaloContent(event.data?.msgType, raw),
        stamp = Number(event.data?.ts);
    const timestamp = Number.isSafeInteger(stamp) && stamp > 0 && stamp <= 8640000000000000 ? stamp : Date.now();
    const name = event.isSelf ? '' : event.data?.dName || event.data?.displayName || '';
    await upsertThread(session.accountId, uid, name);
    await db.query(
        `INSERT IGNORE INTO gb_admin_zalo_messages (account_id,uid,messid,message,image,template_json,is_echo,timestamp) VALUES (?,?,?,?,?,?,?,?)`,
        [
            session.accountId,
            uid,
            String(mid).slice(0, 191),
            content.text,
            content.image,
            content.template ? JSON.stringify(content.template) : null,
            event.isSelf ? 1 : 0,
            timestamp
        ]
    );
    await db.query(
        `UPDATE gb_admin_zalo_threads SET last_text=IF(last_at<=?,?,last_text),last_at=GREATEST(last_at,?) WHERE account_id=? AND uid=?`,
        [timestamp, content.text || (content.image ? '[Tệp đính kèm]' : ''), timestamp, session.accountId, uid]
    );
}
async function linked(session, uid, providerId, canonicalMid) {
    await db.query('UPDATE gb_admin_zalo_messages SET canonical_mid=? WHERE account_id=? AND uid=? AND messid=?', [
        canonicalMid,
        session.accountId,
        uid,
        providerId
    ]);
}
function avatarUrl(value) {
    if (typeof value !== 'string' || value.length > 1000) return '';
    try {
        const u = new URL(value);
        return u.protocol === 'https:' && !u.username && !u.password ? u.href : '';
    } catch (_) {
        return '';
    }
}
async function profiles(body = {}) {
    const uids = body.uids;
    if (!Array.isArray(uids) || !uids.length || uids.length > 80 || uids.some(x => !valid(x)))
        throw error(400, 'Danh sách hồ sơ không hợp lệ.');
    const id = await account(),
        unique = [...new Set(uids)],
        refresh = body.refresh === true;
    const [rows] = await db.query('SELECT uid,avatar FROM gb_admin_zalo_threads WHERE account_id=? AND uid IN (?)', [
        id,
        unique
    ]);
    const needed = rows
        .filter(
            r =>
                (refresh || !avatarUrl(r.avatar)) &&
                ((refresh ? profileRefreshes : profileChecks).get(id + ':' + r.uid) || 0) < Date.now()
        )
        .map(r => r.uid);
    if (needed.length) {
        for (const uid of needed) {
            profileChecks.set(id + ':' + uid, Date.now() + 60000);
            if (refresh) profileRefreshes.set(id + ':' + uid, Date.now() + 300000);
        }
        try {
            const session = await zalo.openSavedSession();
            if (!session || session.accountId !== id) throw Error('Session changed');
            for (let i = 0; i < needed.length; i += 20) {
                const ids = needed.slice(i, i + 20),
                    response = await session.api.getUserInfo(ids);
                if (!(await zalo.isSavedSessionCurrent(session))) throw Error('Session changed');
                for (const [key, p] of Object.entries(response?.changed_profiles || {})) {
                    const uid = String(p?.userId || key.split('_')[0]);
                    if (!ids.includes(uid)) continue;
                    const avatar = avatarUrl(p?.avatar);
                    if (avatar) {
                        await db.query('UPDATE gb_admin_zalo_threads SET avatar=? WHERE account_id=? AND uid=?', [
                            avatar,
                            id,
                            uid
                        ]);
                        const row = rows.find(x => x.uid === uid);
                        if (row) row.avatar = avatar;
                        profileChecks.set(id + ':' + uid, Date.now() + 21600000);
                    }
                }
            }
        } catch (_) {
            for (const uid of needed) profileChecks.set(id + ':' + uid, Date.now() + 300000);
        }
    }
    if (profileChecks.size > 20000) {
        const now = Date.now();
        for (const [key, until] of profileChecks) if (until < now) profileChecks.delete(key);
    }
    return { success: true, accountId: id, profiles: rows.map(r => ({ uid: r.uid, avatar: avatarUrl(r.avatar) })) };
}
async function ensureFriends(id) {
    if (Date.now() - (friendSyncAt.get(id) || 0) < 300000) return;
    if (!friendSyncJobs.has(id))
        friendSyncJobs.set(
            id,
            syncFriends(id)
                .catch(() => {
                    friendSyncAt.set(id, Date.now() - 240000);
                })
                .finally(() => friendSyncJobs.delete(id))
        );
    await friendSyncJobs.get(id);
}
async function syncFriends(expectedId) {
    const session = await zalo.openSavedSession();
    if (!session) throw error(409, 'Chưa kết nối Zalo.');
    if (expectedId && session.accountId !== expectedId) throw error(409, 'Tài khoản Zalo đã thay đổi.');
    const rows = await session.api.getAllFriends();
    if (!Array.isArray(rows)) throw error(502, 'Chưa lấy được danh sách bạn bè.');
    if (!(await zalo.isSavedSessionCurrent(session))) throw error(409, 'Tài khoản Zalo đã thay đổi.');
    const friends = [
            ...new Map(
                rows
                    .filter(r => r.isFr !== false && r.isFr !== 0 && r.isFr !== '0')
                    .map(r => [zalo.eventId(r.userId), r])
                    .filter(([uid]) => valid(uid))
            ).entries()
        ],
        conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        await conn.query('UPDATE gb_admin_zalo_threads SET is_friend=0 WHERE account_id=?', [session.accountId]);
        for (let i = 0; i < friends.length; i += 200) {
            const batch = friends
                .slice(i, i + 200)
                .map(([uid, r]) => [
                    session.accountId,
                    uid,
                    String(r.displayName || r.zaloName || r.username || '').slice(0, 255),
                    avatarUrl(r.avatar),
                    1
                ]);
            await conn.query(
                `INSERT INTO gb_admin_zalo_threads(account_id,uid,display_name,avatar,is_friend) VALUES ? ON DUPLICATE KEY UPDATE is_friend=1,display_name=IF(VALUES(display_name)<>'',VALUES(display_name),display_name),avatar=IF(VALUES(avatar)<>'',VALUES(avatar),avatar)`,
                [batch]
            );
        }
        if (!(await zalo.isSavedSessionCurrent(session))) throw error(409, 'Tài khoản Zalo đã thay đổi.');
        await conn.commit();
        friendSyncAt.set(session.accountId, Date.now());
        return { success: true, count: friends.length };
    } catch (e) {
        await conn.rollback();
        throw e;
    } finally {
        conn.release();
    }
}
async function send(uid, body, file, actor) {
    if (
        !valid(uid) ||
        !valid(body?.accountId) ||
        typeof body.clientMessageId !== 'string' ||
        !/^[\w-]{1,100}$/.test(body.clientMessageId)
    )
        throw error(400, 'Thiếu thông tin gửi tin.');
    const text = typeof body.message === 'string' ? body.message.trim() : '';
    if (text.length > 8000 || (!text && !file)) throw error(400, 'Nhập nội dung hoặc chọn ảnh.');
    const id = await account();
    if (id !== body.accountId) throw error(409, 'Tài khoản Zalo đã thay đổi. Hãy tải lại hội thoại.');
    const [[thread]] = await db.query(
        'SELECT uid FROM gb_admin_zalo_threads WHERE account_id=? AND uid=? AND is_friend=1',
        [id, uid]
    );
    if (!thread) throw error(404, 'Không tìm thấy hội thoại.');
    const mapped = await links(id, uid);
    if (mapped.length) throw error(409, 'Khách đã có mã KH. Tải lại hội thoại rồi gửi qua khung khách đã liên kết.');
    const [known] = await db.query('SELECT nuocngoai,label FROM khachhang WHERE zalo_account_id=? AND zaloid=?', [
        id,
        uid
    ]);
    const policy = require('./zaloCustomerMessagePolicy');
    if (known.some(policy.isForeignCustomer)) throw error(403, policy.foreignCustomerMessage);
    let image;
    if (file) {
        if (!file.mimetype?.startsWith('image/')) throw error(400, 'Hội thoại chưa liên kết hỗ trợ tin chữ và ảnh.');
        try {
            image = await require('sharp')(file.buffer)
                .rotate()
                .resize(1280, 1280, { fit: 'inside', withoutEnlargement: true })
                .jpeg({ quality: 80 })
                .toBuffer({ resolveWithObject: true });
        } catch (_) {
            throw error(400, 'Không đọc được ảnh.');
        }
    }
    const key = createHash('sha256')
            .update(JSON.stringify([id, uid, actor.id, body.clientMessageId]))
            .digest('hex'),
        [claim] = await db.query(
            'INSERT IGNORE INTO gb_admin_zalo_sends (send_key,account_id,uid,actor_id) VALUES (?,?,?,?)',
            [key, id, uid, actor.id]
        );
    if (!claim.affectedRows) {
        const [[r]] = await db.query('SELECT state FROM gb_admin_zalo_sends WHERE send_key=?', [key]);
        return {
            success: r?.state === 'sent',
            uncertain: r?.state !== 'sent',
            message:
                r?.state === 'sent'
                    ? 'Đã gửi.'
                    : 'Chưa xác nhận được lần gửi trước. Kiểm tra hội thoại trước khi gửi lại.'
        };
    }
    const session = await zalo.openSavedSession();
    if (!session || session.accountId !== id || !(await zalo.isSavedSessionCurrent(session))) {
        await db.query("UPDATE gb_admin_zalo_sends SET state='rejected' WHERE send_key=?", [key]);
        throw error(409, 'Kết nối Zalo đã thay đổi.');
    }
    let mid;
    try {
        if (image) {
            const r = await session.api.sendMessage(
                {
                    msg: text,
                    attachments: [
                        {
                            data: image.data,
                            filename: 'anh-chat.jpg',
                            metadata: {
                                totalSize: image.data.length,
                                width: image.info.width,
                                height: image.info.height
                            }
                        }
                    ]
                },
                uid,
                session.userThread
            );
            mid = zalo.eventId(r?.attachment?.find(x => x.msgId != null)?.msgId || r?.message?.msgId);
        } else mid = (await zalo.sendText(session, uid, text, session.userThread)).messageId;
    } catch (_) {
        await db.query("UPDATE gb_admin_zalo_sends SET state='uncertain' WHERE send_key=?", [key]);
        return {
            success: false,
            uncertain: true,
            message: 'Chưa xác nhận được kết quả gửi. Kiểm tra hội thoại trước khi gửi lại.'
        };
    }
    if (!mid) {
        await db.query("UPDATE gb_admin_zalo_sends SET state='uncertain' WHERE send_key=?", [key]);
        return { success: false, uncertain: true, message: 'Zalo chưa trả mã xác nhận gửi.' };
    }
    const imageUrl = image
        ? await require('./zaloMediaStorage')
              .storeZaloImage(image.data, key)
              .catch(() => null)
        : null;
    await capture(
        session,
        { type: session.userThread, isSelf: true, threadId: uid, data: { msgId: mid, ts: Date.now() } },
        {
            text,
            image: imageUrl,
            template: imageUrl ? { template_type: 'zalo_media', attachments: [{ url: imageUrl, kind: 'image' }] } : null
        }
    );
    await db.query('UPDATE gb_admin_zalo_messages SET sent_by_username=? WHERE account_id=? AND uid=? AND messid=?', [
        actor.username,
        id,
        uid,
        mid
    ]);
    await db.query("UPDATE gb_admin_zalo_sends SET state='sent' WHERE send_key=?", [key]);
    return { success: true };
}
module.exports = { list, history, capture, linked, profiles, syncFriends, send };
