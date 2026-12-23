'use strict';
const crypto = require('node:crypto');
const { client, failure } = require('./bankHttpClient');
const { normalize } = require('./bankRowNormalizer');
const WEB = 'https://vcbdigibank.vietcombank.com.vn',
    API = 'https://digiapp.vietcombank.com.vn';
function crc16(value) {
    let crc = 0;
    for (const byte of Buffer.from(value)) {
        crc ^= byte;
        for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
    }
    return crc.toString(16);
}
class Vcb {
    constructor(config, request) {
        this.config = config;
        this.keys = null;
        this.publicKey = null;
        this.crcKey = null;
        this.session = null;
        this.challenge = null;
        this.answer = null;
        this.captchaToken = null;
        this.http = client({
            request: request || require('./bankVcbTransport').request,
            origins: [WEB, API],
            allow: (m, u) =>
                (u.origin === WEB && m === 'GET' && (u.pathname === '/auth' || u.pathname.endsWith('.js'))) ||
                (u.origin === API &&
                    ((m === 'GET' && u.pathname.startsWith('/utility-service/v2/captcha/MASS/')) ||
                        (m === 'POST' &&
                            ['/authen-service/v1/login', '/bank-service/v1/transaction-history'].includes(
                                u.pathname
                            )))),
            headers: {
                'User-Agent': 'Mozilla/5.0',
                'Accept': 'application/json, text/plain, */*',
                'x-channel': 'Web',
                Referer: WEB + '/'
            }
        });
        this.client = {
            destroy: async () => {
                this.session = null;
                this.keys = null;
                this.answer = null;
            }
        };
    }
    getAuthInfo() {
        return this.challenge
            ? { ...this.challenge }
            : { kind: 'retry', message: 'Bấm đăng nhập lại để bắt đầu xác thực Vietcombank.' };
    }
    submitAuth({ challengeId, value }) {
        if (this.challenge?.id !== challengeId || typeof value !== 'string' || value.length > 20)
            throw failure('BANK_AUTH_EXPIRED');
        this.answer = value;
    }
    async initialize() {
        if (this.keys) return;
        const publicOptions = {
            responseType: 'text',
            headers: {
                'x-channel': undefined,
                Referer: undefined,
                'User-Agent': undefined,
                Accept: 'text/html,application/javascript'
            }
        };
        const page = await this.http.send('GET', WEB + '/auth', null, publicOptions);
        const sources = [...String(page.data).matchAll(/<script[^>]+src=["']([^"']+)["']/gi)]
            .map(m => new URL(m[1], WEB + '/').href)
            .filter(u => /main\.[\w-]+\.js/.test(u));
        let config;
        for (const url of sources.slice(0, 3)) {
            const r = await this.http.send('GET', url, null, publicOptions);
            const read = name => new RegExp(name + '\\s*:\\s*["\']([^"\']+)["\']').exec(r.data)?.[1];
            const publicKey = read('publicKey'),
                crcKey = read('crcKey');
            if (publicKey && crcKey) {
                config = { publicKey, crcKey };
                break;
            }
        }
        if (!config) throw failure('BANK_PROTOCOL_CHANGED');
        const forge = require('node-forge');
        this.forge = forge;
        this.keys = forge.pki.rsa.generateKeyPair({ bits: 1024, workers: 0 });
        this.publicKey = forge.pki.publicKeyFromPem(forge.util.decode64(config.publicKey));
        this.crcKey = config.crcKey;
        this.clientPublicKey = forge.pki.publicKeyToPem(this.keys.publicKey).replace(/-----[\w ]+-----|\r|\n/g, '');
    }
    async post(path, data) {
        const f = this.forge,
            key = f.random.getBytesSync(32),
            iv = f.random.getBytesSync(16);
        const cipher = f.cipher.createCipher('AES-CTR', key);
        cipher.start({ iv });
        cipher.update(
            f.util.createBuffer(f.util.encodeUtf8(JSON.stringify({ clientPubKey: this.clientPublicKey, ...data })))
        );
        cipher.finish();
        const encrypted = {
            d: Buffer.concat([Buffer.from(iv, 'binary'), Buffer.from(cipher.output.getBytes(), 'binary')]).toString(
                'base64'
            ),
            k: f.util.encode64(this.publicKey.encrypt(f.util.encode64(key)))
        };
        const r = await this.http.send('POST', API + path, encrypted, {
            headers: {
                'Content-Type': 'application/json',
                'X-Lim-Id': crypto
                    .createHash('sha256')
                    .update(this.config.username + this.crcKey)
                    .digest('hex'),
                'X-Request-Id': String(Date.now()) + crypto.randomInt(100) + crc16(this.config.username)
            }
        });
        if (typeof r.data?.k !== 'string' || typeof r.data?.d !== 'string') throw failure('INVALID_BANK_DATA');
        const aes = Buffer.from(f.util.decodeUtf8(this.keys.privateKey.decrypt(f.util.decode64(r.data.k))), 'base64'),
            payload = Buffer.from(r.data.d, 'base64');
        if (aes.length !== 32 || payload.length < 17) throw failure('INVALID_BANK_DATA');
        const decipher = crypto.createDecipheriv('aes-256-ctr', aes, payload.subarray(0, 16));
        return JSON.parse(Buffer.concat([decipher.update(payload.subarray(16)), decipher.final()]).toString());
    }
    base() {
        return {
            user: this.config.username,
            browserId: this.config.browserId,
            lang: 'vi',
            E: null,
            sessionId: this.session?.sessionId || null,
            cif: this.session?.cif,
            mobileId: this.session?.mobileId,
            clientId: this.session?.clientId,
            DT: 'Windows',
            PM: 'Chrome',
            OV: '10',
            appVersion: ''
        };
    }
    async authenticate() {
        if (!/^[a-f0-9]{32}$/i.test(this.config.browserId || '')) {
            this.challenge = {
                id: crypto.randomUUID(),
                kind: 'browser',
                message:
                    'Vietcombank cần Browser ID của trình duyệt đã được ngân hàng xác thực. Điền Browser ID trong phần đăng nhập lại. Không tắt xác thực đăng nhập.'
            };
            throw failure('BANK_AUTH_REQUIRED');
        }
        await this.initialize();
        if (!this.captchaToken) {
            this.captchaToken = crypto.randomUUID();
            const r = await this.http.send('GET', API + '/utility-service/v2/captcha/MASS/' + this.captchaToken, null, {
                responseType: 'arraybuffer'
            });
            if (Buffer.from(r.data).length > 500000) throw failure('INVALID_BANK_DATA');
            this.challenge = {
                id: crypto.randomUUID(),
                kind: 'captcha',
                message: 'Nhập các ký tự trong ảnh xác thực của Vietcombank.',
                image: 'data:image/png;base64,' + Buffer.from(r.data).toString('base64')
            };
            throw failure('BANK_AUTH_PENDING');
        }
        if (this.answer === null) throw failure('BANK_AUTH_PENDING');
        const value = this.answer;
        this.answer = null;
        const r = await this.post('/authen-service/v1/login', {
            ...this.base(),
            mid: 6,
            password: this.config.password,
            captchaToken: this.captchaToken,
            captchaValue: value
        });
        this.captchaToken = null;
        if (r.code === '0111') {
            this.challenge = null;
            throw failure('BANK_AUTH_PENDING');
        }
        if (r.code !== '00') {
            this.challenge = {
                id: crypto.randomUUID(),
                kind: r.code === '20231' ? 'browser' : 'retry',
                message: ['0126', '0101'].includes(r.code)
                    ? 'Ngân hàng yêu cầu xác thực đăng nhập trên ứng dụng. Hoàn tất xác thực tại Vietcombank rồi kết nối lại; GB không tự bỏ qua bước này.'
                    : r.code === '20231'
                      ? 'Trình duyệt chưa được Vietcombank xác thực. Kiểm tra Browser ID của trình duyệt đã tin cậy.'
                      : 'Vietcombank chưa chấp nhận đăng nhập. Kiểm tra thông tin và trạng thái đăng nhập web.'
            };
            throw failure('BANK_AUTH_REQUIRED');
        }
        const info = r.userInfo || {};
        this.session = {
            sessionId: r.sessionId || info.sessionId,
            cif: info.cif,
            mobileId: info.mobileId,
            clientId: info.clientId
        };
        if (!this.session.sessionId || !this.session.cif) throw failure('INVALID_BANK_DATA');
        this.challenge = null;
    }
    async getTransactionsHistory({ accountNumber, fromDate, toDate }) {
        this.http.reset();
        if (!this.session) await this.authenticate();
        const rows = [];
        for (let page = 0; page < 10; page++) {
            const r = await this.post('/bank-service/v1/transaction-history', {
                ...this.base(),
                mid: 14,
                accountNo: accountNumber,
                accountType: 'D',
                fromDate,
                toDate,
                pageIndex: page,
                lengthInPage: 200
            });
            if (r.code !== '00') {
                this.session = null;
                throw failure('BANK_AUTH_REQUIRED');
            }
            if (!Array.isArray(r.transactions)) throw failure('INVALID_BANK_DATA');
            rows.push(...r.transactions.map(row => normalize('vietcombank', accountNumber, row)));
            if (r.transactions.length < 200) return rows;
        }
        throw failure('BANK_HISTORY_LIMIT');
    }
}
module.exports = { Vcb, crc16 };
