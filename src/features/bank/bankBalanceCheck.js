'use strict';
const db = require('../../configs/DBConnection');
const zalo = require('../zalo/zaloConnection');
const {ensureBalanceColumns} = require('./bankTransactionRepository');

const money = n => Number(n).toLocaleString('vi-VN') + ' đ';
const when = v => String(v || '').replace(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}).*$/, '$4:$5 $3/$2');

function utcCutoff(ms) {return new Date(Date.now() - ms).toISOString().slice(0, 23).replace('T', ' ');}

async function examine(row) {
    const delta = row.direction === 'in' ? Number(row.amount) : -Number(row.amount);
    const before = Number(row.balance_after) - delta;
    const [[match]] = await db.query(
        `SELECT 1 AS ok FROM gb_bank_transactions
          WHERE account_id = ? AND transaction_id <> ? AND balance_after = ?
            AND occurred_at BETWEEN DATE_SUB(?, INTERVAL 7 DAY) AND DATE_ADD(?, INTERVAL 5 MINUTE) LIMIT 1`,
        [row.account_id, row.transaction_id, before, row.occurred_at, row.occurred_at]);
    if (match) return {state: 1};
    const [[prev]] = await db.query(
        `SELECT transaction_id, balance_after, occurred_at FROM gb_bank_transactions
          WHERE account_id = ? AND transaction_id <> ? AND balance_after IS NOT NULL AND occurred_at <= ?
          ORDER BY occurred_at DESC, observed_at DESC LIMIT 1`,
        [row.account_id, row.transaction_id, row.occurred_at]);
    if (!prev) return {state: 1};
    const [[unknown]] = await db.query(
        `SELECT 1 AS n FROM gb_bank_transactions
          WHERE account_id = ? AND balance_after IS NULL AND occurred_at BETWEEN ? AND ? LIMIT 1`,
        [row.account_id, prev.occurred_at, row.occurred_at]);
    if (unknown) return {state: 1};
    const gap = before - Number(prev.balance_after);
    return gap ? {state: 2, gap} : {state: 1};
}

async function checkNew() {
    const [rows] = await db.query(
        `SELECT transaction_id, account_id, direction, amount, balance_after,
                DATE_FORMAT(occurred_at, '%Y-%m-%d %H:%i:%s') AS occurred_at
           FROM gb_bank_transactions
          WHERE balance_after IS NOT NULL AND balance_state = 0 AND observed_at < ?
          ORDER BY occurred_at, observed_at LIMIT 50`, [utcCutoff(180000)]);
    for (const row of rows) {
        const r = await examine(row);
        await db.query('UPDATE gb_bank_transactions SET balance_state = ?, balance_gap = ? WHERE transaction_id = ? AND balance_state = 0',
            [r.state, r.gap ?? null, row.transaction_id]);
        if (r.gap) console.warn('[Số dư] Lệch', r.gap, 'trước giao dịch lúc', row.occurred_at);
    }
}

async function sendAlerts() {
    const [rows] = await db.query(
        `SELECT t.transaction_id, t.bank, t.account_number, t.direction, t.amount, t.balance_after, t.balance_gap,
                DATE_FORMAT(t.occurred_at, '%Y-%m-%d %H:%i:%s') AS occurred_at,
                (SELECT DATE_FORMAT(p.occurred_at, '%Y-%m-%d %H:%i:%s') FROM gb_bank_transactions p
                  WHERE p.account_id = t.account_id AND p.transaction_id <> t.transaction_id AND p.balance_after IS NOT NULL AND p.occurred_at <= t.occurred_at
                  ORDER BY p.occurred_at DESC, p.observed_at DESC LIMIT 1) AS prev_at
           FROM gb_bank_transactions t WHERE t.balance_state = 2 ORDER BY t.occurred_at LIMIT 5`);
    if (!rows.length) return;
    const [[conn]] = await db.query('SELECT shipment_group_id FROM gb_zalo_connection WHERE id = 1');
    if (!conn?.shipment_group_id) throw new zalo.ZaloActionError(409, 'Chưa chọn nhóm Zalo nhận cảnh báo, chưa báo được giao dịch bị sót.');
    const session = await zalo.openSavedSession(45000);
    if (!session) throw new zalo.ZaloActionError(409, 'Chưa kết nối Zalo, chưa báo được giao dịch bị sót.');
    for (const row of rows) {
        const gap = Number(row.balance_gap);
        const lines = [
            'Có giao dịch ngân hàng bị sót · ' + row.bank + ' ***' + String(row.account_number).slice(-4),
            'Số dư lệch: ' + (gap > 0 ? '+' : '-') + money(Math.abs(gap)) + (gap > 0 ? ' (tiền vào chưa ghi)' : ' (tiền ra chưa ghi)'),
            'Khoảng thời gian: ' + (row.prev_at ? 'sau ' + when(row.prev_at) + ', ' : '') + 'trước ' + when(row.occurred_at),
            'Số dư lúc ' + when(row.occurred_at) + ': ' + money(row.balance_after)
        ];
        await zalo.sendText(session, conn.shipment_group_id, lines.join('\n'), session.groupThread);
        await db.query('UPDATE gb_bank_transactions SET balance_state = 3 WHERE transaction_id = ? AND balance_state = 2', [row.transaction_id]);
    }
}

function start() {
    let busy = false, lastProblem;
    setInterval(async () => {
        if (busy) return;
        busy = true;
        try {
            await ensureBalanceColumns(db);
            await checkNew();
            await sendAlerts();
            lastProblem = undefined;
        } catch (error) {
            const problem = error instanceof zalo.ZaloActionError ? error.message : (error.code || error.message);
            if (problem !== lastProblem) console.warn('[Số dư]', problem);
            lastProblem = problem;
        } finally {
            busy = false;
        }
    }, 60000).unref();
}

module.exports = {start, examine};
