'use strict';
const zlib = require('zlib');

const DEFAULT_LIMIT = 50 * 1024 * 1024;
const seenSources = new Set();

function logSource(req, compressed, decompressed) {
    const ua = String(req.headers['user-agent'] || '-').slice(0, 80);
    const key = req.method + ' ' + req.path + '|' + ua;
    if (seenSources.has(key) || seenSources.size >= 50) return;
    seenSources.add(key);
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '-').split(',')[0].trim();
    console.log(`[br-body] ${req.method} ${req.path} từ ${ip} | UA: ${ua} | ${compressed}B nén -> ${decompressed}B`);
}

function reject(res, status, message) {
    if (res.headersSent) return;
    res.status(status).type('text/plain').send(message);
}

module.exports = function createBrotliBody(options) {
    const limit = (options && options.limit) || DEFAULT_LIMIT;

    return function brotliBody(req, res, next) {
        const encoding = String(req.headers['content-encoding'] || '').trim().toLowerCase();
        if (encoding !== 'br') return next();

        const contentType = String(req.headers['content-type'] || '').toLowerCase();
        const isJson = /^application\/json\b/.test(contentType);
        const isForm = /^application\/x-www-form-urlencoded\b/.test(contentType);
        if (!isJson && !isForm) return next();

        const chunks = [];
        let received = 0;
        let aborted = false;

        req.on('data', (chunk) => {
            if (aborted) return;
            received += chunk.length;
            if (received > limit) {
                aborted = true;
                req.unpipe();
                req.resume();
                return reject(res, 413, 'Request body too large');
            }
            chunks.push(chunk);
        });
        req.on('error', () => { aborted = true; });
        req.on('end', () => {
            if (aborted) return;
            zlib.brotliDecompress(Buffer.concat(chunks), { maxOutputLength: limit }, (err, out) => {
                if (err) {
                    return err.code === 'ERR_BUFFER_TOO_LARGE'
                        ? reject(res, 413, 'Request body too large')
                        : reject(res, 400, 'Invalid Brotli body');
                }
                const text = out.toString('utf8');
                let body;
                if (isJson) {
                    if (text.trim() === '') {
                        body = {};
                    } else if (/^[\x20\x09\x0a\x0d]*[\[{]/.test(text)) {
                        try { body = JSON.parse(text); } catch (e) { return reject(res, 400, 'Invalid JSON body'); }
                    } else {
                        return reject(res, 400, 'Invalid JSON body');
                    }
                } else {
                    body = Object.fromEntries(new URLSearchParams(text));
                }
                logSource(req, received, out.length);
                req.body = body;
                req._body = true;
                delete req.headers['content-encoding'];
                next();
            });
        });
    };
};
