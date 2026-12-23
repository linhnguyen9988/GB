'use strict';
const crypto = require('node:crypto');
const DBConnection = require('../../configs/DBConnection');
const { getBrowser } = require('./browserService');
const { noteTokenApp } = require('./facebookAppSecretProof');
const { FB_APP_ID: META_APP_ID, FB_LOGIN_CONFIG_ID, FB_GRAPH_VERSION: GRAPH_VERSION, SITE_URL } = require('../../configs/constants');
const META_APP_SECRET = process.env.FB_APP_SECRET || '';
const REDIRECT_URI = process.env.FB_OAUTH_REDIRECT_URI || SITE_URL + '/';
const PAGE_SCOPES = [
    'public_profile',
    'pages_show_list',
    'pages_messaging',
    'pages_read_engagement',
    'pages_read_user_content',
    'pages_manage_metadata',
    'pages_manage_engagement',
    'business_management'
];
function appsecretProof(token) {
    return crypto.createHmac('sha256', META_APP_SECRET).update(token).digest('hex');
}
async function graphJson(url) {
    const response = await fetch(url);
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.error)
        throw new Error(body.error?.message || 'Meta Graph API trả HTTP ' + response.status);
    return body;
}
async function exchangeForLongLivedUserToken(shortToken) {
    const url = new URL('https://graph.facebook.com/' + GRAPH_VERSION + '/oauth/access_token');
    url.search = new URLSearchParams({
        grant_type: 'fb_exchange_token',
        client_id: META_APP_ID,
        client_secret: META_APP_SECRET,
        fb_exchange_token: shortToken
    }).toString();
    const body = await graphJson(url);
    if (!body.access_token) throw new Error('Facebook không trả về long-lived User Token.');
    return body.access_token;
}
async function fetchAllPages(userToken) {
    const pages = [];
    let next = new URL('https://graph.facebook.com/' + GRAPH_VERSION + '/me/accounts');
    next.search = new URLSearchParams({
        fields: 'id,name,access_token',
        limit: '100',
        access_token: userToken,
        appsecret_proof: appsecretProof(userToken)
    }).toString();
    for (let page = 0; next && page < 100; page += 1) {
        const body = await graphJson(next);
        if (Array.isArray(body.data)) pages.push(...body.data);
        next = body.paging?.next ? new URL(body.paging.next) : null;
    }
    return pages;
}
let pageTokenSchemaReady = null;
async function ensurePageTokenExpiryColumns() {
    if (!pageTokenSchemaReady) {
        pageTokenSchemaReady = (async () => {
            const db = DBConnection.promise();
            const [columns] = await db.query('SHOW COLUMNS FROM pageinfo');
            const names = new Set(columns.map(column => column.Field));
            if (!names.has('token_expires_at'))
                await db.query('ALTER TABLE pageinfo ADD COLUMN token_expires_at BIGINT NULL');
            if (!names.has('data_access_expires_at'))
                await db.query('ALTER TABLE pageinfo ADD COLUMN data_access_expires_at BIGINT NULL');
        })().catch(error => {
            pageTokenSchemaReady = null;
            throw error;
        });
    }
    return pageTokenSchemaReady;
}

let appIdColumnReady = null;
async function ensurePageInfoAppIdColumn() {
    if (!appIdColumnReady) {
        appIdColumnReady = (async () => {
            const db = DBConnection.promise();
            const [columns] = await db.query('SHOW COLUMNS FROM pageinfo');
            if (!columns.some(column => column.Field === 'app_id'))
                await db.query('ALTER TABLE pageinfo ADD COLUMN app_id VARCHAR(32) NULL');
        })().catch(error => {
            appIdColumnReady = null;
            throw error;
        });
    }
    return appIdColumnReady;
}

async function debugPageToken(token) {
    const url = new URL('https://graph.facebook.com/' + GRAPH_VERSION + '/debug_token');
    url.search = new URLSearchParams({
        input_token: token,
        access_token: META_APP_ID + '|' + META_APP_SECRET
    }).toString();
    const body = await graphJson(url);
    if (!body.data || String(body.data.app_id) !== String(META_APP_ID)) {
        throw new Error('Page token không thuộc app Áo Dài Gia Bảo.');
    }
    return {
        tokenExpiresAt: Number(body.data.expires_at) || 0,
        dataAccessExpiresAt: Number(body.data.data_access_expires_at) || 0
    };
}

