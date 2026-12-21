'use strict';

const mediaTypes = {
    'chat.photo': 'image', 'share.photo': 'image', 'chat.gif': 'image',
    'chat.sticker': 'image', 'chat.doodle': 'image',
    'chat.video.msg': 'video', 'share.video': 'video',
    'chat.voice': 'audio', 'share.file': 'file'
};

function asObject(value) {
    if (typeof value === 'string') {
        try { value = JSON.parse(value); } catch (_) { return null; }
    }
    return value && typeof value === 'object' ? value : null;
}

function mediaUrl(value) {
    if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return null;
    try {
        const url = new URL(value);
        if (url.username || url.password) return null;
        return url.href.replace(/;/g, '%3B');
    } catch (_) { return null; }
}

function readSystemNotice(msgType, content, eventData = null, peerName = '') {
  const object = asObject(content);
  const params = asObject(object?.params);
  const event = asObject(eventData) || {};
  const eventParams = asObject(event?.params);
  const parts = [
    typeof content === 'string' ? content : '',
    object?.title, object?.description, object?.desc, object?.text, object?.message,
    params?.title, params?.description, params?.text,
    event?.title, event?.description, event?.desc, event?.text, event?.message,
    eventParams?.title, eventParams?.description, eventParams?.text
  ].filter(value => typeof value === 'string');
  const raw = parts.join(' ').normalize('NFC').replace(/\s+/gu, ' ').trim();
  const normalized = raw.toLocaleLowerCase('vi-VN');
  const isCall = normalized.includes('cuộc gọi') || normalized.includes('cuoc goi');
  const isBubbleHandler = normalized.includes('sendbubblemessage') || String(msgType || '').toLowerCase().includes('sendbubblemessage');
  if (!isCall && !isBubbleHandler) return null;

  const sources = [object, params, asObject(object?.call), event, eventParams,
    asObject(event?.call), asObject(event?.callInfo)].filter(Boolean);
  const pick = keys => {
    for (const source of sources) for (const key of keys) {
      const value = source[key];
      if (value !== undefined && value !== null && value !== '') return value;
    }
    return null;
  };
  const durationMsRaw = pick(['callDurationMs', 'durationMs', 'talkTimeMs']);
  const secondsRaw = pick(['durationSeconds', 'callDurationSeconds', 'talkTimeSeconds']);
  const durationRawValue = pick(['callDuration', 'duration', 'talkTime', 'call_time']);
  const durationMs = durationMsRaw == null ? NaN : Number(durationMsRaw);
  const durationText = typeof durationRawValue === 'string' ? durationRawValue.trim() : '';
  const durationParts = durationText.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
  const secondsValue = secondsRaw == null ? NaN : Number(secondsRaw);
  const durationRaw = durationRawValue == null ? NaN : Number(durationRawValue);
  const durationSeconds = Number.isFinite(durationMs) && durationMs >= 0
    ? Math.round(durationMs / 1000)
    : Number.isFinite(secondsValue) && secondsValue >= 0
      ? Math.round(secondsValue)
      : durationParts
        ? Number(durationParts[1] || 0) * 3600 + Number(durationParts[2]) * 60 + Number(durationParts[3])
        : Number.isFinite(durationRaw) && durationRaw >= 0 ? Math.round(durationRaw) : null;

  const statusRaw = String(pick(['callStatus', 'status', 'result', 'state', 'eventName']) || '').toLowerCase();
  const missedFlag = pick(['isMissed', 'missed', 'noAnswer']);
  const answeredFlag = pick(['isAnswered', 'answered', 'connected']);
  const isMissed = missedFlag === true || missedFlag === 1 || missedFlag === 'true'
    || /miss|no.?answer|timeout|declin|reject|nhỡ|không nghe/i.test(statusRaw);
  const isAnswered = !isMissed && (answeredFlag === true || answeredFlag === 1 || answeredFlag === 'true'
    || /answer|connect|complete|endcall|success|đã nghe/i.test(statusRaw));
  const typeRaw = String(pick(['callType', 'mediaType', 'mode']) || '').toLowerCase();
  const callType = /video|hình|[23]/.test(typeRaw) ? 'video' : /voice|audio|thoại|1/.test(typeRaw) ? 'voice' : null;

  return { text: 'Cuộc gọi', image: null, template: {
    template_type: 'zalo_system', kind: 'call', call: {
      peerName: typeof peerName === 'string' ? peerName.slice(0, 120) : '',
      direction: event?.isSelf ? 'outgoing' : 'incoming',
      status: isMissed ? 'missed' : isAnswered ? 'answered' : 'unknown',
      durationSeconds, callType
    }
  } };
}

