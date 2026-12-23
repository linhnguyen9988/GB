'use strict';
const DBConnection = require('../../configs/DBConnection');
const { getBrowser } = require('./browserService');
const zalo = require('../zalo/zaloConnection');

const APP_ID = '806726706158427';
const GRAPH = 'https://graph.facebook.com/' + (process.env.STREAMLABS_GRAPH_VERSION || 'v23.0');
const INTERVAL_MS = Number(process.env.STREAMLABS_TOKEN_INTERVAL_MS || 50 * 60 * 1000);
const LEAD_SEC = Number(process.env.STREAMLABS_TOKEN_LEAD_SEC || 600);
const FAIL_RETRY_MS = Number(process.env.STREAMLABS_FAIL_RETRY_MS || 5 * 60 * 1000);
const MIN_DELAY_MS = Number(process.env.STREAMLABS_MIN_DELAY_MS || 5 * 60 * 1000);
let lastAutoOk = null;
let schedulerTimer = null;
const NAV_TIMEOUT = Number(process.env.STREAMLABS_NAV_TIMEOUT_MS || 60000);
const WAIT_TIMEOUT = Number(process.env.STREAMLABS_WAIT_TIMEOUT_MS || 90000);

const DEFAULT_CONSENT_URL = 'https://www.facebook.com/privacy/consent/?flow=gdp&params%5Bapp_id%5D=806726706158427&params%5Blogger_id%5D=%2201a29ed1-a418-74ab-a9b2-aeac9cd709ef%22&params%5Bnext%5D=%22confirm%22&params%5Bredirect_uri%5D=%22https%3A%5C%2F%5C%2Fstreamlabs.com%5C%2Ffacebook%5C%2Fauth%22&params%5Bresponse_type%5D=%22token%22&params%5Bscope%5D=%5B%22email%22%2C%22pages_show_list%22%2C%22pages_manage_metadata%22%2C%22pages_read_engagement%22%2C%22pages_read_user_content%22%2C%22pages_manage_posts%22%2C%22pages_manage_engagement%22%2C%22business_management%22%5D&params%5Bsdk%5D=%22php-sdk-5.7.0%22&params%5Bstate%5D=%2263d2f3dc553e7c4325f65a76a2e0c2015b07f422-login%22&params%5Bsteps%5D=%7B%7D&params%5Bversioned_sdk%5D=%22php-sdk-5.7.0%22&params%5Bcui_gk%5D=%22%5BPASS%5D%3Aconfirm%22&source=gdp_delegated&cache_buster=-327108478490944559';

const SCOPES = 'email,pages_show_list,pages_manage_metadata,pages_read_engagement,pages_read_user_content,pages_manage_posts,pages_manage_engagement,business_management';

function dialogOauthUrl() {
    const params = new URLSearchParams({
        client_id: APP_ID,
        redirect_uri: 'https://streamlabs.com/facebook/auth',
        response_type: 'token',
        scope: SCOPES,
        state: 'gb-sl-' + Date.now()
    });
    return 'https://www.facebook.com/dialog/oauth?' + params.toString();
}

function candidateUrls() {
    const urls = [];
    if (process.env.STREAMLABS_CONSENT_URL) urls.push(process.env.STREAMLABS_CONSENT_URL);
    urls.push(dialogOauthUrl());
    urls.push(DEFAULT_CONSENT_URL);
    return [...new Set(urls)];
}

function hostOf(url) { try { return new URL(url).host; } catch (_) { return ''; } }

async function dumpDiagnostics(page, url) {
    try {
        const snap = await page.evaluate(() => {
            const vis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
            const buttons = Array.from(document.querySelectorAll('[role="button"], button, input[type="submit"], a[role="button"], div[tabindex]'))
                .filter(vis)
                .map(el => ({ tag: el.tagName, role: el.getAttribute('role'), text: (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 60), aria: el.getAttribute('aria-label') }))
                .filter(b => b.text || b.aria).slice(0, 30);
            return {
                host: location.host, title: document.title,
                login: !!document.querySelector('input[name="email"], input[name="pass"]'),
                buttons,
                body: (document.body ? document.body.innerText : '').replace(/\s+/g, ' ').trim().slice(0, 400)
            };
        });
        console.error('[Streamlabs][DEBUG] url=' + url);
        console.error('[Streamlabs][DEBUG] host=' + snap.host + ' | title=' + snap.title + ' | login=' + snap.login);
        console.error('[Streamlabs][DEBUG] buttons=' + JSON.stringify(snap.buttons));
        console.error('[Streamlabs][DEBUG] body=' + snap.body);
        try { await page.screenshot({ path: 'streamlabs-debug.png' }); console.error('[Streamlabs][DEBUG] screenshot luu tai streamlabs-debug.png trong thu muc GB'); } catch (_) {}
    } catch (error) {
        console.error('[Streamlabs][DEBUG] khong dump duoc trang: ' + error.message);
    }
}

