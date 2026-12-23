'use strict';
const DBConnection = require("../../configs/DBConnection");
const SqlString = require('sqlstring');
const StringBuilder = require('node-stringbuilder');
const axios = require('axios');
const fbToken = require('./fb-token');
const request = require('request');
const { AVA_DIR, GlobalPageID2, FB_APP_ID } = require('../../configs/constants');
const { LocDau } = require('../../utils/text');
const { downloadAvatar } = require('../../utils/download');
const { getBrowser } = require('./browserService');
const { getPageToken, getProfileTokenRow, isTokenError, refreshPageTokensOnce } = require('./pageTokenService');
const OWN_FB_APP_ID = FB_APP_ID;
const { withFacebookAppSecretProof } = require('./facebookAppSecretProof');

async function ShareToPage2(message, videoid) {
    console.log('Sharing...');
    await new Promise(resolve => setTimeout(resolve, 15000));

    const url = 'https://graph.facebook.com/v20.0/' + GlobalPageID2 + '/feed';

    const token = await getPageToken(GlobalPageID2);

    const params = new URLSearchParams();
    params.append('message', message);
    params.append('link', `https://www.facebook.com/100040645522129/videos/${videoid}`);
    params.append('access_token', token);

    try {
        const response = await axios.post(url, params);
        console.log(response.data);
    } catch (error) {
        if (error.response) {
            console.error('API Error:', error.response.data);
        } else {
            console.error('Error:', error.message);
        }
    }
}

let tokenRefreshing = false;
async function GetUserToken() {
    if (tokenRefreshing) return { ok: false, busy: true, message: 'GB đang lấy User Token. Vui lòng đợi.' };
    tokenRefreshing = true;
    let page2;
    let failureMessage = 'Không mở được Chromium để lấy User Token.';
    try {
        const browser = await getBrowser();
        page2 = await browser.newPage();
        failureMessage = 'Không lấy được User Token từ phiên Facebook.';
        const r = await fbToken.refreshUserToken(
            page2,
            (token) => {
                failureMessage = 'Đã lấy được User Token nhưng lưu vào cơ sở dữ liệu thất bại.';
                return UpdateUToken(1, token);
            }
        );
        if (r.ok) {
            const name = r.info?.name || '';
            console.log('[GetUserToken] Đã cập nhật token mới.');
            return { ok: true, name };
        }
        if (r.reason?.startsWith('Phiên Facebook đã mất hoặc bị checkpoint')) {
            failureMessage = 'Phiên Facebook trong Chromium đã mất hoặc cần xác minh.';
        }
        console.warn('[GetUserToken]', failureMessage);
        return { ok: false, message: failureMessage };
    } catch (e) {
        console.error('[GetUserToken]', failureMessage, e.code || e.name);
        return { ok: false, message: failureMessage };
    } finally {
        tokenRefreshing = false;
        if (page2) setTimeout(() => page2.close().catch(() => { }), 500);
    }
}

async function UpdateUToken(id, token) {
    await DBConnection.query(
        'INSERT INTO usertoken (id, token) VALUES (?, ?) ON DUPLICATE KEY UPDATE token = ?',
        [id, token, token]
    );
}

