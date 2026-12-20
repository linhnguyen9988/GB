'use strict';
process.env.CHROME_PREWARM = '0';
const fs = require('fs');
const path = require('path');
const db = require('../configs/DBConnection');
const { MESSPIC_DIR } = require('../configs/constants');

const APPLY = process.argv.includes('--apply');
const KEEP_RECENT_MS = 2 * 24 * 3600 * 1000;
const KEEP = new Set(['like.jpg']);

async function referencedNames() {
    const names = new Set();
    const [columns] = await db.query(
        "SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() " +
        "AND data_type IN ('varchar','char','text','mediumtext','longtext','json') AND (character_maximum_length IS NULL OR character_maximum_length >= 20)");
    for (const { t, c } of columns) {
        const [rows] = await db.query('SELECT ?? AS v FROM ?? WHERE ?? LIKE ?', [c, t, c, '%messpic/%']);
        for (const row of rows) {
            for (const m of String(row.v).matchAll(/messpic\/([\w.-]+)/g)) names.add(m[1]);
        }
    }
    return { names, columns: columns.length };
}

async function main() {
    const dir = path.resolve(MESSPIC_DIR);
    const files = fs.readdirSync(dir, { withFileTypes: true }).filter(f => f.isFile()).map(f => f.name);
    console.log('[messpic] Số file trong thư mục:', files.length, '- đang quét DB tìm file còn dùng...');
    const { names, columns } = await referencedNames();
    console.log('[messpic] Đã quét', columns, 'cột, số file còn được DB nhắc tới:', names.size);
    let count = 0, bytes = 0, deleted = 0;
    for (const name of files) {
        if (KEEP.has(name) || names.has(name)) continue;
        const file = path.join(dir, name);
        const st = fs.statSync(file);
        if (Date.now() - st.mtimeMs < KEEP_RECENT_MS) continue;
        count++;
        bytes += st.size;
        if (APPLY) {
            try { fs.unlinkSync(file); deleted++; } catch (_) {}
        }
    }
    const mb = (bytes / 1024 / 1024).toFixed(1);
    if (APPLY) console.log('[messpic] Đã xoá', deleted, 'file không còn dùng, giải phóng', mb, 'MB');
    else console.log('[messpic] Chạy thử: có', count, 'file không còn dùng (' + mb + ' MB). Thêm --apply để xoá.');
}

if (require.main === module) {
    main().then(() => process.exit(0), error => {
        console.error('[messpic] Dừng, không xoá gì:', error.code || error.message);
        process.exit(1);
    });
}