async function getLongLivedPageTokens(shortLivedUserToken) {
    if (!META_APP_SECRET) throw new Error('Thiếu FB_APP_SECRET cho app Áo Dài Gia Bảo.');
    if (
        typeof shortLivedUserToken !== 'string' ||
        shortLivedUserToken.length < 40 ||
        shortLivedUserToken.length > 4096
    ) {
        throw new Error('User Token nhận từ Facebook không hợp lệ.');
    }
    await ensurePageTokenExpiryColumns();
    const longLivedUserToken = await exchangeForLongLivedUserToken(shortLivedUserToken);
    const pages = await fetchAllPages(longLivedUserToken);
    if (!pages.length)
        throw new Error('App không nhận được Page nào. Kiểm tra pages_show_list và quyền tài khoản trên Page.');
    await ensurePageInfoAppIdColumn();
    const sql =
        'INSERT INTO pageinfo (pageid, accesstoken, name, app_id, token_expires_at, data_access_expires_at) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE accesstoken = VALUES(accesstoken), name = VALUES(name), app_id = VALUES(app_id), token_expires_at = VALUES(token_expires_at), data_access_expires_at = VALUES(data_access_expires_at)';
    for (const item of pages) {
        if (!item.id || !item.access_token) continue;
        let expiry = { tokenExpiresAt: null, dataAccessExpiresAt: null };
        try {
            expiry = await debugPageToken(item.access_token);
        } catch (error) {
            console.error('[PageToken] Không đọc được hạn cho Page ' + item.id + ': ' + error.message);
        }
        await DBConnection.query(sql, [
            item.id,
            item.access_token,
            item.name || '',
            META_APP_ID,
            expiry.tokenExpiresAt,
            expiry.dataAccessExpiresAt
        ]);
    }
    return pages.filter(item => item.id && item.access_token).map(({ id, name }) => ({ id, name: name || '' }));
}

