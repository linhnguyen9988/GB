'use strict';
process.env.CHROME_PREWARM = '0';
const db = require('../configs/DBConnection');
const { mediaPath } = require('../features/facebook/fbMediaService');

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');

const isLike = entry => entry.endsWith('/images/messpic/like.jpg');
const isMoved = entry => entry.startsWith('/api/messages/fb-media/');
const extOf = entry => {
    const path = entry.split('?')[0].toLowerCase();
    if (/\.(mp3|wav|aac|m4a|opus|ogg)$/.test(path) || path.includes('audioclip')) return 'mp3';
    if (/\.(mp4|webm|mov|3gp|mkv|avi)$/.test(path)) return 'mp4';
    return 'jpg';
};

async function main() {
    const [pages] = await db.query('SELECT pageid FROM pageinfo');
    const pageIds = new Set(pages.map(p => String(p.pageid)));
    const where =
        "image IS NOT NULL AND image <> '' AND (channel IS NULL OR channel = 'facebook') AND messid IS NOT NULL AND messid NOT LIKE 'zalo:%' " +
        "AND (image LIKE '%cloudinary%' OR image LIKE '%/images/messpic/%' OR image LIKE '%fbcdn%' OR image LIKE '%fbsbx%')";
    const [[{ total }]] = await db.query('SELECT COUNT(*) AS total FROM messaging WHERE ' + where);
    const [replyRows] = await db.query(
        "SELECT DISTINCT reply_to_mid FROM messaging WHERE reply_to_mid IS NOT NULL AND reply_to_image IS NOT NULL AND reply_to_image <> ''"
    );
    const replied = new Set(replyRows.map(r => r.reply_to_mid));
    console.log('[FB media]', APPLY ? 'Đang chuyển' : 'Chạy thử (thêm --apply để ghi)', '- số tin cần xem:', total);
    const stats = { moved: 0, skipped: 0, noPage: 0 };
    let lastId = 0,
        samples = 0;
    while (true) {
        const [rows] = await db.query(
            'SELECT id, messid, sender, recipient, image FROM messaging WHERE id > ? AND ' +
                where +
                ' ORDER BY id LIMIT 500',
            [lastId]
        );
        if (!rows.length) break;
        for (const row of rows) {
            lastId = row.id;
            const entries = String(row.image)
                .split(';')
                .map(s => s.trim())
                .filter(Boolean);
            if (!entries.some(e => !isLike(e) && !isMoved(e))) {
                stats.skipped++;
                continue;
            }
            const pageid = pageIds.has(String(row.sender))
                ? String(row.sender)
                : pageIds.has(String(row.recipient))
                  ? String(row.recipient)
                  : null;
            if (!pageid) {
                stats.noPage++;
                continue;
            }
            const next = entries.map((e, i) =>
                isLike(e) || isMoved(e) ? e : mediaPath(pageid, row.messid, i, extOf(e))
            );
            const newImage = next.join(';') + ';';
            if (samples < 3) {
                samples++;
                console.log('  id', row.id, ':', row.image.slice(0, 100), '->', newImage.slice(0, 140));
            }
            stats.moved++;
            if (!APPLY) continue;
            await db.query('UPDATE messaging SET image = ? WHERE id = ? AND image = ?', [newImage, row.id, row.image]);
            if (replied.has(row.messid))
                await db.query(
                    'UPDATE messaging SET reply_to_image = ? WHERE reply_to_mid = ? AND reply_to_image = ?',
                    [next[0], row.messid, entries[0]]
                );
        }
        console.log('[FB media]', stats.moved + stats.skipped + stats.noPage + '/' + total, JSON.stringify(stats));
    }
    console.log(
        '[FB media] Xong. Đã',
        APPLY ? 'chuyển' : 'tính được',
        stats.moved,
        'tin | không rõ Page:',
        stats.noPage
    );
}

if (require.main === module) {
    main().then(
        () => process.exit(0),
        error => {
            console.error('[FB media] Dừng vì lỗi:', error.code || error.message);
            process.exit(1);
        }
    );
}
