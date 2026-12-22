'use strict';
const { createHmac } = require('node:crypto');

const OWN_FB_APP_ID = process.env.FB_APP_ID || '1243895029872166';
const foreignTokens = new Set();

function noteTokenApp(accessToken, appId) {
    if (typeof accessToken !== 'string' || !accessToken) return;
    if (foreignTokens.size > 2000) foreignTokens.clear();
    if (appId && String(appId) !== String(OWN_FB_APP_ID)) foreignTokens.add(accessToken);
    else foreignTokens.delete(accessToken);
}

function withFacebookAppSecretProof(accessToken, params = {}) {
    const result = { ...params };
    const secret = process.env.FB_APP_SECRET || '';
    if (secret && typeof accessToken === 'string' && accessToken && !foreignTokens.has(accessToken)) {
        result.appsecret_proof = createHmac('sha256', secret).update(accessToken).digest('hex');
    }
    return result;
}

module.exports = { withFacebookAppSecretProof, noteTokenApp };
