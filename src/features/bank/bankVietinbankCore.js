'use strict';
const { createHash } = require('node:crypto');
const { amount, date } = require('./bankRowNormalizer');
const { failure } = require('./bankHttpClient');
// Glyph command signatures from the community reference, verified on current iPay SVGs.
const SHAPES = Object.freeze({
    'MCLCLCLCLCLCCLCLCLCLCLCLCCLCLCLCLCCLCLCLCLCCZMCCLCLCCLCLCCLCLCCLCZ': 0,
    'MLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLZ': 1,
    'MLLLLLLLLLLLLCLCLCCLCLCLLLLLLLLLLLLLLLLLLLLLLLLLLLLLZ': 2,
    'MCLCCLCLCCLCLCLLLLLLLLLLLCCCCCLLLLLLLLLLLLCCCCCCCCLLLLLCCCLCCLCCLCLCCZ': 3,
    'MLLLLLLLLLLLLLLLLLCLCLCCLCLCLLLLLLLLLLLLLLLLLLLLLLLLLZMLLLLLLLLLLLLLLLZMLLLZ': 4,
    'MCLCLCLCLCLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLCCLLLLLLLCLCLCZ': 5,
    'MCLCLCLCLCCCLCLCLCLCLCLCLCLCLCLCLCLCLCLCLCLCCLCLCZMLCCCCLCLCCLCZ': 6,
    'MLCLCCLCLCLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLCZ': 7,
    'MCLCLCLCCLCCLCLCLCLCCLCLCLCLCCLCCLCLCLCCLCLCCLCLCZMLCLCCCCLCZMLCCLCLCCCCLCZ': 8,
    'MLCLCLCLCLCLCCLCLCLCLCCLCLCLCLCCCCCLCLCLCLCLCLCLCLCZMLCCCCCLCLCCCCLCZ': 9
});
function solveCaptcha(svg) {
    if (typeof svg !== 'string' || svg.length > 200000) return null;
    const digits = [];
    for (const match of svg.matchAll(/<path\b[^>]*>/gi)) {
        const attr = Object.fromEntries(
            [...match[0].matchAll(/([\w-]+)\s*=\s*["']([^"']*)["']/g)].map(m => [m[1], m[2]])
        );
        if (!attr.fill || attr.fill === 'none') continue;
        if (!attr.d || !/^[Mm]([-+]?[0-9.]+)(?:[ ,]|$)/.test(attr.d)) return null;
        const commands = attr.d.replace(/[-+0-9.,\s]/g, '');
        if (!Object.hasOwn(SHAPES, commands)) return null;
        digits.push({ x: Number(/^[Mm]([-+]?[0-9.]+)/.exec(attr.d)[1]), value: SHAPES[commands] });
    }
    if (digits.length !== 6 || new Set(digits.map(d => d.x)).size !== 6) return null;
    return digits
        .sort((a, b) => a.x - b.x)
        .map(d => d.value)
        .join('');
}
function normalizeTransaction(account, raw) {
    if (!raw || typeof raw !== 'object' || (raw.accountNumber !== undefined && String(raw.accountNumber) !== account))
        throw failure('INVALID_BANK_DATA');
    const dc = String(raw.dorC || '').toUpperCase();
    if (!['C', 'D'].includes(dc) || raw.currency !== 'VND' || !raw.trxId || typeof raw.remark !== 'string')
        throw failure('INVALID_BANK_DATA');
    let value = String(raw.amount),
        negative = value.startsWith('-');
    if (negative) value = value.slice(1);
    if (value.startsWith('+')) value = value.slice(1);
    const direction = (dc === 'C') !== negative ? 'in' : 'out';
    value = amount(value);
    let stamp = raw.processDate;
    if (typeof stamp !== 'string') throw failure('INVALID_BANK_DATA');
    stamp = stamp.trim().replace(/^(\d{2})-(\d{2})-(\d{4})(?= |$)/, '$1/$2/$3');
    // Reject ambiguous locale dates before constructing the canonical bank timestamp.
    if (
        !/^(?:\d{2}\/\d{2}\/\d{4}(?: \d{2}:\d{2}:\d{2})?|\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?)$/.test(
            stamp
        )
    )
        throw failure('INVALID_BANK_DATA');
    const occurredAt = date(stamp),
        reference = String(raw.trxId);
    return {
        id: createHash('sha256')
            .update(JSON.stringify(['vietinbank', account, reference, direction, value]))
            .digest('hex'),
        bank: 'vietinbank',
        source: 'vietinbank-server',
        accountNumber: account,
        direction,
        amount: value,
        currency: 'VND',
        occurredAt,
        timePrecision: /\d{2}:\d{2}:\d{2}/.test(stamp) ? 'second' : 'day',
        reference,
        content: raw.remark,
        observedAt: new Date().toISOString()
    };
}
module.exports = { solveCaptcha, normalizeTransaction };
