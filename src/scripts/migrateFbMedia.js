'use strict';
process.env.CHROME_PREWARM = '0';
const fs = require('fs');
const path = require('path');
const db = require('../configs/DBConnection');
const { MESSPIC_DIR } = require('../configs/constants');
const { LIKE_IDS, mediaPath, fetchMediaUrls } = require('../services/fbMediaService');

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const DELETE_LOCAL = APPLY && args.includes('--delete-local');
const FROM_ID = Number((args.find(a => a.startsWith('--from=')) || '').slice(7)) || 0;
const DELAY_MS = Number((args.find(a => a.startsWith('--delay=')) || '').slice(8)) || 300;
const RATE_LIMIT_CODES = [4, 17, 32, 613, 80006];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const isLike = entry => entry.endsWith('/images/messpic/like.jpg');
const isMoved = entry => entry.startsWith('/api/messages/fb-media/');
const needsMove = entry => !isLike(entry) && !isMoved(entry);
const extFor = (item, entry) => {
    if (item.mime.startsWith('audio/')) return 'mp3';
    if (item.mime.startsWith('video/')) return 'mp4';
    if (!item.mime && /\.(mp3|wav|aac|m4a|opus)(\?|$)/i.test(entry)) return 'mp3';
    if (!item.mime && /\.(mp4|webm|mov|3gp)(\?|$)/i.test(entry)) return 'mp4';
    return 'jpg';
};

function remap(entries, items, pageid, messid) {
    const out = [];
    let p = 0;
    for (const entry of entries) {
        if (isLike(entry)) {
            if (items[p] && LIKE_IDS.some(id => items[p].url.includes(id))) p++;
            out.push(entry);
            continue;
        }
        const item = items[p];
        if (!item) return null;
        out.push(isMoved(entry) ? entry : mediaPath(pageid, messid, p, extFor(item, entry), item.url));
        p++;
    }
    return p === items.length ? out : null;
}

async function localFileFree(name) {
    const like = '%/images/messpic/' + name + '%';
    const [[row]] = await db.query('SELECT 1 AS used FROM messaging WHERE image LIKE ? OR reply_to_image LIKE ? LIMIT 1', [like, like]);
    if (row) return false;
    const [[zalo]] = await db.query('SELECT 1 AS used FROM gb_zalo_chat_delivery WHERE image_url LIKE ? LIMIT 1', [like]).catch(() => [[null]]);
    return !zalo;
}

