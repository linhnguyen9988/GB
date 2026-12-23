'use strict';
const axios = require('axios');
function failure(code) {
    return Object.assign(new Error(code), { code });
}
function client({ origins, allow, headers = {}, request = axios.request }) {
    let remaining = 20;
    return {
        reset() {
            remaining = 20;
        },
        async send(method, url, data, extra = {}) {
            const parsed = new URL(url);
            if (parsed.protocol !== 'https:' || !origins.includes(parsed.origin) || !allow(method, parsed))
                throw failure('BANK_READ_ONLY_BLOCK');
            if (--remaining < 0) throw failure('BANK_REQUEST_LIMIT');
            try {
                return await request({
                    url: parsed.href,
                    method,
                    data,
                    timeout: 15000,
                    maxRedirects: 0,
                    maxContentLength: 8 * 1024 * 1024,
                    validateStatus: s => s >= 200 && s < 400,
                    headers: { ...headers, ...extra.headers },
                    responseType: extra.responseType || 'json'
                });
            } catch (e) {
                if (e.response?.status === 401 || e.response?.status === 403) throw failure('BANK_AUTH_REQUIRED');
                throw failure(e.code === 'ECONNABORTED' ? 'BANK_TIMEOUT' : 'BANK_CONNECTION_FAILED');
            }
        }
    };
}
module.exports = { client, failure };
