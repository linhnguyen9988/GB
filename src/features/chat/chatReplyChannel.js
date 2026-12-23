'use strict';

const db = require('../../configs/DBConnection');
const { activeZaloMessageSql } = require('./chatSystemMessageFilter');
const notices = require('./public/js/zalo-system-notice');

const friendLifecycleNotice = /^(?:Bạn vừa kết bạn với\s+.+|.+\s+đã đồng ý kết bạn|.+\s+đã gửi lời mời kết bạn|Bạn đã gửi lời mời kết bạn tới\s+.+|Lời mời kết bạn với\s+.+\s+đã được thu hồi|Lời mời kết bạn với\s+.+\s+đã bị từ chối|Bạn và\s+.+\s+không còn là bạn bè|Bạn đã chặn\s+.+|Bạn đã bỏ chặn\s+.+|Bạn đã chặn cuộc gọi từ\s+.+|Bạn đã bỏ chặn cuộc gọi từ\s+.+)[.!]?$/iu;
function isNonCustomerNotice(row) {
    return notices.isSystemMessage(row) || (typeof row.message === 'string' && friendLifecycleNotice.test(row.message.trim()));
}

async function getPreferredChannel(customerId, pageId) {
    let before;
    while (true) {
        const [rows] = await db.query(`SELECT CAST(id AS CHAR) AS id, channel, message, image, template_json FROM messaging
            WHERE sender = ? AND recipient = ? AND COALESCE(is_echo, 0) = 0
              AND (channel IN ('facebook','zalo') OR channel IS NULL) AND ${activeZaloMessageSql}
              ${before ? 'AND id < ?' : ''} ORDER BY id DESC LIMIT 25`,
            before ? [customerId, pageId, before] : [customerId, pageId]);
        for (const row of rows) {
            if (row.channel !== 'zalo') return 'facebook';
            if (isNonCustomerNotice(row)) continue;
            return 'zalo';
        }
        if (rows.length < 25) return 'facebook';
        before = rows.at(-1).id;
    }
}

module.exports = { getPreferredChannel };
