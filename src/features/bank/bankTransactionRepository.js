'use strict';
const { bankCode } = require('./bankCatalog');
const { accountId } = require('./bankAccountStore');
function today(now = new Date()) {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Ho_Chi_Minh',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(now);
}
function validDay(value) {
    return (
        typeof value === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        Number.isFinite(Date.parse(value + 'T00:00:00Z')) &&
        new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value
    );
}
function bankDate(value) {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})(?: ((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d))?$/.exec(String(value || ''));
    if (!m) return null;
    const day = `${m[3]}-${m[2]}-${m[1]}`;
    return validDay(day) ? day + ' ' + (m[4] || '00:00:00') : null;
}
function cleanSearch(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/gi, 'd')
        .toLowerCase();
}
function validateFilters(query = {}, now = new Date()) {
    const to = query.to === undefined ? today(now) : query.to;
    const from =
        query.from === undefined
            ? new Date(Date.parse(today(now) + 'T00:00:00Z') - 6 * 86400000).toISOString().slice(0, 10)
            : query.from;
    const bank = query.bank === undefined || query.bank === '' ? '' : bankCode(query.bank);
    const direction = query.direction || 'all',
        q = query.q || '',
        account = query.account || '',
        page = query.page === undefined ? '1' : query.page;
    if (
        !validDay(from) ||
        !validDay(to) ||
        from > to ||
        !['all', 'in', 'out'].includes(direction) ||
        typeof q !== 'string' ||
        q.length > 100 ||
        typeof account !== 'string' ||
        (account && !/^[a-f0-9]{24}$/.test(account)) ||
        typeof page !== 'string' ||
        !/^[1-9]\d{0,6}$/.test(page)
    )
        throw new Error('INVALID_FILTER');
    return { from, to, bank, direction, account, q: q.trim(), page: Number(page) };
}
function normalize(row) {
    const occurredAt = bankDate(row.occurredAt);
    if (row.timePrecision !== undefined && !['day', 'second'].includes(row.timePrecision))
        throw Object.assign(new Error('Invalid bank time precision'), { code: 'INVALID_BANK_DATA' });
    if (
        !/^[a-f0-9]{64}$/.test(row.id || '') ||
        !/^\d{6,30}$/.test(row.accountNumber || '') ||
        !occurredAt ||
        !['in', 'out'].includes(row.direction) ||
        row.currency !== 'VND' ||
        !Number.isSafeInteger(row.amount) ||
        row.amount <= 0 ||
        typeof row.reference !== 'string' ||
        row.reference.length > 255 ||
        typeof row.content !== 'string' ||
        Buffer.byteLength(row.content, 'utf8') > 60000 ||
        !Number.isFinite(Date.parse(row.observedAt))
    ) {
        throw Object.assign(new Error('Invalid bank transaction'), { code: 'INVALID_BANK_DATA' });
    }
    const bank = bankCode(row.bank || 'mb');
    return [
        row.id,
        bank.toUpperCase(),
        accountId(row.accountNumber, bank),
        row.accountNumber,
        row.direction,
        row.amount,
        'VND',
        occurredAt,
        row.reference,
        row.content,
        cleanSearch([row.reference, row.content, row.amount].join(' ')),
        new Date(row.observedAt).toISOString().slice(0, 23).replace('T', ' '),
        row.timePrecision || 'second',
        Number.isSafeInteger(row.balanceAfter) && row.balanceAfter >= 0 ? row.balanceAfter : null
    ];
}
function where(filters) {
    const clauses = ['occurred_at >= ?', 'occurred_at < DATE_ADD(?, INTERVAL 1 DAY)'],
        values = [filters.from, filters.to];
    if (filters.bank) {
        clauses.push('bank = ?');
        values.push(filters.bank.toUpperCase());
    }
    if (filters.direction !== 'all') {
        clauses.push('direction = ?');
        values.push(filters.direction);
    }
    if (filters.account) {
        clauses.push('account_id = ?');
        values.push(filters.account);
    }
    if (filters.q) {
        clauses.push('LOCATE(?, search_text) > 0');
        values.push(cleanSearch(filters.q));
    }
    return { sql: clauses.join(' AND '), values };
}
const balanceColumns = new WeakMap();
function ensureBalanceColumns(db) {
    if (!balanceColumns.has(db)) {
        balanceColumns.set(
            db,
            (async () => {
                const [columns] = await db.query('SHOW COLUMNS FROM gb_bank_transactions');
                const names = new Set(columns.map(column => column.Field));
                if (!names.has('balance_after'))
                    await db.query('ALTER TABLE gb_bank_transactions ADD COLUMN balance_after BIGINT NULL');
                if (!names.has('balance_state'))
                    await db.query(
                        'ALTER TABLE gb_bank_transactions ADD COLUMN balance_state TINYINT NOT NULL DEFAULT 0'
                    );
                if (!names.has('balance_gap'))
                    await db.query('ALTER TABLE gb_bank_transactions ADD COLUMN balance_gap BIGINT NULL');
            })().catch(error => {
                balanceColumns.delete(db);
                throw error;
            })
        );
    }
    return balanceColumns.get(db);
}
function createRepository(db) {
    return {
        async insertTransactions(rows) {
            const values = rows.map(normalize);
            if (!values.length) return;
            await ensureBalanceColumns(db);
            const conn = await db.getConnection();
            try {
                await conn.beginTransaction();
                for (let start = 0; start < values.length; start += 200) {
                    await conn.query(
                        `INSERT INTO gb_bank_transactions
                        (transaction_id, bank, account_id, account_number, direction, amount, currency, occurred_at,
                         reference_code, description, search_text, observed_at, time_precision, balance_after)
                         VALUES ? ON DUPLICATE KEY UPDATE transaction_id = gb_bank_transactions.transaction_id`,
                        [values.slice(start, start + 200)]
                    );
                }
                await conn.commit();
            } catch (error) {
                await conn.rollback();
                throw error;
            } finally {
                conn.release();
            }
        },
        async count() {
            const [[row]] = await db.query('SELECT COUNT(*) AS total FROM gb_bank_transactions');
            return Number(row.total);
        },
        async accountChoices() {
            const [rows] = await db.query(
                "SELECT account_id AS id, LOWER(MAX(bank)) AS bank, CONCAT('***', RIGHT(MAX(account_number), 4)) AS account FROM gb_bank_transactions GROUP BY account_id"
            );
            return rows;
        },
        async history(filters) {
            const conditions = where(filters),
                conn = await db.getConnection();
            try {
                await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
                await conn.query('START TRANSACTION READ ONLY');
                const [[totals]] = await conn.query(
                    `SELECT COUNT(*) AS count,
                    COALESCE(SUM(IF(direction = 'in', amount, 0)), 0) AS moneyIn,
                    COALESCE(SUM(IF(direction = 'out', amount, 0)), 0) AS moneyOut
                    FROM gb_bank_transactions WHERE ${conditions.sql}`,
                    conditions.values
                );
                const count = Number(totals.count),
                    moneyIn = Number(totals.moneyIn),
                    moneyOut = Number(totals.moneyOut);
                const pageSize = 20, // số giao dịch mỗi lần kéo xuống
                    pages = Math.max(1, Math.ceil(count / pageSize)),
                    page = Math.min(filters.page, pages);
                const [rows] = await conn.query(
                    `SELECT transaction_id AS id, bank, account_id AS accountId,
                    CONCAT('***', RIGHT(account_number, 4)) AS account, direction, amount,
                    IF(time_precision='day',DATE_FORMAT(occurred_at,'%d/%m/%Y'),DATE_FORMAT(occurred_at, '%d/%m/%Y %H:%i:%s')) AS occurredAt,
                    reference_code AS reference, description AS content
                    FROM gb_bank_transactions WHERE ${conditions.sql}
                    ORDER BY occurred_at DESC, transaction_id DESC LIMIT ? OFFSET ?`,
                    [...conditions.values, pageSize, (page - 1) * pageSize]
                );
                await conn.commit();
                return {
                    data: rows.map(row => ({ ...row, amount: Number(row.amount) })),
                    summary: { count, moneyIn, moneyOut, difference: moneyIn - moneyOut },
                    page,
                    pages,
                    pageSize,
                    filters
                };
            } catch (error) {
                await conn.rollback();
                throw error;
            } finally {
                conn.release();
            }
        }
    };
}
module.exports = { createRepository, validateFilters, normalize, bankDate, cleanSearch, ensureBalanceColumns };
