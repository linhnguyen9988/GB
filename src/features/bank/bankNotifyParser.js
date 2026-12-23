'use strict';
const {createHash} = require('node:crypto');
const {date} = require('./bankRowNormalizer');

const amountPattern = /([+-])\s*(\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,]\d{1,2})?\s*(?:VND|VNĐ|đ|d)\b/iu;
const plainAmountPattern = /(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(?:VND|VNĐ|đ)(?![\p{L}\d])/iu;
const incomingWords = /(?:\btang\b|\btăng\b|\bcong\b|\bcộng\b|ghi\s*c[oó]|\bnhan\b|\bnhận\b|\bcredit\b|\bso\s*du\s*tang\b)/iu;
const outgoingWords = /(?:\bgiam\b|\bgiảm\b|\btru\b|\btrừ\b|ghi\s*n[oợ]|chuy[eể]n\s*(?:di|đi)|\bdebit\b|\bthanh\s*toan\b|\bthanh\s*toán\b)/iu;
const contentPattern = /(?:\bND\b|N\.?D\b|N[oộ]i\s*dung|\bContent\b|\bDesc(?:ription)?\b)\s*[:：]\s*([\s\S]+)$/iu;
const timePattern = /(?<!\d)(\d{2})[-/.](\d{2})[-/.](\d{4}|\d{2})(?!\d)[ T,]+(?:l[uú]c\s*)?(\d{2}):(\d{2})(?::(\d{2}))?/iu;
const senderPattern = /\bTU\s*[:：]\s*([^|\n]+)/iu;

function toInteger(digits) {
    const value = Number(String(digits).replace(/[.,]/g, ''));
    return Number.isSafeInteger(value) && value > 0 ? value : null;
}

const transactionMarkers = /(?:bi[eế]n\s*[dđ][oộ]ng|s[oố]\s*d[uư]|\bSD\b|\bTK\b|t[aà]i\s*kho[aả]n|\bGD\b|giao\s*d[iị]ch)/iu;
const promoMarkers = /(?:khuy[eế]n\s*m[aãạ]i|[uư]u\s*[dđ][aãạ]i|voucher|cashback|ho[aà]n\s*ti[eề]n|qu[aà]\s*t[aặ]ng|[dđ][aă]ng\s*k[yý]|https?:\/\/|click|tr[uú]ng\s*th[uư][oở]ng|gi[aả]m\s*(?:[dđ][eế]n|t[oớ]i|ngay)|m[oở]\s*th[eẻ]|nh[aậ]n\s*ngay|ch[uư]\s*ơng\s*tr[iì]nh|s[aă]n\s*sale|mi[eễ]n\s*ph[ií])/iu;

function headOf(text) {
    const match = contentPattern.exec(text);
    return match ? text.slice(0, match.index) : text;
}

function classify(text) {
    const head = headOf(text);
    if (/\bTKTT\s*:\s*\d/i.test(head)) return "card-mirror";
    if (promoMarkers.test(head)) return 'promo';
    if (!transactionMarkers.test(head)) return 'not-transaction';
    return null;
}

const balancePattern = /(?:\bSD\b|S[oố]\s*d[uư](?:\s*cu[oố]i)?)\s*[:：]?\s*(\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,]\d{1,2})?\s*(?:VND|VNĐ|đ)/iu;

function parseBalance(text) {
    const match = balancePattern.exec(headOf(text));
    if (!match) return null;
    const value = Number(match[1].replace(/[.,]/g, ''));
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function parseAmount(text) {
    const head = headOf(text);
    const signed = amountPattern.exec(head);
    if (signed) {
        const value = toInteger(signed[2]);
        if (value) return {direction: signed[1] === '+' ? 'in' : 'out', amount: value};
    }
    const plain = plainAmountPattern.exec(head);
    if (plain) {
        const value = toInteger(plain[1]);
        const incoming = incomingWords.test(head), outgoing = outgoingWords.test(head);
        if (value && incoming !== outgoing) return {direction: incoming ? 'in' : 'out', amount: value};
    }
    return null;
}

const reverseTimePattern = /(?<!\d)(\d{2}):(\d{2})(?::(\d{2}))?[ ,]+(\d{2})[-/.](\d{2})[-/.](\d{4}|\d{2})(?!\d)/u;

function fullYear(value) {return value.length === 2 ? '20' + value : value;}

function findTime(text) {
    const direct = timePattern.exec(text);
    if (direct) return `${direct[1]}/${direct[2]}/${fullYear(direct[3])} ${direct[4]}:${direct[5]}:${direct[6] || '00'}`;
    const reverse = reverseTimePattern.exec(text);
    if (reverse) return `${reverse[4]}/${reverse[5]}/${fullYear(reverse[6])} ${reverse[1]}:${reverse[2]}:${reverse[3] || '00'}`;
    return null;
}

function parseTime(text, hint) {
    const found = findTime(text);
    if (found) return date(found);
    if (typeof hint === 'string' && hint.trim()) {
        const trimmed = hint.trim();
        const local = findTime(trimmed);
        if (local) return date(local);
        try {return date(trimmed);} catch (_) {}
    }
    return date(new Date());
}

function parseNotification({text, bank, account, time}) {
    const clean = String(text || '').normalize('NFC').replace(/\r/g, '').trim().slice(0, 4000);
    if (!clean) return null;
    const skip = classify(clean);
    if (skip) return {skip};
    const parsed = parseAmount(clean);
    if (!parsed) return {skip: 'no-amount'};
    const contentMatch = contentPattern.exec(clean);
    const senderMatch = senderPattern.exec(headOf(clean));
    const message = (contentMatch ? contentMatch[1] : clean).replace(/\s+/g, ' ').trim();
    const content = (senderMatch ? 'TU: ' + senderMatch[1].replace(/\s+/g, ' ').trim() + ' | ND: ' : '') + message;
    const contentText = content.slice(0, 1000);
    const occurredAt = parseTime(clean, time);
    const fingerprint = createHash('sha256').update(clean.replace(/\s+/g, ' ') + '|' + occurredAt.slice(0, 16)).digest('hex');
    return {
        id: createHash('sha256').update(JSON.stringify([bank, account, 'notify', fingerprint])).digest('hex'),
        bank, source: bank + '-notify', accountNumber: account, direction: parsed.direction, amount: parsed.amount,
        currency: 'VND', occurredAt, timePrecision: 'second',
        reference: 'notify:' + fingerprint.slice(0, 16), content: contentText, balanceAfter: parseBalance(clean),
        observedAt: new Date().toISOString()
    };
}

module.exports = {parseNotification, parseAmount, parseBalance, classify};