async function waitForFacebookOAuthResult(page, timeoutMs = 120000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const state = await page.evaluate(() => {
            const url = new URL(location.href);
            const fragment = new URLSearchParams(url.hash.replace(/^#/, ''));
            if (
                fragment.has('access_token') ||
                url.searchParams.has('access_token') ||
                fragment.has('error') ||
                url.searchParams.has('error')
            )
                return 'callback';

            const candidates = Array.from(document.querySelectorAll('button, [role="button"], input[type="submit"]'));
            const accepted =
                /^(continue as\b|continue\b|allow\b|authorize\b|next\b|done\b|tiếp tục\b|cho phép\b|đồng ý\b|xong\b)/i;
            const denied = /^(cancel\b|not now\b|decline\b|hủy\b|không phải bây giờ\b|từ chối\b)/i;
            const visible = candidates.filter(el => {
                const rect = el.getBoundingClientRect();
                return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden';
            });
            const target = visible.find(el => {
                const label = [
                    el.innerText,
                    el.getAttribute('aria-label'),
                    el.getAttribute('value'),
                    el.getAttribute('title')
                ]
                    .filter(Boolean)
                    .join(' ')
                    .replace(/\s+/g, ' ')
                    .trim();
                return accepted.test(label) && !denied.test(label);
            });
            if (target) {
                target.click();
                return 'clicked';
            }
            if (document.querySelector('input[name="email"], input[name="pass"]')) return 'login-required';
            return 'waiting';
        });

        if (state === 'callback') return;
        if (state === 'login-required')
            throw new Error(
                'Chromium chưa đăng nhập Facebook. Đăng nhập tài khoản Page trong Chromium rồi bấm lấy token lại.'
            );
        await new Promise(resolve => setTimeout(resolve, state === 'clicked' ? 900 : 400));
    }
    throw new Error(
        'Facebook không hoàn tất màn hình cấp quyền trong 2 phút. Kiểm tra popup/đăng nhập và Valid OAuth Redirect URIs.'
    );
}

async function _refreshPageTokensViaChrome() {
    if (!META_APP_SECRET)
        return {
            ok: false,
            error: 'Thiếu FB_APP_SECRET trong /home/ubuntu/GB/.env. Cần App Secret của app Áo Dài Gia Bảo (ID 1243895029872166); không dùng secret của Pancake.'
        };
    const browser = await getBrowser();
    const page = await browser.newPage();
    try {
        const oauthUrl = new URL('https://www.facebook.com/dialog/oauth');
        oauthUrl.search = new URLSearchParams({
            response_type: 'token',
            client_id: META_APP_ID,
            redirect_uri: REDIRECT_URI,
            state: 'gb-page-token-' + Date.now(),
            config_id: FB_LOGIN_CONFIG_ID
        }).toString();
        await page.goto(oauthUrl.toString(), { waitUntil: 'domcontentloaded' });
        await waitForFacebookOAuthResult(page);
        const callback = new URL(page.url());
        const hash = new URLSearchParams(callback.hash.replace(/^#/, ''));
        const shortToken = hash.get('access_token') || callback.searchParams.get('access_token');
        const oauthError =
            hash.get('error_description') ||
            callback.searchParams.get('error_description') ||
            hash.get('error') ||
            callback.searchParams.get('error');
        if (!shortToken)
            return {
                ok: false,
                error: oauthError
                    ? 'Facebook từ chối cấp quyền: ' + oauthError
                    : 'Không nhận được User Token. Kiểm tra app domain và Valid OAuth Redirect URI.'
            };
        const saved = await getLongLivedPageTokens(shortToken);
        return { ok: true, pages: saved, data: { data: saved } };
    } catch (error) {
        console.error('[PageToken] Không lấy được token dài hạn:', error.message);
        return { ok: false, error: error.message || 'Không lấy được Page Token.' };
    } finally {
        await page.close().catch(() => {});
    }
}

async function getPageTokenExpiryStatus() {
    await ensurePageTokenExpiryColumns();
    const db = DBConnection.promise();
    const [rows] = await db.query(
        "SELECT pageid, name, accesstoken, token_expires_at, data_access_expires_at FROM pageinfo WHERE accesstoken IS NOT NULL AND accesstoken <> '' ORDER BY pageid"
    );
    const pages = [];
    for (const row of rows) {
        let tokenExpiresAt = Number(row.token_expires_at) || 0;
        let dataAccessExpiresAt = Number(row.data_access_expires_at) || 0;
        if (row.token_expires_at == null || row.data_access_expires_at == null) {
            try {
                const fresh = await debugPageToken(row.accesstoken);
                tokenExpiresAt = fresh.tokenExpiresAt;
                dataAccessExpiresAt = fresh.dataAccessExpiresAt;
                await db.query(
                    'UPDATE pageinfo SET token_expires_at = ?, data_access_expires_at = ? WHERE pageid = ?',
                    [tokenExpiresAt, dataAccessExpiresAt, row.pageid]
                );
            } catch (error) {
                pages.push({ pageId: String(row.pageid), name: row.name || '', unknown: true });
                continue;
            }
        }
        const deadlines = [
            tokenExpiresAt > 0 ? { at: tokenExpiresAt, kind: 'token' } : null,
            dataAccessExpiresAt > 0 ? { at: dataAccessExpiresAt, kind: 'data' } : null
        ]
            .filter(Boolean)
            .sort((a, b) => a.at - b.at);
        pages.push({
            pageId: String(row.pageid),
            name: row.name || '',
            expiresAt: deadlines[0]?.at || null,
            expiresKind: deadlines[0]?.kind || null
        });
    }
    const known = pages.filter(page => Number(page.expiresAt) > 0).sort((a, b) => a.expiresAt - b.expiresAt);
    return {
        pages: pages.map(({ pageId, name, expiresAt, expiresKind, unknown }) => ({
            pageId,
            name,
            expiresAt,
            expiresKind,
            unknown: !!unknown
        })),
        nearest: known[0] || null
    };
}

let pageTokenInflight = null;
const pageTokenState = { lastAt: 0, lastOk: false };
const PAGE_TOKEN_REFRESH_COOLDOWN_MS = 5 * 60 * 1000;
const PAGE_TOKEN_FAIL_COOLDOWN_MS = 60 * 60 * 1000;
function refreshPageTokensViaChrome() {
    if (pageTokenInflight) return pageTokenInflight;
    pageTokenInflight = _refreshPageTokensViaChrome()
        .catch(e => ({ ok: false, error: e.message }))
        .then(r => {
            pageTokenState.lastAt = Date.now();
            pageTokenState.lastOk = !!r.ok;
            return r;
        })
        .finally(() => {
            pageTokenInflight = null;
        });
    return pageTokenInflight;
}
function isTokenError(error) {
    return !!error && [102, 190, 463, 467].includes(Number(error.code));
}
async function refreshPageTokensOnce() {
    if (process.env.PAGE_TOKEN_AUTO_REFRESH === '0') return false;
    if (pageTokenInflight) return (await pageTokenInflight).ok;
    const wait = pageTokenState.lastOk ? PAGE_TOKEN_REFRESH_COOLDOWN_MS : PAGE_TOKEN_FAIL_COOLDOWN_MS;
    if (Date.now() - pageTokenState.lastAt < wait) return pageTokenState.lastOk;
    console.log('[PageToken] Token lỗi, đang lấy lại bằng app Áo Dài Gia Bảo...');
    const r = await refreshPageTokensViaChrome();
    console.log(
        r.ok
            ? '[PageToken] Đã lấy lại token cho ' + r.pages.length + ' Page.'
            : '[PageToken] Không lấy lại được: ' + r.error
    );
    return r.ok;
}
async function getPageTokenRow(pageid) {
    try {
        const [rows] = await DBConnection.promise().query(
            'SELECT accesstoken, app_id FROM pageinfo WHERE pageid = ? LIMIT 1',
            [pageid]
        );
        if (!rows.length) return null;
        noteTokenApp(rows[0].accesstoken, rows[0].app_id || null);
        return { token: rows[0].accesstoken, appId: rows[0].app_id || null };
    } catch (error) {
        console.error('Lỗi lấy accesstoken/app_id từ pageinfo:', error.message);
        return null;
    }
}
async function getPageToken(pageid) {
    try {
        const [rows] = await DBConnection.promise().query(
            'SELECT accesstoken, app_id FROM pageinfo WHERE pageid = ? LIMIT 1',
            [pageid]
        );
        if (!rows.length) return null;
        noteTokenApp(rows[0].accesstoken, rows[0].app_id || null);
        return rows[0].accesstoken;
    } catch (error) {
        console.error('Lỗi lấy accesstoken từ pageinfo:', error.message);
        return null;
    }
}
async function getStreamlabsTokenRow(pageid) {
    try {
        const [rows] = await DBConnection.promise().query(
            'SELECT accesstoken, app_id, token_expires_at FROM gb_streamlabs_page_token WHERE pageid = ? LIMIT 1',
            [pageid]
        );
        if (!rows.length || !rows[0].accesstoken) return null;
        const exp = Number(rows[0].token_expires_at) || 0;
        if (exp && exp * 1000 <= Date.now()) return null;
        noteTokenApp(rows[0].accesstoken, rows[0].app_id || 'streamlabs');
        return { token: rows[0].accesstoken, appId: rows[0].app_id || 'streamlabs', streamlabs: true };
    } catch (error) {
        if (error.code !== 'ER_NO_SUCH_TABLE') console.error('Lỗi lấy token Streamlabs:', error.message);
        return null;
    }
}
async function getProfileTokenRow(pageid) {
    return (await getStreamlabsTokenRow(pageid)) || (await getPageTokenRow(pageid));
}
async function getProfileToken(pageid) {
    const row = await getProfileTokenRow(pageid);
    return row ? row.token : null;
}
module.exports = {
    getStreamlabsTokenRow,
    getProfileTokenRow,
    getProfileToken,
    refreshPageTokensViaChrome,
    isTokenError,
    refreshPageTokensOnce,
    getPageToken,
    getPageTokenRow,
    getLongLivedPageTokens,
    getPageTokenExpiryStatus
};
