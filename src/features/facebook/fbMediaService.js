'use strict';
const { FB_GRAPH_URL } = require('../../configs/constants');
const axios = require('axios');
const { getPageToken } = require('./pageTokenService');
const { withFacebookAppSecretProof } = require('./facebookAppSecretProof');

const cache = new Map();
const LIKE_IDS = ['39178562_1505197616293642', '851587_369239346556147', '851582_369239386556143'];

function fileName(url) {
    try { return new URL(url).pathname.split('/').pop(); } catch (_) { return ''; }
}

function mediaPath(pageid, messid, index, ext, url) {
    return '/api/messages/fb-media/' + pageid + '/' + encodeURIComponent(messid) + '/' + index + '.' + ext + (url ? '?f=' + encodeURIComponent(fileName(url)) : '');
}

async function fetchMediaUrls(pageid, messid, { useCache = true } = {}) {
    const hit = useCache && cache.get(messid);
    if (hit && hit.exp > Date.now()) return hit.items;
    const token = await getPageToken(pageid);
    if (!token) return null;
    const { data } = await axios.get(FB_GRAPH_URL + '/' + encodeURIComponent(messid), {
        params: withFacebookAppSecretProof(token, { fields: 'attachments{mime_type,image_data,video_data,file_url}', access_token: token }),
        timeout: 15000
    });
    const items = (data?.attachments?.data || []).map(a => ({
        url: a.image_data?.url || a.video_data?.url || a.file_url || '',
        mime: String(a.mime_type || (a.image_data ? 'image/jpeg' : a.video_data ? 'video/mp4' : ''))
    })).filter(a => a.url);
    if (useCache) {
        if (cache.size > 5000) cache.clear();
        cache.set(messid, { items, exp: Date.now() + 45 * 60 * 1000 });
    }
    return items;
}

module.exports = { LIKE_IDS, fileName, mediaPath, fetchMediaUrls };