const CONFIRM_XPATH = '/html/body/div[1]/div/div/div/div/div/div/div[1]/div/div/div/div/div/div/div/div[3]/div/div/div/div/div[2]/div[1]/div/div/div/div/div';

let schemaReady = null;
function ensureSchema() {
    if (!schemaReady) {
        schemaReady = (async () => {
            const [columns] = await DBConnection.query('SHOW COLUMNS FROM pageinfo');
            const names = new Set(columns.map(column => column.Field));
            if (!names.has('app_id')) await DBConnection.query('ALTER TABLE pageinfo ADD COLUMN app_id VARCHAR(32) NULL');
            await DBConnection.query(
                `CREATE TABLE IF NOT EXISTS gb_streamlabs_page_token (
                    pageid VARCHAR(32) NOT NULL PRIMARY KEY,
                    accesstoken TEXT NOT NULL,
                    name VARCHAR(255) NULL,
                    app_id VARCHAR(32) NULL,
                    token_expires_at BIGINT NULL,
                    data_access_expires_at BIGINT NULL,
                    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
            );
            await DBConnection.query(
                `CREATE TABLE IF NOT EXISTS gb_streamlabs_token_log (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    ran_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    trigger_by VARCHAR(16) NOT NULL DEFAULT 'auto',
                    ok TINYINT NOT NULL DEFAULT 0,
                    pages INT NOT NULL DEFAULT 0,
                    account VARCHAR(190) NULL,
                    message VARCHAR(255) NULL
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
            );
        })().catch(error => { schemaReady = null; throw error; });
    }
    return schemaReady;
}

async function writeLog(trigger, ok, pages, account, message) {
    try {
        await DBConnection.query(
            'INSERT INTO gb_streamlabs_token_log (trigger_by, ok, pages, account, message) VALUES (?, ?, ?, ?, ?)',
            [String(trigger || 'auto').slice(0, 16), ok ? 1 : 0, Number(pages) || 0, (account || '').slice(0, 190), (message || '').slice(0, 255)]
        );
        await DBConnection.query(
            'DELETE FROM gb_streamlabs_token_log WHERE id <= (SELECT x.id FROM (SELECT id FROM gb_streamlabs_token_log ORDER BY id DESC LIMIT 1 OFFSET 50) x)'
        ).catch(() => {});
    } catch (error) {
        console.error('[Streamlabs] Không ghi được log:', error.message);
    }
}

async function grabShortToken(page, log, startUrl) {
    let captured = null;
    const frameUrl = (frame) => { try { return frame.url(); } catch (_) { return ''; } };
    const onNav = (frame) => {
        if (frame === page.mainFrame()) {
            const u = frameUrl(frame);
            if (!captured && /[#?&]access_token=/.test(u)) captured = u;
        }
    };
    page.on('framenavigated', onNav);
    try {
        await page.evaluateOnNewDocument(() => {
            try { if (/[#?&]access_token=/.test(location.href)) window.__capStreamlabs = location.href; } catch (e) {}
        });
    } catch (_) {}

    let clicked = false;
    let sawRedirect = false;
    let lastError = '';
    try {
        await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT });
        const deadline = Date.now() + WAIT_TIMEOUT;
        while (Date.now() < deadline) {
            if (captured) break;
            const backup = await page.evaluate(() => {
                try { return window.__capStreamlabs || (/[#?&]access_token=/.test(location.href) ? location.href : null); }
                catch (e) { return null; }
            }).catch(() => null);
            if (typeof backup === 'string' && /access_token=/.test(backup)) { captured = backup; break; }

            const state = await page.evaluate((xpath) => {
                const href = location.href;
                const info = { host: location.host };
                if (/[#?&]error(_description|_code)?=/.test(href)) info.error = href;
                let target = null;
                try { target = document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue; }
                catch (_) { target = null; }
                if (!target) {
                    const accepted = /^(continue as\b|continue\b|allow\b|authorize\b|next\b|confirm\b|ok\b|done\b|ti\u1ebfp t\u1ee5c\b|cho ph\u00e9p\b|\u0111\u1ed3ng \u00fd\b|x\u00e1c nh\u1eadn\b|xong\b)/i;
                    const denied = /^(cancel\b|not now\b|decline\b|h\u1ee7y\b|kh\u00f4ng ph\u1ea3i b\u00e2y gi\u1edd\b|t\u1eeb ch\u1ed1i\b)/i;
                    const nodes = Array.from(document.querySelectorAll('[role="button"], button, input[type="submit"], a[role="button"]'));
                    target = nodes.find(el => {
                        const rect = el.getBoundingClientRect();
                        if (rect.width <= 0 || rect.height <= 0 || getComputedStyle(el).visibility === 'hidden') return false;
                        const label = [el.innerText, el.getAttribute('aria-label'), el.getAttribute('value'), el.getAttribute('title')]
                            .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
                        return accepted.test(label) && !denied.test(label);
                    }) || null;
                }
                if (target) { target.click(); info.clicked = true; return info; }
                if (document.querySelector('input[name="email"], input[name="pass"], input#email, input#pass')) { info.login = true; return info; }
                info.waiting = true;
                return info;
            }, CONFIRM_XPATH).catch(() => ({ waiting: true }));

            if (state.host && /(^|\.)streamlabs\.com$/.test(state.host)) sawRedirect = true;
            if (state.login) throw new Error('Chromium tr\u00ean server ch\u01b0a \u0111\u0103ng nh\u1eadp Facebook. M\u1edf Chromium c\u1ee7a server, \u0111\u0103ng nh\u1eadp t\u00e0i kho\u1ea3n Page r\u1ed3i ch\u1ea1y l\u1ea1i.');
            if (state.error) lastError = state.error;
            if (state.clicked && !clicked) { clicked = true; log('\u0110\u00e3 b\u1ea5m n\u00fat \u0111\u1ed3ng \u00fd, ch\u1edd chuy\u1ec3n h\u01b0\u1edbng...'); }
            await new Promise(resolve => setTimeout(resolve, 200));
        }
    } finally {
        page.off('framenavigated', onNav);
    }

    if (!captured) {
        try { const u = page.url(); if (/[#?&]access_token=/.test(u)) captured = u; } catch (_) {}
    }

    if (!captured || !/access_token=/.test(captured)) {
        let detail = '';
        const probe = (captured && /access_token=/.test(captured)) ? '' : (captured || lastError || '');
        try {
            const u = new URL(probe);
            const frag = new URLSearchParams(u.hash.replace(/^#/, ''));
            detail = frag.get('error_description') || u.searchParams.get('error_description') || frag.get('error') || u.searchParams.get('error') || '';
        } catch (_) {}
        if (detail) throw new Error('Facebook t\u1eeb ch\u1ed1i c\u1ea5p quy\u1ec1n: ' + detail);
        if (!clicked && !sawRedirect) throw new Error('Kh\u00f4ng th\u1ea5y n\u00fat \u0111\u1ed3ng \u00fd tr\u00ean trang Facebook (layout \u0111\u00e3 \u0111\u1ed5i, ho\u1eb7c Chromium server ch\u01b0a \u0111\u0103ng nh\u1eadp \u0111\u00fang t\u00e0i kho\u1ea3n).');
        if (sawRedirect) throw new Error('\u0110\u00e3 chuy\u1ec3n h\u01b0\u1edbng v\u1ec1 Streamlabs nh\u01b0ng kh\u00f4ng \u0111\u1ecdc \u0111\u01b0\u1ee3c access_token (token b\u1ecb trang xo\u00e1 qu\u00e1 nhanh).');
        throw new Error('Kh\u00f4ng nh\u1eadn \u0111\u01b0\u1ee3c access_token. Ki\u1ec3m tra link \u0111\u1ed3ng \u00fd ho\u1eb7c phi\u00ean \u0111\u0103ng nh\u1eadp Chromium.');
    }

    const u = new URL(captured);
    const frag = new URLSearchParams(u.hash.replace(/^#/, ''));
    const token = frag.get('access_token') || u.searchParams.get('access_token');
    const expiresIn = Number(frag.get('expires_in') || u.searchParams.get('expires_in') || 0);
    const dataAccess = Number(frag.get('data_access_expiration_time') || u.searchParams.get('data_access_expiration_time') || 0);
    return { token, expiresIn, dataAccess };
}

async function graphGet(path, params) {
    const url = new URL(GRAPH + '/' + path);
    for (const key in params) url.searchParams.set(key, params[key]);
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.error) throw new Error(body.error && body.error.message ? body.error.message : ('Graph HTTP ' + response.status));
    return body;
}

async function savePageTokens(short) {
    const me = await graphGet('me', { fields: 'id,name', access_token: short.token });
    const pages = [];
    let next = GRAPH + '/me/accounts?' + new URLSearchParams({ fields: 'id,name,access_token', limit: '100', access_token: short.token }).toString();
    for (let guard = 0; next && guard < 50; guard += 1) {
        const response = await fetch(next, { signal: AbortSignal.timeout(20000) });
        const body = await response.json().catch(() => ({}));
        if (!response.ok || body.error) throw new Error(body.error && body.error.message ? body.error.message : ('Graph HTTP ' + response.status));
        if (Array.isArray(body.data)) pages.push(...body.data);
        next = body.paging && body.paging.next ? body.paging.next : null;
    }
    if (!pages.length) throw new Error('Không nhận được Page nào từ /me/accounts. Kiểm tra quyền pages_show_list.');

    const nowSec = Math.floor(Date.now() / 1000);
    const tokenExpiresAt = short.expiresIn > 0 ? nowSec + short.expiresIn : null;
    const dataAccessExpiresAt = short.dataAccess > 0 ? short.dataAccess : null;
    const sql = `INSERT INTO gb_streamlabs_page_token (pageid, accesstoken, name, app_id, token_expires_at, data_access_expires_at)
                 VALUES (?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE accesstoken = VALUES(accesstoken), name = VALUES(name), app_id = VALUES(app_id),
                     token_expires_at = VALUES(token_expires_at), data_access_expires_at = VALUES(data_access_expires_at)`;
    let saved = 0;
    for (const item of pages) {
        if (!item.id || !item.access_token) continue;
        await DBConnection.query(sql, [item.id, item.access_token, item.name || '', APP_ID, tokenExpiresAt, dataAccessExpiresAt]);
        saved += 1;
    }
    return { account: me.name || me.id || '', saved, names: pages.map(item => item.name || item.id) };
}

function nowVN() {
    return new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false });
}

function failureMsg(reason) {
    return '\u26a0\ufe0f GB: Kh\u00f4ng l\u1ea5y \u0111\u01b0\u1ee3c Page Token Facebook (Streamlabs).\n'
        + 'L\u00fd do: ' + reason + '\n'
        + 'L\u00fac: ' + nowVN() + '\n'
        + '\u1ea2nh/t\u00ean kh\u00e1ch t\u1eeb Facebook c\u00f3 th\u1ec3 kh\u00f4ng c\u1eadp nh\u1eadt t\u1edbi khi kh\u1eafc ph\u1ee5c.';
}

function recoveryMsg(saved, expiresInSec) {
    const mins = expiresInSec ? Math.round(expiresInSec / 60) : 0;
    return '\u2705 GB: \u0110\u00e3 l\u1ea5y l\u1ea1i Page Token Facebook'
        + (saved ? ' (' + saved + ' Page)' : '')
        + (mins ? ', token c\u00f2n ~' + mins + ' ph\u00fat.' : '.');
}

async function notifyZalo(text) {
    try {
        const [rows] = await DBConnection.query('SELECT shipment_group_id FROM gb_zalo_connection WHERE id = 1');
        const groupId = rows && rows[0] && rows[0].shipment_group_id;
        if (!groupId) { console.warn('[Streamlabs] Ch\u01b0a c\u1ea5u h\u00ecnh nh\u00f3m Zalo b\u00e1o \u0111\u01a1n v\u1ea5n \u0111\u1ec1, b\u1ecf qua c\u1ea3nh b\u00e1o.'); return; }
        const session = await zalo.openSavedSession(30000);
        if (!session) { console.warn('[Streamlabs] Kh\u00f4ng m\u1edf \u0111\u01b0\u1ee3c phi\u00ean Zalo \u0111\u1ec3 c\u1ea3nh b\u00e1o.'); return; }
        if (!(await zalo.isSavedSessionCurrent(session, groupId))) { console.warn('[Streamlabs] Nh\u00f3m Zalo \u0111\u00e3 \u0111\u1ed5i, b\u1ecf c\u1ea3nh b\u00e1o.'); return; }
        await zalo.sendText(session, groupId, text, session.groupThread);
        console.log('[Streamlabs] \u0110\u00e3 g\u1eedi c\u1ea3nh b\u00e1o v\u00e0o nh\u00f3m Zalo.');
    } catch (error) {
        console.error('[Streamlabs] Kh\u00f4ng g\u1eedi \u0111\u01b0\u1ee3c c\u1ea3nh b\u00e1o Zalo: ' + (error && error.message ? error.message : error));
    }
}

let inflight = null;
async function _runOnce(trigger) {
    await ensureSchema();
    const logs = [];
    const log = (line) => { logs.push(line); console.log('[Streamlabs] ' + line); };
    const browser = await getBrowser();
    const urls = candidateUrls();
    let short = null;
    let lastError = null;
    for (const url of urls) {
        const page = await browser.newPage();
        try {
            const got = await grabShortToken(page, log, url);
            if (got && got.token && got.token.length >= 40) { short = got; break; }
        } catch (error) {
            lastError = error;
            log('Thử đường "' + hostOf(url) + '" thất bại: ' + error.message);
            await dumpDiagnostics(page, url).catch(() => {});
        } finally {
            await page.close().catch(() => {});
        }
    }
    if (!short) {
        const message = (lastError && lastError.message) || 'Không lấy được Page Token.';
        await writeLog(trigger, 0, 0, '', message);
        if (trigger === 'auto') { if (lastAutoOk !== false) await notifyZalo(failureMsg(message)).catch(() => {}); lastAutoOk = false; }
        return { ok: false, pages: 0, message };
    }
    try {
        const result = await savePageTokens(short);
        const message = 'Đã cập nhật ' + result.saved + ' Page' + (short.expiresIn ? ' · token sống ~' + Math.round(short.expiresIn / 60) + ' phút' : '');
        await writeLog(trigger, 1, result.saved, result.account, message);
        if (trigger === 'auto') {
            if (lastAutoOk === false) await notifyZalo(recoveryMsg(result.saved, short.expiresIn)).catch(() => {});
            lastAutoOk = true;
        }
        return { ok: true, pages: result.saved, account: result.account, message, names: result.names, expiresInSec: short.expiresIn };
    } catch (error) {
        const message = error.message || 'Lưu Page Token thất bại.';
        await writeLog(trigger, 0, 0, '', message);
        if (trigger === 'auto') { if (lastAutoOk !== false) await notifyZalo(failureMsg(message)).catch(() => {}); lastAutoOk = false; }
        return { ok: false, pages: 0, message };
    }
}

function runOnce(trigger = 'manual') {
    if (inflight) return inflight;
    inflight = _runOnce(trigger).finally(() => { inflight = null; });
    return inflight;
}

async function lastRuns(limit = 10) {
    await ensureSchema();
    const count = Math.min(Math.max(Number(limit) || 10, 1), 50);
    const [rows] = await DBConnection.query(
        'SELECT id, ran_at, trigger_by, ok, pages, account, message FROM gb_streamlabs_token_log ORDER BY id DESC LIMIT ?',
        [count]
    );
    return rows;
}

function scheduleNext(delayMs) {
    if (schedulerTimer) clearTimeout(schedulerTimer);
    schedulerTimer = setTimeout(tick, Math.max(delayMs, 30000));
    if (schedulerTimer.unref) schedulerTimer.unref();
}

async function tick() {
    let delay = INTERVAL_MS;
    try {
        const r = await runOnce('auto');
        if (r.ok && Number(r.expiresInSec) > 0) {
            delay = Math.max((Number(r.expiresInSec) - LEAD_SEC) * 1000, MIN_DELAY_MS);
        } else if (!r.ok) {
            delay = FAIL_RETRY_MS;
        }
    } catch (_) {
        delay = FAIL_RETRY_MS;
    }
    scheduleNext(delay);
}

function startScheduler() {
    if (process.env.STREAMLABS_TOKEN_AUTO === '0') {
        console.log('[Streamlabs] Lịch tự lấy Page Token đang TẮT (STREAMLABS_TOKEN_AUTO=0).');
        return;
    }
    scheduleNext(45000);
    console.log('[Streamlabs] Lịch tự lấy Page Token: lấy lại ' + Math.round(LEAD_SEC / 60) + ' phút trước khi hết hạn, lỗi thì thử lại mỗi ' + Math.round(FAIL_RETRY_MS / 60000) + ' phút và báo nhóm Zalo.');
}

module.exports = { runOnce, lastRuns, startScheduler, ensureSchema, APP_ID };