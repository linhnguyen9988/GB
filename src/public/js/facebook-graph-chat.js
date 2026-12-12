(function () {
    'use strict';
    const modalElement = document.getElementById('facebookGraphConversationModal');
    if (!modalElement || !window.bootstrap) return;
    const modal = bootstrap.Modal.getOrCreateInstance(modalElement);
    const list = document.getElementById('facebookGraphConversationMessages');
    const status = document.getElementById('facebookGraphConversationStatus');
    const title = document.getElementById('facebookGraphConversationName');
    const meta = document.getElementById('facebookGraphConversationMeta');
    const input = document.getElementById('facebookGraphConversationInput');
    const fileInput = document.getElementById('facebookGraphConversationFile');
    const sendButton = document.getElementById('facebookGraphConversationSend');
    let current = null;
    let loadGeneration = 0;

    const viewer = document.createElement('div');
    viewer.id = 'facebookGraphMediaViewer';
    viewer.className = 'fb-graph-media-viewer';
    viewer.hidden = true;
    viewer.setAttribute('role', 'dialog');
    viewer.setAttribute('aria-modal', 'true');
    viewer.setAttribute('aria-label', 'Xem tệp đính kèm');
    const viewerClose = document.createElement('button');
    viewerClose.type = 'button';
    viewerClose.className = 'fb-graph-media-close';
    viewerClose.setAttribute('aria-label', 'Đóng trình xem');
    viewerClose.textContent = '×';
    const viewerContent = document.createElement('div');
    viewerContent.className = 'fb-graph-media-content';
    viewer.append(viewerClose, viewerContent);
    document.body.append(viewer);

    function safeMediaUrl(value) {
        try {
            const parsed = new URL(value, window.location.href);
            return parsed.protocol === 'https:' ? parsed.href : '';
        } catch (_) { return ''; }
    }

    function closeViewer() {
        viewer.hidden = true;
        viewerContent.replaceChildren();
        document.body.classList.remove('fb-graph-media-open');
    }

    function openViewer(attachment, kind) {
        const src = safeMediaUrl(attachment.url);
        if (!src) return;
        viewerContent.replaceChildren();
        if (kind === 'video') {
            const video = document.createElement('video');
            video.src = src;
            video.controls = true;
            video.autoplay = true;
            video.playsInline = true;
            const poster = safeMediaUrl(attachment.previewUrl);
            if (poster) video.poster = poster;
            viewerContent.append(video);
        } else {
            const image = document.createElement('img');
            image.src = src;
            image.alt = attachment.name || 'Ảnh đính kèm';
            viewerContent.append(image);
        }
        viewer.hidden = false;
        document.body.classList.add('fb-graph-media-open');
    }

    viewerClose.addEventListener('click', closeViewer);
    viewer.addEventListener('click', event => { if (event.target === viewer) closeViewer(); });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !viewer.hidden) { event.stopPropagation(); closeViewer(); }
    }, true);

    function addMessage(message, pageId, customerName) {
        const isShop = String(message.from?.id || '') === String(pageId);
        const row = document.createElement('div');
        row.className = 'fb-graph-message-row ' + (isShop ? 'is-shop' : 'is-customer');
        const bubble = document.createElement('div');
        bubble.className = 'fb-graph-message-bubble';
        const sender = document.createElement('div');
        sender.className = 'fb-graph-message-sender';
        sender.textContent = isShop ? 'Shop' : (message.from?.name || customerName || 'Khách');
        const body = document.createElement('div');
        body.className = 'fb-graph-message-text';
        body.textContent = message.text || (message.attachments?.length ? 'Tin nhắn đính kèm' : '[Tin nhắn không có nội dung văn bản]');
        bubble.append(sender, body);
        for (const attachment of message.attachments || []) {
            const type = String(attachment.type || '').toLowerCase();
            const url = String(attachment.url || '');
            const kind = type.startsWith('image') || /\.(jpe?g|png|gif|webp|heic)(?:[?#]|$)/i.test(url) ? 'image'
                : type.startsWith('video') || /\.(mp4|mov|m4v|webm)(?:[?#]|$)/i.test(url) ? 'video' : 'file';
            const safeUrl = safeMediaUrl(url);
            if (!safeUrl) continue;
            if (kind === 'image') {
                const preview = document.createElement('button');
                preview.type = 'button';
                preview.className = 'fb-graph-image-preview';
                preview.setAttribute('aria-label', 'Mở ảnh ' + (attachment.name || 'đính kèm'));
                const image = document.createElement('img');
                image.src = safeUrl;
                image.alt = attachment.name || 'Ảnh đính kèm';
                image.loading = 'lazy';
                preview.append(image);
                preview.addEventListener('click', () => openViewer(attachment, 'image'));
                bubble.append(preview);
            } else if (kind === 'video') {
                const preview = document.createElement('button');
                preview.type = 'button';
                preview.className = 'fb-graph-video-preview';
                preview.setAttribute('aria-label', 'Phát video ' + (attachment.name || 'đính kèm'));
                const posterUrl = safeMediaUrl(attachment.previewUrl);
                if (posterUrl) {
                    const poster = document.createElement('img');
                    poster.src = posterUrl;
                    poster.alt = '';
                    poster.loading = 'lazy';
                    preview.append(poster);
                }
                const play = document.createElement('span');
                play.className = 'fb-graph-video-play';
                play.textContent = '▶';
                preview.append(play);
                preview.addEventListener('click', () => openViewer(attachment, 'video'));
                bubble.append(preview);
            } else {
                const link = document.createElement('a');
                link.href = safeUrl;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.download = attachment.name || '';
                link.className = 'fb-graph-message-attachment';
                link.textContent = 'Tải tệp: ' + (attachment.name || attachment.type || 'Tệp đính kèm');
                bubble.append(link);
            }
        }
        const time = document.createElement('div');
        time.className = 'fb-graph-message-time';
        const date = new Date(message.createdTime || Date.now());
        time.textContent = Number.isNaN(date.getTime()) ? '' : date.toLocaleString('vi-VN');
        bubble.append(time);
        row.append(bubble);
        list.append(row);
        return row;
    }

    async function loadConversation() {
        if (!current) return;
        const generation = ++loadGeneration;
        list.replaceChildren();
        status.textContent = 'Đang tải hội thoại trực tiếp từ Meta…';
        try {
            const response = await fetch('/facebook-conversation/' + encodeURIComponent(current.psid) + '?pageid=' + encodeURIComponent(current.pageId), {
                credentials: 'same-origin', headers: { Accept: 'application/json' }
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data.error || 'Không tải được hội thoại Messenger');
            if (generation !== loadGeneration) return;
            if (data.customerName) title.textContent = data.customerName;
            status.textContent = 'Nguồn: Messenger Graph API · ' + (data.messages || []).length + ' tin gần nhất';
            const messages = (data.messages || []).slice().sort((a, b) => Date.parse(a.createdTime || 0) - Date.parse(b.createdTime || 0));
            for (const message of messages) addMessage(message, data.pageId, data.customerName || title.textContent);
            if (!messages.length) status.textContent = 'Meta không trả về tin nhắn nào trong hội thoại này.';
            list.scrollTop = list.scrollHeight;
        } catch (error) {
            if (generation === loadGeneration) status.textContent = error.message;
        }
    }

    window.OpenFacebookGraphConversationFromIds = function (pageId, psid, customerName) {
        pageId = String(pageId || '').trim();
        psid = String(psid || '').trim();
        if (!/^\d{1,64}$/.test(pageId) || !/^\d{1,64}$/.test(psid)) {
            if (window.ShowCenterToast) ShowCenterToast('danger', 'Thiếu Page ID hoặc PSID hợp lệ để mở hội thoại Messenger.', 4000);
            return;
        }
        current = { pageId, psid };
        title.textContent = customerName || 'Hội thoại Messenger';
        meta.textContent = 'PSID ' + psid + ' · Page ' + pageId;
        input.value = '';
        fileInput.value = '';
        modal.show();
        loadConversation();
    };

    document.addEventListener('click', function (event) {
        const button = event.target.closest('.open-facebook-graph-chat');
        if (!button) return;
        event.preventDefault();
        window.OpenFacebookGraphConversationFromIds(button.dataset.pageId, button.dataset.psid, button.dataset.name);
    });

    async function send() {
        if (!current) return;
        const message = input.value.trim();
        const file = fileInput.files?.[0];
        if (!message && !file) return;
        const form = new FormData();
        form.append('psid', current.psid);
        form.append('pageId', current.pageId);
        form.append('message', message);
        form.append('clientMessageId', window.crypto?.randomUUID ? crypto.randomUUID() : 'graph-' + Date.now() + '-' + Math.random().toString(16).slice(2));
        if (file) form.append('file', file);
        sendButton.disabled = true;
        input.disabled = true;
        fileInput.disabled = true;
        status.textContent = 'Đang gửi qua Messenger…';
        try {
            const response = await fetch('/api/facebook-graph-chat/send', { method: 'POST', credentials: 'same-origin', body: form, headers: { Accept: 'application/json' } });
            const result = await response.json().catch(() => ({}));
            if (!response.ok || !result.success) throw new Error(result.error || 'Không gửi được Messenger.');
            input.value = '';
            fileInput.value = '';
            status.textContent = 'Đã gửi qua Messenger.';
            addMessage({ text: message || (file ? file.name : ''), createdTime: new Date().toISOString(), from: { id: current.pageId, name: 'Shop' } }, current.pageId, title.textContent);
            list.scrollTop = list.scrollHeight;
            setTimeout(() => { if (current) loadConversation(); }, 900);
        } catch (error) {
            status.textContent = error.message;
        } finally {
            sendButton.disabled = false;
            input.disabled = false;
            fileInput.disabled = false;
            input.focus();
        }
    }
    sendButton.addEventListener('click', send);
    input.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send(); }
    });
})();
