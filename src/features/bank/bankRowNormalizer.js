'use strict';
const { createHash } = require('node:crypto');
function bad() {
    throw Object.assign(new Error('Invalid bank data'), { code: 'INVALID_BANK_DATA' });
}
function amount(v) {
    if (typeof v === 'string' && /^\d{1,3}(,\d{3})+(?:\.0+)?$/.test(v)) v = v.replace(/,/g, '');
    if (typeof v !== 'number' && (typeof v !== 'string' || !/^\d+(?:\.0+)?$/.test(v))) bad();
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n <= 0) bad();
    return n;
}
function date(v, time = '') {
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(v))
        return v.slice(8, 10) + '/' + v.slice(5, 7) + '/' + v.slice(0, 4) + ' ' + v.slice(11, 19);
    if (typeof v === 'string' && /^\d{2}\/\d{2}\/\d{4}$/.test(v))
        return v + ' ' + (/^\d{2}:\d{2}:\d{2}$/.test(time) ? time : '00:00:00');
    if (typeof v === 'string' && /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2}$/.test(v)) return v;
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v))
        return v.slice(8) + '/' + v.slice(5, 7) + '/' + v.slice(0, 4) + ' 00:00:00';
    const d = typeof v === 'number' ? new Date(v < 1e12 ? v * 1000 : v) : new Date(v);
    if (!Number.isFinite(d.getTime()) || d.getUTCFullYear() < 2000 || d.getUTCFullYear() > 2100) bad();
    const p = Object.fromEntries(
        new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Ho_Chi_Minh',
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hourCycle: 'h23'
        })
            .formatToParts(d)
            .map(x => [x.type, x.value])
    );
    return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}:${p.second}`;
}
function normalize(bank, account, raw) {
    let direction,
        value,
        when,
        reference,
        content,
        currency,
        timePrecision = 'second';
    if (bank === 'acb') {
        if (raw.account !== undefined && String(raw.account) !== account) bad();
        direction = raw.type === 'IN' ? 'in' : raw.type === 'OUT' ? 'out' : null;
        value = raw.amount;
        when = date(raw.postingDate);
        reference = String(raw.transactionNumber ?? '');
        content = raw.description;
        currency = raw.currency;
    } else if (bank === 'ocb' || bank === 'techcombank') {
        direction = raw.creditDebitIndicator === 'CRDT' ? 'in' : raw.creditDebitIndicator === 'DBIT' ? 'out' : null;
        value = raw.transactionAmountCurrency?.amount;
        currency = raw.transactionAmountCurrency?.currencyCode;
        when = date(raw.creationTime || raw.bookingDate);
        reference = String(raw.reference || raw.id || '');
        content = raw.description;
        if (!raw.creationTime || /^\d{4}-\d{2}-\d{2}$/.test(raw.creationTime)) timePrecision = 'day';
    } else if (bank === 'vietcombank') {
        const indicator = raw.CD || raw.DorCCode;
        direction = indicator === 'C' ? 'in' : indicator === 'D' ? 'out' : null;
        value = raw.Amount;
        currency = raw.curCode;
        when = date(raw.TransactionDate || raw.PostingDate || raw.tranDate, raw.PostingTime || raw.PCTime);
        reference = String(raw.Reference || raw.SeqNo || '');
        content = raw.Description || raw.Remark;
        if (
            !/^\d{2}:\d{2}:\d{2}$/.test(raw.PostingTime || raw.PCTime || '') &&
            !/\d{2}:\d{2}:\d{2}/.test(raw.TransactionDate || raw.PostingDate || raw.tranDate || '')
        )
            timePrecision = 'day';
    } else bad();
    if (!direction || currency !== 'VND' || !reference || typeof content !== 'string') bad();
    if (direction === 'out' && String(value).startsWith('-')) value = String(value).slice(1);
    value = amount(value);
    return {
        id: createHash('sha256')
            .update(JSON.stringify([bank, account, reference, direction, value]))
            .digest('hex'),
        bank,
        source: bank + '-server',
        accountNumber: account,
        direction,
        amount: value,
        currency: 'VND',
        occurredAt: when,
        timePrecision,
        reference,
        content,
        observedAt: new Date().toISOString()
    };
}
module.exports = { normalize, amount, date };
