'use strict';
const DBConnection = require("../../configs/DBConnection");
const SqlString = require('sqlstring');
const { AKA_SQL } = require('../customers/akaService');
const { REAL_COMMENT_ID_SQL_REGEXP, makeFakeCommentId } = require('./fakeComment');

const getRecentCommentIdsFromDB = (userId, pageId) => {
    return new Promise((resolve, reject) => {
        if (!userId) {
            console.warn('userId không được cung cấp, không thể truy vấn database.');
            return resolve([]);
        }
        const sql = `SELECT commentid FROM livecomment WHERE userid = ? AND commentid REGEXP ?${pageId ? ' AND pageid = ?' : ''} ORDER BY idx DESC LIMIT 10`;
        const params = pageId ? [userId, REAL_COMMENT_ID_SQL_REGEXP, pageId] : [userId, REAL_COMMENT_ID_SQL_REGEXP];
        DBConnection.query(sql, params, (err, rows) => {
            if (err) {
                console.error('Lỗi khi truy vấn database để lấy comment ID:', err);
                return reject(err);
            }

            if (rows && rows.length > 0) {
                resolve(rows.map(row => row.commentid));
            } else {
                console.log(`Không tìm thấy comment nào cho userId: ${userId}`);
                resolve([]);
            }
        });
    });
};

async function tryInsertMessageAsComment(khachhang, sender, text, timemess, pageid, io, options = {}) {
    try {
        const db = DBConnection.promise();

        const [liveRows] = await db.query(
            `SELECT liveid, status FROM postlive ORDER BY id DESC LIMIT 1`
        );
        if (!liveRows.length || liveRows[0].status !== 'LIVE') return;

        const liveid = liveRows[0].liveid;

        const [cusRows] = await db.query(
            `SELECT *, ${AKA_SQL} FROM khachhang WHERE userid = ? LIMIT 1`, [khachhang]
        );
        const cus = cusRows.length > 0 ? cusRows[0] : null;
        const fbname = cus ? (cus.fbname || 'Khách hàng') : 'Khách hàng';

        const channel = options.channel === 'zalo' ? 'zalo' : 'facebook';
        const app = channel === 'zalo' ? 'Zalo' : 'Messenger';
        const fakeCommentId = channel === 'zalo' && options.messageId
            ? liveid + '_' + require('node:crypto').createHash('sha256').update(String(options.messageId)).digest('hex').slice(0, 32) + '_' + khachhang
            : makeFakeCommentId(liveid, khachhang);

        const dateCreate = new Date().toLocaleString("en-US", { timeZone: "Asia/Saigon" });

        const sqlInsert = SqlString.format(
            `INSERT IGNORE INTO livecomment 
            (commentid, liveid, userid, name, message, chot, gia, timecomment, datecreate, luotin, count, app, pageid, realfbid, parent_id) 
            VALUES (?, ?, ?, ?, ?, '', '', 0, ?, 0, 0, ?, ?, ?, '')`,
            [fakeCommentId, liveid, khachhang, fbname, text || '', dateCreate, app, pageid, cus ? (cus.realfbid || '') : '']
        );

        const [insertResult] = await db.query(sqlInsert);
        if (!insertResult.affectedRows) return;
        const idx = insertResult.insertId;

        const newCommentData = {
            idx: idx,
            picture: cus ? (cus.avalink || '') : '',
            cmtid: fakeCommentId,
            liveid: liveid,
            pageid: pageid,
            fbname: fbname,
            message: text || '',
            timelocal: dateCreate,
            customerInfo: cus || {},
            app,
            channel,
            fromMessenger: channel === 'facebook'
        };

        io.to(liveid).emit('new-comment', newCommentData);

    } catch (err) {
        console.error('[Messenger→Live] Lỗi:', err.message);
    }
}

module.exports = { getRecentCommentIdsFromDB, tryInsertMessageAsComment };
