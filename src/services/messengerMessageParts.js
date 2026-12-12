'use strict';

function buildParts(attachmentId, attachmentType, text) {
    return {
        image: attachmentId ? { attachment: { type: attachmentType || 'image', payload: { attachment_id: attachmentId } } } : null,
        text: text ? { text } : null
    };
}

async function postPart(send, payload, part, uncertain) {
    try {
        return await send(payload, part);
    } catch (error) {
        uncertain[part] = true;
        console.error('[Messenger] Lỗi xử lý phần tin:', part, error.message);
        return { success: false };
    }
}

async function sendDirectParts({ recipient, parts, uncertain, send }) {
    async function post(part) {
        const message = parts[part];
        if (!message) return false;
        const payload = { recipient: { id: recipient }, messaging_type: 'UPDATE', message };
        const result = await postPart(send, payload, part, uncertain);
        if (result.success) return true;
        const response = result.error?.response;
        const graphMessage = response?.data?.error?.message || '';
        // Missing appsecret_proof is an app-wide request configuration error;
        // retrying with another tag cannot fix it.
        if (/appsecret_proof/i.test(graphMessage)) return false;
        // An explicit Graph rejection is safe to retry with the Human Agent tag.
        // Transport/server timeouts remain uncertain and must not be duplicated.
        if (uncertain[part] || !response || response.status >= 500 || response.status === 408) return false;
        const retry = await postPart(send, { ...payload, messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' }, part, uncertain);
        return retry.success;
    }

    const [imageSent, textSent] = await Promise.all([post('image'), post('text')]);
    return { imageSent, textSent, success: (!parts.image || imageSent) && (!parts.text || textSent) };
}

async function sendPrivateParts({ commentIds, parts, uncertain, send }) {
    const available = [...new Set(commentIds)];
    const sent = { image: false, text: false };
    const requested = ['image', 'text'].filter(part => parts[part]);

    for (const commentId of available) {
        const missing = requested.filter(part => !sent[part]);
        if (!missing.length) break;
        let proofRequired = false;
        await Promise.all(missing.map(async part => {
            const result = await postPart(send, {
                messaging_type: 'RESPONSE',
                recipient: { comment_id: commentId },
                message: parts[part]
            }, part, uncertain);
            sent[part] = result.success;
            if (/appsecret_proof/i.test(result.error?.response?.data?.error?.message || '')) proofRequired = true;
        }));
        if (proofRequired) break;
    }
    return { imageSent: sent.image, textSent: sent.text };
}

module.exports = { buildParts, sendDirectParts, sendPrivateParts };
