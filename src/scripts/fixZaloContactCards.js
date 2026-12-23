'use strict';

const db = require('../configs/DBConnection');
const { readZaloContent } = require('../features/zalo/zaloMessageContent');
const { archiveZaloMessage } = require('../features/zalo/zaloIncomingMediaStorage');

function parseStored(message) {
    const text = String(message || '');
    const start = text.indexOf('{'), end = text.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    const title = text.slice(0, start).trim();
    const description = text.slice(start, end + 1);
    return readZaloContent('chat.recommended', { title, description });
}

async function run(apply) {
    let afterId = '0', found = 0, fixed = 0, failed = 0;
    while (true) {
        const [rows] = await db.query(
            `SELECT CAST(id AS CHAR) AS id, messid, message FROM messaging
             WHERE channel = 'zalo' AND message LIKE '%"qrCodeUrl"%' AND id > CAST(? AS UNSIGNED)
             ORDER BY id ASC LIMIT 100`, [afterId]
        );
        if (!rows.length) break;
        afterId = rows[rows.length - 1].id;
        for (const row of rows) {
            const card = parseStored(row.message);
            if (!card?.image) continue;
            found++;
            if (!apply) {
                if (found <= 3) console.log('[Danh thiếp Zalo]', row.messid, '→', card.text);
                continue;
            }
            const [result] = await db.query(
                "UPDATE messaging SET message = ?, image = ?, template_json = ? WHERE id = ? AND channel = 'zalo' AND message = ?",
                [card.text, card.image, JSON.stringify(card.template), row.id, row.message]
            );
            if (!result.affectedRows) continue;
            fixed++;
            const archived = await archiveZaloMessage(db, row.messid, card.template).catch(() => ({ failed: 1 }));
            if (archived?.failed) failed++;
        }
    }
    console.log('[Danh thiếp Zalo]', apply ? `Đã sửa ${fixed}/${found} tin` : `Tìm thấy ${found} tin, chạy lại với --apply để sửa`,
        failed ? `· ${failed} ảnh QR chưa lưu lên Cloudinary được (vẫn dùng link Zalo)` : '');
}

run(process.argv.includes('--apply')).then(() => process.exit(0)).catch(error => {
    console.error('[Danh thiếp Zalo] Lỗi:', error.message);
    process.exit(1);
});
