'use strict';
const { randomUUID } = require('node:crypto');
const { client, failure } = require('./bankHttpClient');
const { normalize } = require('./bankRowNormalizer');
const ORIGIN = 'https://apiapp.acb.com.vn';
class Acb {
    constructor(config, request) {
        this.config = config;
        this.deviceId = randomUUID().toUpperCase();
        this.token = null;
        this.refresh = null;
        this.http = client({
            request,
            origins: [ORIGIN],
            allow: (m, u) =>
                (m === 'POST' && ['/mb/v2/auth/tokens', '/mb/v2/auth/refresh'].includes(u.pathname)) ||
                (m === 'GET' && u.pathname === '/mb/legacy/ss/cs/bankservice/saving/tx-history'),
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
                apikey: 'CQk6S5usauGmMgMYLGqCuDtgtqIM8FI1',
                'User-Agent': 'ACB-MBA/8 CFNetwork/1335.0.3 Darwin/21.6.0',
                'x-app-version': '3.26.0'
            }
        });
        this.client = {
            destroy: async () => {
                this.token = null;
                this.refresh = null;
            }
        };
    }
    getAuthInfo() {
        return {
            kind: 'retry',
            message: 'Bấm kết nối lại sau khi kiểm tra tên đăng nhập, mật khẩu hoặc xác thực trong ứng dụng ACB.'
        };
    }
    submitAuth() {
        this.token = null;
        this.refresh = null;
    }
    async login() {
        const r = await this.http.send(
            'POST',
            ORIGIN + '/mb/v2/auth/tokens',
            {
                username: this.config.username,
                password: this.config.password,
                deviceId: this.deviceId,
                clientId: 'iuSuHYVufIUuNIREV0FB9EoLn9kHsDbm'
            },
            { headers: { 'x-request-id': randomUUID() } }
        );
        if (!r.data?.accessToken) throw failure('BANK_AUTH_REQUIRED');
        this.token = r.data.accessToken;
        this.refresh = r.data.refreshToken;
    }
    async getTransactionsHistory({ accountNumber }) {
        this.http.reset();
        if (!this.token) await this.login();
        const url =
            ORIGIN +
            '/mb/legacy/ss/cs/bankservice/saving/tx-history?' +
            new URLSearchParams({ maxRows: '1000', account: accountNumber });
        let r;
        try {
            r = await this.http.send('GET', url, null, {
                headers: { Authorization: 'Bearer ' + this.token, 'x-request-id': randomUUID() }
            });
        } catch (e) {
            if (e.code !== 'BANK_AUTH_REQUIRED' || !this.refresh) throw e;
            const token = await this.http.send('POST', ORIGIN + '/mb/v2/auth/refresh', null, {
                headers: { Authorization: 'Bearer ' + this.refresh, 'x-request-id': randomUUID() }
            });
            if (!token.data?.accessToken) throw failure('BANK_AUTH_REQUIRED');
            this.token = token.data.accessToken;
            this.refresh = token.data.refreshToken || this.refresh;
            r = await this.http.send('GET', url, null, {
                headers: { Authorization: 'Bearer ' + this.token, 'x-request-id': randomUUID() }
            });
        }
        if (!Array.isArray(r.data?.data)) throw failure('INVALID_BANK_DATA');
        const rows = r.data.data.map(row => normalize('acb', accountNumber, row));
        const since = Date.now() - 48 * 3600000;
        const stamp = row => {
            const m = /^(\d{2})\/(\d{2})\/(\d{4}) (.*)$/.exec(row.occurredAt);
            return m ? Date.parse(`${m[3]}-${m[2]}-${m[1]}T${m[4]}+07:00`) : NaN;
        };
        if (rows.some(row => !Number.isFinite(stamp(row)))) throw failure('INVALID_BANK_DATA');
        if (rows.length >= 1000 && Math.min(...rows.map(stamp)) >= since) throw failure('BANK_HISTORY_LIMIT');
        return rows.filter(row => stamp(row) >= since);
    }
}
module.exports = { Acb };
