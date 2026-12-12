'use strict';

const GBChatZaloView = (() => {
  function createSticker(url, sticker) {
    if (!sticker.sprite || Number(sticker.frames) <= 1) {
      const image = document.createElement('img');
      image.src = url;
      image.alt = sticker.label || 'Sticker Zalo';
      image.className = 'message-image zalo-sticker';
      return image;
    }
    const canvas = document.createElement('canvas');
    canvas.className = 'zalo-sticker';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', sticker.label || 'Sticker Zalo động');
    const sheet = new Image();
    const preview = new Image();
    preview.src = GBChatMessageView.safeUrl(sticker.previewUrl);
    sheet.onload = () => {
      const frames = Math.max(1, Math.min(1000, Number(sticker.frames) || 1));
      let columns = 1;
      let rows = frames;
      if (preview.naturalWidth && preview.naturalHeight &&
          sheet.naturalWidth % preview.naturalWidth === 0 && sheet.naturalHeight % preview.naturalHeight === 0) {
        columns = sheet.naturalWidth / preview.naturalWidth;
        rows = sheet.naturalHeight / preview.naturalHeight;
      } else {
        let best = Infinity;
        for (let count = 1; count <= frames; count++) {
          const heightCount = Math.ceil(frames / count);
          const distortion = Math.abs(Math.log((sheet.naturalWidth / count) / (sheet.naturalHeight / heightCount)));
          const score = distortion + (count * heightCount - frames) / frames;
          if (score < best) { best = score; columns = count; rows = heightCount; }
        }
      }
      const width = sheet.naturalWidth / columns;
      const height = sheet.naturalHeight / rows;
      canvas.width = Math.round(width);
      canvas.height = Math.round(height);
      const totalFrames = Math.min(frames, columns * rows);
      const duration = Number(sticker.duration) || totalFrames * 80;
      const delay = Math.max(40, Math.min(500, (duration <= 60 ? duration * 1000 : duration) / totalFrames));
      const context = canvas.getContext('2d');
      let previousFrame = -1;
      function draw(now) {
        if (!canvas.isConnected) return;
        const frame = Math.floor(now / delay) % totalFrames;
        if (frame !== previousFrame) {
          context.clearRect(0, 0, canvas.width, canvas.height);
          context.drawImage(sheet, (frame % columns) * width, Math.floor(frame / columns) * height,
            width, height, 0, 0, canvas.width, canvas.height);
          previousFrame = frame;
        }
        requestAnimationFrame(draw);
      }
      requestAnimationFrame(draw);
    };
    sheet.onerror = () => {
      const fallback = document.createElement('img');
      fallback.src = GBChatMessageView.safeUrl(sticker.previewUrl) || url;
      fallback.className = 'message-image zalo-sticker';
      fallback.alt = sticker.label || 'Sticker Zalo';
      canvas.replaceWith(fallback);
    };
    sheet.src = url;
    return canvas;
  }

  function createSystemMessage(msg, template, avatarUrl) {
    const row = document.createElement('div');
    row.className = 'message-row-messenger message-system-row';
    row.dataset.channel = 'zalo';
    row.dataset.sender = msg.sender;
    if (msg.id != null) row.dataset.messageId = msg.id;
    if (msg.messid) row.dataset.msgId = msg.messid;
    const pill = document.createElement('div');
    pill.className = 'zalo-system-pill';
    const text = document.createElement('span');
    const event = Number(template.event);
    const eventName = String(template.kind || '').toLowerCase();
    const storedText = template.text || msg.message || '';
    let displayText = storedText;
    if (eventName === 'call') {
      const call = template.call && typeof template.call === 'object' ? template.call : {};
      displayText = call.status === 'missed' ? 'Cuộc gọi nhỡ' : call.status === 'answered' ? 'Cuộc gọi đã kết thúc' : 'Cuộc gọi';
      if (call.durationSeconds != null && Number.isFinite(Number(call.durationSeconds)) && Number(call.durationSeconds) >= 0) {
        const seconds = Math.floor(Number(call.durationSeconds));
        displayText += ' · ' + (seconds >= 3600
          ? `${String(Math.floor(seconds / 3600)).padStart(2, '0')}:${String(Math.floor(seconds % 3600 / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
          : `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`);
      }
    } else if (/^sendBubbleMessage$/iu.test(storedText.trim())) {
      displayText = 'Cuộc gọi';
    }
    const friendLabels = {
      0: 'Đã kết bạn', 1: 'Đã hủy kết bạn', 2: 'Đã gửi lời mời kết bạn',
      3: 'Đã thu hồi lời mời', 4: 'Lời mời bị từ chối', 6: 'Đã chặn',
      7: 'Đã bỏ chặn', 8: 'Đã chặn cuộc gọi', 9: 'Đã bỏ chặn cuộc gọi'
    };
    if (Object.prototype.hasOwnProperty.call(friendLabels, event)) displayText = friendLabels[event];
    text.textContent = displayText || 'Thông báo Zalo';
    if (eventName === 'call') {
      const icon = document.createElement('i');
      icon.className = 'bi bi-telephone-fill';
      icon.setAttribute('aria-hidden', 'true');
      pill.prepend(icon);
      row.classList.add('zalo-system-call');
    } else if ([0, 1, 2, 3, 4, 6, 7, 8, 9].includes(event)) {
      const avatar = document.createElement('img');
      avatar.src = avatarUrl || '';
      avatar.alt = '';
      avatar.className = 'zalo-friend-avatar';
      avatar.loading = 'lazy';
      avatar.onerror = () => avatar.remove();
      pill.append(avatar);
      row.classList.add('zalo-system-friend');
    }
    const time = document.createElement('span');
    time.className = 'message-timestamp';
    const date = new Date(msg.timestamp || msg.time);
    time.textContent = Number.isNaN(date.getTime()) ? '' : date.toLocaleString('vi-VN');
    if (eventName === 'call') {
      const call = template.call && typeof template.call === 'object' ? template.call : {};
      const outgoing = call.direction === 'outgoing' || Number(msg.is_echo) === 1;
      row.className = `message-row-messenger zalo-call-row ${outgoing ? 'message-sent-messenger' : 'message-received-messenger'}`;
      const card = document.createElement('div');
      card.className = 'zalo-call-card';
      const heading = document.createElement('div');
      heading.className = 'zalo-call-heading';
      heading.textContent = call.status === 'missed' ? 'Cuộc gọi nhỡ'
        : call.status === 'answered' ? 'Cuộc gọi đã kết thúc' : 'Cuộc gọi';
      const detail = document.createElement('div');
      detail.className = 'zalo-call-detail';
      const icon = document.createElement('i');
      icon.className = call.status === 'missed' ? 'bi bi-telephone-x-fill' : 'bi bi-telephone-fill';
      icon.setAttribute('aria-hidden', 'true');
      const type = document.createElement('span');
      type.textContent = call.callType === 'video' ? 'Cuộc gọi video'
        : call.callType === 'voice' ? 'Cuộc gọi thoại' : 'Cuộc gọi';
      detail.append(icon, type);
      if (call.durationSeconds != null && Number.isFinite(Number(call.durationSeconds)) && Number(call.durationSeconds) >= 0) {
        const seconds = Math.floor(Number(call.durationSeconds));
        const duration = document.createElement('span');
        duration.className = 'zalo-call-duration';
        duration.textContent = seconds >= 3600
          ? `${String(Math.floor(seconds / 3600)).padStart(2, '0')}:${String(Math.floor(seconds % 3600 / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
          : `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
        detail.append(duration);
      }
      card.append(heading, detail);
      row.append(card, time);
    } else {
      pill.append(text);
      row.append(pill, time);
    }
    row.addEventListener('click', () => row.classList.toggle('show-timestamp'));
    return row;
  }

  return { createSticker, createSystemMessage };
})();
