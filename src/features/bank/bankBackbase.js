'use strict';
const { randomBytes, createHash, randomUUID } = require('node:crypto');
const { CookieJar } = require('tough-cookie');
const { client, failure } = require('./bankHttpClient');
const { normalize } = require('./bankRowNormalizer');
const SETTINGS = {
    ocb: {
        origin: 'https://ocbomni.ocb.com.vn',
        issuer: 'https://identity-omni.ocb.com.vn',
        clientId: 'bb-web-client',
        redirect: '/select-context',
        version: 'v3'
    },
    techcombank: {
        origin: 'https://onlinebanking.techcombank.com.vn',
        issuer: 'https://identity-tcb.techcombank.com.vn',
        clientId: 'tcb-web-client',
        redirect: '/redirect',
        version: 'v2'
    }
};
function decode(s) {
    return String(s || '')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}
function attributes(tag) {
    return Object.fromEntries(
        [...tag.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(m => [
            m[1].toLowerCase(),
            decode(m[2] ?? m[3])
        ])
    );
}
function parseForm(html, url) {
    const match = /<form\b[^>]*>[\s\S]*?<\/form>/i.exec(html);
    if (!match) return null;
    const tag = attributes(match[0].slice(0, match[0].indexOf('>') + 1));
    const fields = {},
        names = [];
    for (const m of match[0].matchAll(/<input\b[^>]*>/gi)) {
        const a = attributes(m[0]);
        if (!a.name || ['button', 'submit', 'checkbox', 'radio'].includes(a.type)) continue;
        fields[a.name] = a.value || '';
        names.push(a.name);
    }
    return { url: new URL(tag.action || url, url).href, fields, names };
}
class Backbase {
    constructor(config, request) {
        this.config = config;
        this.settings = SETTINGS[config.bank];
        if (!this.settings) throw failure('INVALID_BANK');
        this.jar = new CookieJar();
        this.token = null;
        this.refresh = null;
        this.flow = null;
        this.challenge = null;
        this.answer = null;
        this.arrangement = null;
        const { origin, issuer } = this.settings;
        this.http = client({
            request,
            origins: [origin, issuer],
            allow: (m, u) =>
                (u.origin === issuer &&
                    ((m === 'GET' && u.pathname.startsWith('/auth/')) ||
                        (m === 'POST' &&
                            (/^\/auth\/realms\/backbase\/login-actions\//.test(u.pathname) ||
                                u.pathname.endsWith('/protocol/openid-connect/token'))))) ||
                (u.origin === origin &&
                    m === 'GET' &&
                    (/^\/api\/arrangement-manager\/client-api\/v2\/(productsummary|arrangement-views)/.test(
                        u.pathname
                    ) ||
                        /^\/api\/transaction-manager\/client-api\/v[23]\/transactions$/.test(u.pathname))),
            headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json, text/html' }
        });
        this.client = {
            destroy: async () => {
                this.token = null;
                this.refresh = null;
                this.flow = null;
                this.jar.removeAllCookiesSync();
            }
        };
    }
    async request(method, url, data, type = 'text') {
        const headers = { Cookie: this.jar.getCookieStringSync(url) };
        if (method === 'POST') headers['Content-Type'] = 'application/x-www-form-urlencoded';
        if (this.token && url.startsWith(this.settings.origin + '/api/'))
            headers.Authorization = 'Bearer ' + this.token;
        const r = await this.http.send(method, url, data, { headers, responseType: type });
        for (const cookie of r.headers['set-cookie'] || []) this.jar.setCookieSync(cookie, url, { ignoreError: true });
        return r;
    }
    getAuthInfo() {
        return this.challenge
            ? { ...this.challenge }
            : { kind: 'retry', message: 'Bấm đăng nhập lại để kết nối ngân hàng.' };
    }
    submitAuth({ challengeId, value }) {
        if (this.challenge && challengeId !== this.challenge.id) throw failure('BANK_AUTH_EXPIRED');
        if (typeof value !== 'string' || value.length > 100) throw failure('BANK_AUTH_INVALID');
        this.answer = value;
    }
    async tokens(payload) {
        const u = this.settings.issuer + '/auth/realms/backbase/protocol/openid-connect/token';
        const r = await this.request(
            'POST',
            u,
            new URLSearchParams({ ...payload, client_id: this.settings.clientId }).toString(),
            'json'
        );
        if (!r.data?.access_token) throw failure('BANK_AUTH_REQUIRED');
        this.expiresAt = Date.now() + Math.max(15, Number(r.data.expires_in || 300) - 30) * 1000;
        this.token = r.data.access_token;
        this.refresh = r.data.refresh_token || this.refresh;
        this.flow = null;
        this.challenge = null;
        this.answer = null;
    }
    async consume(response, url, depth = 0) {
        if (depth > 8) throw failure('BANK_AUTH_CHANGED');
        if (response.headers.location) {
            const next = new URL(response.headers.location, url);
            if (
                next.origin === this.settings.origin &&
                next.pathname === this.settings.redirect &&
                next.searchParams.has('code')
            ) {
                if (next.searchParams.get('state') !== this.flow.state) throw failure('BANK_AUTH_INVALID');
                return this.tokens({
                    grant_type: 'authorization_code',
                    code: next.searchParams.get('code'),
                    redirect_uri: this.settings.origin + this.settings.redirect,
                    code_verifier: this.flow.verifier
                });
            }
            const r = await this.request('GET', next.href);
            return this.consume(r, next.href, depth + 1);
        }
        let data = response.data;
        if (typeof data === 'string') {
            try {
                data = JSON.parse(data);
            } catch (_) {}
        }
        if (data && typeof data === 'object' && data.status) {
            if (data.status === 'CONFIRMED' && data.actionUrl) {
                const next = new URL(data.actionUrl, url).href;
                const r = await this.request('POST', next, 'oob-authn-action=confirmation-continue');
                return this.consume(r, next, depth + 1);
            }
            if (data.status === 'PENDING') {
                if (data.actionUrl) this.flow.form.url = new URL(data.actionUrl, url).href;
                this.challenge = {
                    id: this.challenge?.id || randomUUID(),
                    kind: 'app',
                    message: 'Mở ứng dụng ngân hàng trên điện thoại và xác nhận đăng nhập.'
                };
                return;
            }
            throw failure('BANK_AUTH_REQUIRED');
        }
        if (typeof data !== 'string') throw failure('BANK_AUTH_CHANGED');
        const form = parseForm(data, url);
        if (!form) throw failure('BANK_AUTH_CHANGED');
        this.flow.form = form;
        const password = form.names.find(n => /password/i.test(n));
        const username = form.names.find(n => /username/i.test(n));
        if (password || username) {
            if (this.flow.submitted) throw failure('BANK_AUTH_REQUIRED');
            this.flow.submitted = true;
            if (username) form.fields[username] = this.config.username;
            if (password) form.fields[password] = this.config.password;
            form.fields.threatMetrixBrowserType = 'DESKTOP_BROWSER';
            const r = await this.request('POST', form.url, new URLSearchParams(form.fields).toString());
            return this.consume(r, form.url, depth + 1);
        }
        const otp = form.names.find(n => /otp|verification.?code|auth.?code/i.test(n));
        if (otp) {
            this.flow.field = otp;
            this.challenge = {
                id: randomUUID(),
                kind: 'otp',
                message: 'Nhập OTP đăng nhập được ngân hàng gửi cho bạn.'
            };
            return;
        }
        this.challenge = {
            id: randomUUID(),
            kind: 'app',
            message: 'Mở ứng dụng ngân hàng và xác nhận yêu cầu đăng nhập.'
        };
    }
    async authenticate() {
        if (!this.flow) {
            const verifier = randomBytes(32).toString('base64url'),
                state = randomBytes(24).toString('base64url');
            this.flow = { verifier, state, started: Date.now(), submitted: false };
            const u =
                this.settings.issuer +
                '/auth/realms/backbase/protocol/openid-connect/auth?' +
                new URLSearchParams({
                    response_type: 'code',
                    client_id: this.settings.clientId,
                    redirect_uri: this.settings.origin + this.settings.redirect,
                    scope: 'openid',
                    state,
                    nonce: randomBytes(24).toString('base64url'),
                    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
                    code_challenge_method: 'S256',
                    ui_locales: 'vi'
                });
            const r = await this.request('GET', u);
            await this.consume(r, u);
        } else {
            if (Date.now() - this.flow.started > 180000) throw failure('BANK_AUTH_EXPIRED');
            if (this.challenge?.kind === 'otp') {
                if (this.answer === null) throw failure('BANK_AUTH_PENDING');
                const form = this.flow.form;
                form.fields[this.flow.field] = this.answer;
                this.answer = null;
                const r = await this.request('POST', form.url, new URLSearchParams(form.fields).toString());
                await this.consume(r, form.url);
            } else if (this.challenge?.kind === 'app') {
                const form = this.flow.form;
                const payload =
                    this.config.bank === 'ocb' ? 'responseType=system-poll' : 'oob-authn-action=confirmation-poll';
                const r = await this.request('POST', form.url, payload);
                await this.consume(r, form.url);
            }
        }
        if (!this.token) throw failure('BANK_AUTH_PENDING');
    }
    async getTransactionsHistory({ accountNumber }) {
        this.http.reset();
        if (this.expiresAt && Date.now() >= this.expiresAt) this.token = null;
        if (!this.token && this.refresh)
            await this.tokens({ grant_type: 'refresh_token', refresh_token: this.refresh });
        if (!this.token) await this.authenticate();
        const base = this.settings.origin + '/api/';
        if (!this.arrangement) {
            const r = await this.request('GET', base + 'arrangement-manager/client-api/v2/productsummary', '', 'json');
            const matches = [];
            function walk(v) {
                if (Array.isArray(v)) v.forEach(walk);
                else if (v && typeof v === 'object') {
                    if ([v.BBAN, v.bban, v.accountNumber].some(n => String(n || '') === accountNumber) && v.id)
                        matches.push(v.id);
                    Object.values(v).forEach(x => {
                        if (x && typeof x === 'object') walk(x);
                    });
                }
            }
            walk(r.data);
            if (new Set(matches).size !== 1) throw failure('BANK_ACCOUNT_NOT_FOUND');
            this.arrangement = matches[0];
        }
        const result = [],
            today = new Date(),
            start = new Date(today.getTime() - 48 * 3600000),
            end = new Date(today.getTime() + 86400000);
        const day = d =>
            new Intl.DateTimeFormat('en-CA', {
                timeZone: 'Asia/Ho_Chi_Minh',
                year: 'numeric',
                month: '2-digit',
                day: '2-digit'
            }).format(d);
        for (let page = 0; page < 10; page++) {
            const qs = new URLSearchParams({
                bookingDateGreaterThan: day(start),
                bookingDateLessThan: day(end),
                arrangementId: this.arrangement,
                from: String(page * 200),
                size: '200',
                orderBy: 'bookingDate',
                direction: 'DESC'
            });
            let r;
            try {
                r = await this.request(
                    'GET',
                    base + 'transaction-manager/client-api/' + this.settings.version + '/transactions?' + qs,
                    '',
                    'json'
                );
            } catch (e) {
                if (e.code === 'BANK_AUTH_REQUIRED') {
                    this.token = null;
                    this.arrangement = null;
                }
                throw e;
            }
            const rows = Array.isArray(r.data) ? r.data : Array.isArray(r.data?.items) ? r.data.items : null;
            if (!rows) throw failure('INVALID_BANK_DATA');
            for (const row of rows) {
                if (row.arrangementId && row.arrangementId !== this.arrangement) throw failure('INVALID_BANK_DATA');
                result.push(normalize(this.config.bank, accountNumber, row));
            }
            if (rows.length < 200) return result;
        }
        throw failure('BANK_HISTORY_LIMIT');
    }
}
module.exports = { Backbase, parseForm };