async function fetchFbProfile(fbuserid, pageid, { saveAvatar = true } = {}) {
    for (let attempt = 0; attempt < 2; attempt++) {
        const tokenRow = await getProfileTokenRow(pageid);
        const token = tokenRow && tokenRow.token;
        if (!token) {
            console.error('[fetchFbProfile] ' + fbuserid + ': thiếu page token (page ' + pageid + ' chưa có trong bảng pageinfo?)');
            return null;
        }
        const foreignApp = Boolean(tokenRow.appId && String(tokenRow.appId) !== String(OWN_FB_APP_ID));
        const signParams = (params) => foreignApp ? { ...params } : withFacebookAppSecretProof(token, params);

        let res = null;
        let data = null;
        let requestError = null;
        try {
            const profileParams = new URLSearchParams(signParams({
                fields: 'picture{url,is_silhouette},name', access_token: token
            }));
            res = await fetch('https://graph.facebook.com/' + encodeURIComponent(fbuserid) + '/?' + profileParams, {
                signal: AbortSignal.timeout(10000)
            });
            data = await res.json().catch(() => null);
        } catch (error) {
            requestError = error;
            console.error('[fetchFbProfile] ' + fbuserid + ': profile request failed:', error.message);
        }

        const profileOk = Boolean(res && res.ok && data && !data.error);
        const graphError = (data && data.error) || {};
        if (attempt === 0 && !tokenRow.streamlabs && isTokenError(graphError) && await refreshPageTokensOnce()) continue;

        let name = profileOk ? (data.name || '') : '';
        let pic = profileOk && data.picture?.data?.url ? data.picture.data.url : '';

        // Messenger profile fields may be unavailable while the Page conversation still exposes the participant name.
        if (!name) {
            let conversationError = null;
            for (const delayMs of [0, 500]) {
                if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs));
                try {
                    const conversationParams = new URLSearchParams(signParams({
                        user_id: String(fbuserid),
                        fields: 'id,participants,updated_time',
                        limit: '10',
                        access_token: token
                    }));
                    const conversationResponse = await fetch(
                        'https://graph.facebook.com/' + encodeURIComponent(pageid) + '/conversations?' + conversationParams,
                        { signal: AbortSignal.timeout(10000) }
                    );
                    const conversationData = await conversationResponse.json().catch(() => null);
                    if (!conversationResponse.ok || conversationData?.error) {
                        conversationError = conversationData?.error || { message: 'HTTP ' + conversationResponse.status };
                        continue;
                    }
                    const participant = (conversationData?.data || [])
                        .flatMap(conversation => conversation.participants?.data || [])
                        .find(item => String(item.id) === String(fbuserid) && item.name);
                    if (participant) {
                        name = participant.name;
                        break;
                    }
                } catch (error) {
                    conversationError = error;
                }
            }
            if (!name && conversationError) {
                console.error('[fetchFbProfile] ' + fbuserid + ': conversation name fallback failed:',
                    conversationError.response?.data?.error || conversationError.message || conversationError);
            }
        }

        if (!pic) {
            try {
                const pictureParams = new URLSearchParams(signParams({
                    redirect: 'false', type: 'large', access_token: token
                }));
                const pictureResponse = await fetch(
                    'https://graph.facebook.com/' + encodeURIComponent(fbuserid) + '/picture?' + pictureParams,
                    { signal: AbortSignal.timeout(10000) }
                );
                const pictureData = await pictureResponse.json().catch(() => null);
                if (pictureResponse.ok && typeof pictureData?.data?.url === 'string') {
                    pic = pictureData.data.url;
                }
            } catch (error) {
                console.error('[fetchFbProfile] ' + fbuserid + ': không đọc được /picture:', error.code || error.name);
            }
        }

        if (pic && saveAvatar) downloadAvatar(pic, fbuserid, AVA_DIR).catch(() => { });
        if (name || pic) return { id: data?.id || fbuserid, name, pic };

        console.error('[fetchFbProfile] ' + fbuserid + ': HTTP ' + (res?.status || 'network error') +
            ' | ' + (graphError.message || requestError?.message || 'không lấy được profile, conversation name hoặc picture') +
            (graphError.code ? ' | code=' + graphError.code : '') +
            (graphError.error_subcode ? ' | subcode=' + graphError.error_subcode : ''));
        return null;
    }
    return null;
}

function runGetConversations() {
    DBConnection.query(" SELECT pageid,accesstoken from pageinfo",
        function (error, data) {
            if (error) {
                console.error('Lỗi getconversations:', error);
                return;
            }
            for (var i = 0; i < data.length; i++) {
                const sb = new StringBuilder();
                let token = data[i].accesstoken;
                let pageid = data[i].pageid;
                (async () => {
                    var query = `https://graph.facebook.com/${pageid}/conversations?fields=id,senders,updated_time&limit=499&access_token=${token}`;
                    request({
                        url: encodeURI(query),
                        method: 'GET',
                        headers: {
                            'Content-Type': 'application/json'
                        }
                    }, function (error, response, bodyx) {
                        if (error) {
                            console.log(error);
                            return;
                        }
                        try {
                            var body = JSON.parse(bodyx.replaceAll(" ", "").replaceAll(/\n/g, " "));
                            for (var j = 0; j < body.data.length; j++) {
                                var threadid = body.data[j].id;
                                var psid = body.data[j].senders.data[0].id;
                                var fbname = body.data[j].senders.data[0].name;
                                var sql = SqlString.format('INSERT IGNORE INTO khachhang (threadid,userid,fbname,phone,diachi,avalink,uname,gender,label,pageid,fbnamex,note) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE threadid=?;',
                                    [threadid, psid, fbname, '', '', '', '', '', '', pageid, LocDau(fbname), '', threadid]);
                                sb.appendLine().append(sql);
                            }
                            DBConnection.query(sb.toString());
                            //console.log('Done getconversations: ' + pageid);
                        } catch (e) {
                            console.log('Lỗi parse conversations (getconversations):', e);
                        }
                    });
                })();
            }
        });
}

module.exports = { ShareToPage2, GetUserToken, UpdateUToken, fetchFbProfile, runGetConversations };
