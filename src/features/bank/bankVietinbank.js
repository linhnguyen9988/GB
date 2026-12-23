'use strict';
const crypto = require('node:crypto');
const { client, failure } = require('./bankHttpClient');
const { normalizeTransaction, solveCaptcha } = require('./bankVietinbankCore');
const ORIGIN = 'https://api-ipay.vietinbank.vn';
// Public iPay web key, checked against the bank's 5.0.26 frontend on 2026-12-04.
const PUBLIC_KEY =
    '-----BEGIN PUBLIC KEY-----\nMIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDLenQHmHpaqYX4IrRVM8H1uB21\nxWuY+clsvn79pMUYR2KwIEfeHcnZFFshjDs3D2ae4KprjkOFZPYzEWzakg2nOIUV\nWO+Q6RlAU1+1fxgTvEXi4z7yi+n0Zs0puOycrm8i67jsQfHi+HgdMxCaKzHvbECr\n+JWnLxnEl6615hEeMQIDAQAB\n-----END PUBLIC KEY-----';
const escape = value =>
    encodeURIComponent(String(value)).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
function signature(data) {
    return crypto
        .createHash('md5')
        .update(
            Object.keys(data)
                .sort((a, b) => a.localeCompare(b))
                .filter(k => data[k] !== undefined)
                .map(k => (data[k] === null ? escape(k) : escape(k) + '=' + escape(data[k])))
                .join('&')
        )
        .digest('hex');
}
function encryptPayload(data, key = PUBLIC_KEY) {
    const publicKey = crypto.createPublicKey(key),
        bytes = Buffer.from(JSON.stringify(data));
    const max = Math.ceil(publicKey.asymmetricKeyDetails.modulusLength / 8) - 42;
    const count = Math.ceil(bytes.length / max) || 1,
        size = Math.ceil(bytes.length / count) || 1,
        parts = [];
    // Match node-rsa's balanced chunks, RSA-OAEP SHA-1, then concatenate ciphertext.
    for (let i = 0; i < count; i++)
        parts.push(
            crypto.publicEncrypt(
                { key: publicKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' },
                bytes.subarray(i * size, (i + 1) * size)
            )
        );
    return { encrypted: Buffer.concat(parts).toString('base64') };
}
class Vietinbank {
    constructor(config, request, { publicKey = PUBLIC_KEY } = {}) {
        this.publicKey = publicKey;
        this.config = config;
        this.session = null;
        this.challenge = null;
        this.captcha = null;
        this.answer = null;
        this.captchaFailures = 0;
        this.device = crypto
            .createHash('sha256')
            .update('GB-iPay:' + config.username)
            .digest('hex');
        const transport =
            request || (options => require('axios').request({ ...options, validateStatus: s => s >= 200 && s < 500 }));
        this.http = client({
            request: transport,
            origins: [ORIGIN],
            allow: (m, u) =>
                (m === 'GET' && /^\/api\/get-captcha\/[A-Z0-9]{9}$/.test(u.pathname)) ||
                (m === 'POST' &&
                    ['/ipay/wa/signIn', '/ipay/wa/getEntitiesAndAccounts', '/ipay/wa/getHistTransactions'].includes(
                        u.pathname
                    )),
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
                'User-Agent': 'Mozilla/5.0',
                Origin: 'https://ipay.vietinbank.vn',
                Referer: 'https://ipay.vietinbank.vn/'
            }
        });
        this.client = {
            destroy: async () => {
                this.session = null;
                this.answer = null;
                this.captcha = null;
                this.challenge = null;
            }
        };
    }
    getAuthInfo() {
        return this.challenge
            ? { ...this.challenge }
            : { kind: 'retry', message: 'Bấm đăng nhập lại để kết nối VietinBank iPay.' };
    }
    submitAuth({ challengeId, value }) {
        if (
            !this.challenge ||
            this.challenge.kind !== 'captcha' ||
            this.challenge.id !== challengeId ||
            !/^\d{6}$/.test(value) ||
            !this.captcha ||
            Date.now() - this.captcha.created > 180000
        )
            throw failure('BANK_AUTH_EXPIRED');
        this.answer = value;
    }
    async post(path, values) {
        const payload = {
            ...values,
            lang: 'vi',
            channel: 'IB',
            requestId: crypto.randomBytes(9).toString('hex').slice(0, 12).toUpperCase() + '|' + Date.now()
        };
        if (this.session) payload.sessionId = this.session;
        payload.signature = signature(payload);
        const r = await this.http.send('POST', ORIGIN + path, encryptPayload(payload, this.publicKey));
        if (r.status === 429) throw failure('BANK_REQUEST_LIMIT');
        if (!r.data || typeof r.data !== 'object' || Array.isArray(r.data)) throw failure('INVALID_BANK_DATA');
        if (r.data.requestId !== undefined && r.data.requestId !== payload.requestId)
            throw failure('INVALID_BANK_DATA');
        return r.data;
    }
    async authenticate() {
        if (!this.captcha) {
            const id = Array.from(
                { length: 9 },
                () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[crypto.randomInt(36)]
            ).join('');
            const r = await this.http.send('GET', ORIGIN + '/api/get-captcha/' + id, null, { responseType: 'text' }),
                svg = String(r.data);
            if (
                svg.length > 200000 ||
                !/<svg\b/.test(svg) ||
                /<(?:script|foreignObject|image)\b|<!ENTITY|\bhref\s*=|url\s*\(/i.test(svg)
            )
                throw failure('INVALID_BANK_DATA');
            this.captcha = { id, created: Date.now() };
            this.answer = solveCaptcha(svg);
            if (!this.answer) {
                const png = await require('sharp')(Buffer.from(svg), { limitInputPixels: 1000000 })
                    .resize(384, 96, { fit: 'contain', background: 'white' })
                    .flatten({ background: 'white' })
                    .png()
                    .toBuffer();
                this.challenge = {
                    id: crypto.randomUUID(),
                    kind: 'captcha',
                    message: 'Chưa tự đọc chắc chắn captcha VietinBank. Nhập 6 số trong ảnh để tiếp tục.',
                    image: 'data:image/png;base64,' + png.toString('base64')
                };
                throw failure('BANK_AUTH_PENDING');
            }
        }
        if (Date.now() - this.captcha.created > 180000) {
            this.captcha = null;
            this.answer = null;
            throw failure('BANK_AUTH_EXPIRED');
        }
        if (!this.answer) throw failure('BANK_AUTH_PENDING');
        const captcha = this.captcha,
            answer = this.answer;
        this.answer = null;
        this.captcha = null;
        const r = await this.post('/ipay/wa/signIn', {
            accessCode: this.config.password,
            userName: this.config.username,
            captchaCode: answer,
            captchaId: captcha.id,
            browserInfo: 'Chrome-131',
            clientInfo: '127.0.0.1;Linux',
            deviceIdentity: this.device,
            screenResolution: '1440x900'
        });
        if (r.error !== false || !r.sessionId) {
            if (['INVALID_CAPTCHA', 'EXPIRED_CAPTCHA'].includes(String(r.errorCode)) && ++this.captchaFailures < 3) {
                this.challenge = null;
                throw failure('BANK_AUTH_PENDING');
            }
            const messages = {
                LOGON_CREDENTIALS_REJECTED: 'VietinBank báo tên đăng nhập hoặc mật khẩu chưa đúng.',
                LOGON_ATTEMPTS_EXCEEDED: 'VietinBank giới hạn số lần đăng nhập. Kiểm tra trong iPay trước khi thử lại.',
                ACCESS_REVOKED: 'VietinBank đã thu hồi quyền truy cập phiên này. Kiểm tra tài khoản trong iPay.'
            };
            this.challenge = {
                id: crypto.randomUUID(),
                kind: 'retry',
                message:
                    messages[r.errorCode] ||
                    'VietinBank chưa chấp nhận đăng nhập. Kiểm tra thông tin hoặc hoàn tất xác thực trong iPay rồi đăng nhập lại.'
            };
            throw failure('BANK_AUTH_REQUIRED');
        }
        this.session = String(r.sessionId);
        this.challenge = null;
        this.captchaFailures = 0;
    }
    async getTransactionsHistory({ accountNumber, fromDate, toDate }) {
        this.http.reset();
        if (!this.session) await this.authenticate();
        const accounts = await this.post('/ipay/wa/getEntitiesAndAccounts', {});
        if (accounts.error !== false) {
            this.session = null;
            throw failure('BANK_AUTH_REQUIRED');
        }
        if (!Array.isArray(accounts.accounts)) throw failure('INVALID_BANK_DATA');
        const mine = accounts.accounts.find(a => String(a.number) === accountNumber);
        if (!mine || mine.currencyCode !== 'VND') throw failure('INVALID_BANK_ACCOUNT');
        const iso = value => {
            const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value || '');
            if (!m) throw failure('INVALID_BANK_DATE');
            return m[3] + '-' + m[2] + '-' + m[1];
        };
        const result = [],
            seen = new Set();
        for (let page = 0; page < 10; page++) {
            const r = await this.post('/ipay/wa/getHistTransactions', {
                accountNumber,
                startDate: iso(fromDate),
                endDate: iso(toDate),
                maxResult: '200',
                pageNumber: String(page),
                searchFromAmt: '',
                searchToAmt: '',
                searchKey: '',
                tranType: ''
            });
            if (r.error !== false) {
                this.session = null;
                throw failure('BANK_AUTH_REQUIRED');
            }
            if (!Array.isArray(r.transactions)) throw failure('INVALID_BANK_DATA');
            for (const raw of r.transactions) {
                const row = normalizeTransaction(accountNumber, raw);
                if (seen.has(row.id)) throw failure('BANK_HISTORY_PAGINATION');
                seen.add(row.id);
                result.push(row);
            }
            if (r.transactions.length < 200) return result;
        }
        throw failure('BANK_HISTORY_LIMIT');
    }
}
module.exports = { Vietinbank, encryptPayload, signature, PUBLIC_KEY };