function contactCard(data) {
    const info = asObject(data?.description) || asObject(data?.params);
    const qr = mediaUrl(info?.qrCodeUrl);
    if (!qr) return null;
    const name = typeof data?.title === 'string' ? data.title.trim().slice(0, 200) : '';
    return {
        text: name ? `[Danh thiếp] ${name}` : '[Danh thiếp Zalo]',
        image: qr,
        template: { template_type: 'zalo_media', contact: true, attachments: [{ url: qr, kind: 'image', name: name ? `QR ${name}` : 'QR danh thiếp' }] }
    };
}

function readZaloContent(msgType, content, eventData = null, peerName = '') {
  const systemNotice = readSystemNotice(msgType, content, eventData, peerName);
  if (systemNotice) return systemNotice;
  const kind = mediaTypes[msgType];
    const data = asObject(content);
    if (!kind) {
        const card = contactCard(data);
        if (card) return card;
        if (typeof content === 'string') return { text: content.slice(0, 8000), image: null, template: null };
        const url = mediaUrl(data?.href || data?.url);
        const title = typeof data?.title === 'string' ? data.title : '';
        const description = typeof data?.description === 'string' ? data.description : '';
        return { text: [title, description, url].filter(Boolean).join('\n').slice(0, 8000) || '[Nội dung Zalo chưa hỗ trợ]', image: null, template: null };
    }

    const params = asObject(data?.params);
    const list = Array.isArray(data) ? data : (Array.isArray(data?.attachments) ? data.attachments
        : Array.isArray(data?.photos) ? data.photos : [data || content]);
    const attachments = [];
    for (const item of list.slice(0, 50)) {
        const object = asObject(item);
        const details = asObject(object?.params);
        const sources = [object, details];
        const fields = kind === 'image'
            ? ['hdUrl', 'normalUrl', 'rawUrl', 'oriUrl', 'stickerUrl', 'href', 'url', 'thumb', 'thumbUrl']
            : ['fileUrl', 'videoUrl', 'href', 'url'];
        // Prefer a full image over a thumbnail, including URLs nested in params.
        const url = fields.flatMap(field => sources.map(source => mediaUrl(source?.[field]))).find(Boolean)
            || mediaUrl(item);
        if (!url || attachments.some(attachment => attachment.url === url)) continue;
        const name = object?.fileName || object?.filename || details?.fileName || object?.title;
        attachments.push({ url, kind, name: typeof name === 'string' ? name.slice(0, 255) : '',
            ...(msgType === 'chat.sticker' ? { sticker: object?.sticker || { label: 'Sticker', sprite: false } } : {}) });
    }

    const caption = data?.description || data?.desc || params?.desc || params?.description;
    const text = typeof caption === 'string' ? caption.slice(0, 8000) : null;
    if (!attachments.length) {
        const labels = { image: 'Ảnh', video: 'Video', audio: 'Tin thoại', file: 'Tệp' };
        return { text: text || (msgType === 'chat.sticker' ? '[Sticker Zalo chưa lấy được dữ liệu]' : `[${labels[kind]} Zalo chưa có đường dẫn]`), image: null,
            template: msgType === 'chat.sticker' ? { template_type: 'zalo_sticker_pending', stickerId: data?.stickerId || data?.id || params?.id || null } : null };
    }
    return {
        text,
        image: attachments.map(attachment => attachment.url).join(';'),
        template: { template_type: 'zalo_media', attachments }
    };
}

module.exports = { readZaloContent, readSystemNotice };
