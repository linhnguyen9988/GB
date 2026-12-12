'use strict';
const { createHmac } = require('node:crypto');

function withFacebookAppSecretProof(accessToken, params = {}) {
    const result = { ...params };
    const secret = process.env.FB_APP_SECRET || '';
    if (secret && typeof accessToken === 'string' && accessToken) {
        result.appsecret_proof = createHmac('sha256', secret).update(accessToken).digest('hex');
    }
    return result;
}

module.exports = { withFacebookAppSecretProof };