async function main() {
    const [pages] = await db.query("SELECT pageid FROM pageinfo WHERE accesstoken IS NOT NULL AND accesstoken <> ''");
    const pageIds = new Set(pages.map(p => String(p.pageid)));
    const stats = { rows: 0, moved: 0, gone: 0, mismatch: 0, noPage: 0, filesDeleted: 0 };
    let lastId = FROM_ID;
    let samples = 0;
    const [[{ total }]] = await db.query(
        "SELECT COUNT(*) AS total FROM messaging WHERE id > ? AND image IS NOT NULL AND image <> '' " +
        "AND (channel IS NULL OR channel = 'facebook') AND messid IS NOT NULL AND messid NOT LIKE 'zalo:%' " +
        "AND (image LIKE '%cloudinary%' OR image LIKE '%/images/messpic/%' OR image LIKE '%fbcdn%' OR image LIKE '%fbsbx%')", [FROM_ID]);
    const [replyRows] = await db.query("SELECT DISTINCT reply_to_mid FROM messaging WHERE reply_to_mid IS NOT NULL AND reply_to_image IS NOT NULL AND reply_to_image <> ''");
    const replied = new Set(replyRows.map(r => r.reply_to_mid));
    const started = Date.now();
    console.log('[FB media] Số tin cần xem:', total, '(mỗi tin ~0,5 giây, dự kiến ~' + Math.ceil(total * 0.5 / 60) + ' phút)');
    console.log(APPLY ? '[FB media] Đang chuyển dữ liệu (ghi DB)' : '[FB media] Chạy thử, không ghi DB. Thêm --apply để ghi.');
    while (true) {
        const [rows] = await db.query(
            "SELECT id, messid, sender, recipient, image FROM messaging WHERE id > ? AND image IS NOT NULL AND image <> '' " +
            "AND (channel IS NULL OR channel = 'facebook') AND messid IS NOT NULL AND messid NOT LIKE 'zalo:%' " +
            "AND (image LIKE '%cloudinary%' OR image LIKE '%/images/messpic/%' OR image LIKE '%fbcdn%' OR image LIKE '%fbsbx%') " +
            'ORDER BY id LIMIT 200', [lastId]);
        if (!rows.length) break;
        for (const row of rows) {
            lastId = row.id;
            const entries = String(row.image).split(';').map(s => s.trim()).filter(Boolean);
            if (!entries.some(needsMove)) continue;
            stats.rows++;
            if (stats.rows % 20 === 0) console.log('[FB media]', stats.rows + '/' + total, 'id', row.id, '| chuyển', stats.moved, '| giữ link cũ', stats.gone + stats.mismatch, '|', Math.round((Date.now() - started) / 1000) + 's');
            const pageid = pageIds.has(String(row.sender)) ? String(row.sender) : pageIds.has(String(row.recipient)) ? String(row.recipient) : null;
            if (!pageid) { stats.noPage++; continue; }
            let items;
            try {
                items = await fetchMediaUrls(pageid, row.messid, { useCache: false });
            } catch (error) {
                const graphError = error.response?.data?.error;
                if (graphError && RATE_LIMIT_CODES.includes(graphError.code)) {
                    console.log('[FB media] Facebook báo vượt giới hạn gọi API. Dừng lại, chạy tiếp sau ~1 giờ với --from=' + (row.id - 1));
                    return finish(stats, row.id - 1);
                }
                if (!graphError) throw error;
                stats.gone++;
                await sleep(DELAY_MS);
                continue;
            }
            await sleep(DELAY_MS);
            const next = items && remap(entries, items, pageid, row.messid);
            if (!next) { stats.mismatch++; continue; }
            const newImage = next.join(';') + ';';
            if (samples < 3) { samples++; console.log('  id', row.id, ':', row.image.slice(0, 120), '->', newImage.slice(0, 160)); }
            stats.moved++;
            if (!APPLY) continue;
            const [result] = await db.query('UPDATE messaging SET image = ? WHERE id = ? AND image = ?', [newImage, row.id, row.image]);
            if (!result.affectedRows) continue;
            if (replied.has(row.messid)) await db.query('UPDATE messaging SET reply_to_image = ? WHERE reply_to_mid = ? AND reply_to_image = ?', [next[0], row.messid, entries[0]]);
            if (DELETE_LOCAL) {
                for (const entry of entries) {
                    const m = /\/images\/messpic\/([\w.-]+)$/.exec(entry);
                    if (!m || m[1] === 'like.jpg') continue;
                    const file = path.resolve(MESSPIC_DIR, m[1]);
                    if (path.dirname(file) !== path.resolve(MESSPIC_DIR)) continue;
                    if (await localFileFree(m[1])) {
                        try { fs.unlinkSync(file); stats.filesDeleted++; } catch (_) {}
                    }
                }
            }
        }
        console.log('[FB media] Đến id', lastId, JSON.stringify(stats));
    }
    return finish(stats, lastId);
}

function finish(stats, lastId) {
    console.log('[FB media] Xong. Tin có tệp cũ:', stats.rows,
        '| chuyển được:', stats.moved,
        '| Facebook không còn tệp (giữ link cũ):', stats.gone,
        '| không khớp số tệp (giữ link cũ):', stats.mismatch,
        '| không rõ Page:', stats.noPage,
        DELETE_LOCAL ? '| đã xoá file trên máy: ' + stats.filesDeleted : '',
        '| id cuối:', lastId);
}

if (require.main === module) {
    main().then(() => process.exit(0), error => {
        console.error('[FB media] Dừng vì lỗi:', error.code || error.message);
        process.exit(1);
    });
}
