'use strict';
(() => {
    const root = document.getElementById('adminZaloChat');
    if (!root) return;
    const $ = s => root.querySelector('[data-azc-' + s + ']'),
        dashboard = root.closest('.admin-dashboard'),
        base = '/api/admin/zalo-chat';
    let active = false,
        selected = null,
        accountId = '',
        version = 0,
        listSeq = 0,
        loadingList = false,
        listQueued = false,
        loadingHistory = false,
        hasOlder = false,
        searchTimer,
        offset = 0,
        hasMoreThreads = false,
        listQuery = '';
    const threads = new Map(),
        messages = new Map(),
        drafts = new Map(),
        failedAvatars = new Set();
    let profilesBusy = false;
    const profilePending = new Map();
    const avatarFallback =
        'data:image/svg+xml,' +
        encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" rx="20" fill="#dbeafe"/><text x="20" y="27" text-anchor="middle" font-size="22" fill="#0068ff">Z</text></svg>'
        );
    const safe = value => {
        try {
            const u = new URL(value, location.origin);
            return /^https?:$/.test(u.protocol) ? u.href : '';
        } catch (_) {
            return '';
        }
    };
    function image(url, uid) {
        const img = document.createElement('img');
        img.className = 'azc-avatar';
        img.alt = '';
        img.src = safe(url) || avatarFallback;
        img.onerror = () => {
            img.onerror = null;
            img.src = avatarFallback;
            if (uid && url && !failedAvatars.has(url)) {
                failedAvatars.add(url);
                void hydrate([uid], true);
            }
        };
        return img;
    }
    async function api(url, options = {}) {
        const r = await fetch(url, { cache: 'no-store', ...options }),
            d = await r.json().catch(() => ({}));
        if (!r.ok) throw Object.assign(Error(d.message || d.error || 'Không tải được Zalo Chat.'), { result: d });
        return d;
    }
    function draft(uid = selected?.uid) {
        if (!drafts.has(uid)) drafts.set(uid, { text: '', file: null, clientId: null, busy: false });
        return drafts.get(uid);
    }
    function saveDraft() {
        if (selected) draft().text = $('text').value;
    }
    function renderDraft() {
        const d = draft();
        $('text').value = d.text;
        $('send').disabled = d.busy;
        $('text').disabled = d.busy;
        $('photo').disabled = d.busy;
        $('file-info').replaceChildren();
        $('file-info').hidden = !d.file;
        if (d.file) {
            const text = document.createElement('span');
            text.textContent = d.file.name;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'btn btn-sm btn-link';
            remove.textContent = 'Bỏ ảnh';
            remove.disabled = d.busy;
            remove.onclick = () => {
                d.file = null;
                d.clientId = null;
                renderDraft();
            };
            $('file-info').append(text, remove);
        }
        resize();
    }
    function resize() {
        $('text').style.height = 'auto';
        $('text').style.height = Math.min(150, $('text').scrollHeight) + 'px';
    }
    function renderThreads() {
        const frag = document.createDocumentFragment();
        for (const t of threads.values()) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'azc-thread' + (selected?.uid === t.uid ? ' active' : '');
            b.dataset.uid = t.uid;
            const details = document.createElement('div');
            details.className = 'azc-thread-detail';
            const title = document.createElement('div');
            title.className = 'azc-thread-title';
            title.textContent = t.name;
            const preview = document.createElement('div');
            preview.className = 'azc-thread-preview';
            preview.textContent = t.lastText || 'Chưa có tin nhắn trong GB';
            const meta = document.createElement('div');
            meta.className = 'azc-thread-meta';
            const kh = document.createElement('span');
            kh.textContent = t.links.length ? t.links.map(l => 'KH' + l.khid).join(' · ') : 'Chưa liên kết KH';
            const clock = document.createElement('span');
            clock.textContent = t.lastAt
                ? new Date(t.lastAt).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })
                : '';
            meta.append(kh, clock);
            details.append(title, preview, meta);
            b.append(image(t.avatar, t.uid), details);
            b.onclick = () => select(t);
            frag.append(b);
        }
        const top = $('threads').scrollTop;
        $('threads').replaceChildren(frag);
        $('threads').scrollTop = top;
    }
    async function loadList(more = false) {
        if (!active || document.hidden) return;
        if (loadingList) {
            if (!more) listQueued = true;
            return;
        }
        loadingList = true;
        const seq = ++listSeq;
        try {
            const d = await api(base + '?' + new URLSearchParams({ q: $('search').value, offset: more ? offset : 0 }));
            if (seq !== listSeq || !active) return;
            if (accountId && accountId !== d.accountId) {
                window.bootstrap?.Modal.getInstance(document.getElementById('message-modal'))?.hide();
                profilePending.clear();
                failedAvatars.clear();
                selected = null;
                messages.clear();
                drafts.clear();
                $('conversation').hidden = true;
                $('empty').hidden = false;
                root.classList.remove('azc-selected');
            }
            accountId = d.accountId;
            $('account').textContent = 'Zalo: ' + (d.accountName || 'Tài khoản') + ' · ID ' + accountId;
            if (selected && Array.isArray(d.friendUids) && !d.friendUids.includes(selected.uid)) {
                saveDraft();
                selected = null;
                version++;
                loadingHistory = false;
                messages.clear();
                $('conversation').hidden = true;
                $('empty').hidden = false;
                root.classList.remove('azc-selected');
            }
            const query = $('search').value,
                previous = !more && query === listQuery ? [...threads.values()] : [];
            if (!more) {
                threads.clear();
                listQuery = query;
            }
            for (const t of d.threads) threads.set(t.uid, t);
            if (!more) {
                const friends = new Set(d.friendUids || []);
                for (const t of previous) if (friends.has(t.uid) && !threads.has(t.uid)) threads.set(t.uid, t);
            }
            offset = threads.size;
            hasMoreThreads = offset < d.total;
            renderThreads();
            $('more').hidden = !hasMoreThreads;
            $('list-status').textContent = d.total + ' hội thoại';
            void hydrate(
                [...threads.values()]
                    .filter(t => !t.avatar)
                    .map(t => t.uid)
                    .slice(0, 80)
            );
        } catch (e) {
            $('list-status').textContent = e.message;
        } finally {
            loadingList = false;
            if (listQueued) {
                listQueued = false;
                void loadList();
            }
        }
    }
    async function hydrate(uids, refresh = false) {
        if (!active) return;
        for (const uid of uids) profilePending.set(uid, refresh || profilePending.get(uid) || false);
        if (profilesBusy || !profilePending.size) return;
        profilesBusy = true;
        const batch = [...profilePending].slice(0, 80);
        for (const [uid] of batch) profilePending.delete(uid);
        uids = batch.map(x => x[0]);
        refresh = batch.some(x => x[1]);
        const expected = accountId;
        try {
            const data = await api(base + '/profiles', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-GB-Zalo-Chat': '1' },
                body: JSON.stringify({ uids, refresh })
            });
            if (data.accountId !== expected || expected !== accountId || !active) return;
            let changed = false;
            for (const p of data.profiles || []) {
                const t = threads.get(p.uid),
                    url = safe(p.avatar);
                if (t && url && t.avatar !== url) {
                    t.avatar = url;
                    changed = true;
                }
                if (selected?.uid === p.uid && url && selected.avatar !== url) {
                    selected.avatar = url;
                    setHeaderAvatar(url, p.uid);
                }
            }
            if (changed) renderThreads();
        } catch (_) {
        } finally {
            profilesBusy = false;
            if (active && profilePending.size) void hydrate([]);
        }
    }
    function setHeaderAvatar(url, uid) {
        const av = $('avatar');
        av.onerror = () => {
            av.onerror = null;
            av.src = avatarFallback;
            if (url && !failedAvatars.has(url)) {
                failedAvatars.add(url);
                void hydrate([uid], true);
            }
        };
        av.src = safe(url) || avatarFallback;
    }
    function header(links) {
        selected.links = links;
        const current = $('link').value;
        $('link').replaceChildren();
        for (const l of links) {
            const opt = document.createElement('option');
            opt.value = l.khid;
            opt.textContent = 'KH' + l.khid + ' · Page ' + l.pageId;
            $('link').append(opt);
        }
        if (links.some(l => l.khid === current)) $('link').value = current;
        $('link').hidden = links.length < 2;
        $('full').hidden = !links.length;
        $('info').textContent = links.length
            ? links.map(l => 'KH' + l.khid).join(' · ') + ' · Zalo + Messenger'
            : 'Zalo · Chưa liên kết mã KH';
        $('send-hint').textContent = links.length
            ? 'Gửi theo kênh tin khách như khung chat GB.'
            : 'Gửi trực tiếp qua tài khoản Zalo đang kết nối.';
    }
    async function select(t) {
        saveDraft();
        selected = { ...t, accountId, links: [...t.links] };
        version++;
        loadingHistory = false;
        messages.clear();
        hasOlder = false;
        $('messages').replaceChildren();
        $('status').textContent = '';
        $('conversation').hidden = false;
        $('empty').hidden = true;
        root.classList.add('azc-selected');
        $('name').textContent = t.name;
        setHeaderAvatar(t.avatar, t.uid);
        header(t.links);
        renderDraft();
        renderThreads();
        void hydrate([t.uid]);
        await loadHistory(false, true);
    }
    async function renderMessages(scrollMode) {
        const v = version,
            scroll = $('scroll'),
            oldHeight = scroll.scrollHeight,
            oldTop = scroll.scrollTop,
            nearBottom = oldHeight - oldTop - scroll.clientHeight < 90;
        const renderer = GBChatMessageView.create({
            customerAvatarEl: $('avatar'),
            pageIds: selected.links.map(l => l.pageId),
            jumpToQuotedMessage: () => openFull(),
            bindZaloActions: false
        });
        const fragment = document.createDocumentFragment();
        for (const m of [...messages.values()].sort(
            (a, b) => Number(a.timestamp) - Number(b.timestamp) || a.cursor.localeCompare(b.cursor)
        )) {
            let row;
            try {
                row = await renderer.renderMessage(m, true);
            } catch (_) {
                row = document.createElement('p');
                row.textContent = m.message || 'Không hiển thị được nội dung này.';
            }
            fragment.append(row);
        }
        if (v !== version || !active) return;
        $('messages').replaceChildren(fragment);
        GBChatMessageView.updateChannelGroups($('messages'));
        $('older').hidden = !hasOlder;
        if (scrollMode === 'older') scroll.scrollTop = oldTop + scroll.scrollHeight - oldHeight;
        else if (scrollMode === 'initial' || nearBottom) scroll.scrollTop = scroll.scrollHeight;
        else scroll.scrollTop = oldTop;
    }
    async function loadHistory(older = false, initial = false) {
        if (!active || document.hidden || !selected || loadingHistory) return;
        loadingHistory = true;
        const v = version,
            target = selected.uid;
        try {
            const query = {};
            if (older) {
                const first = [...messages.values()].sort(
                    (a, b) => Number(a.timestamp) - Number(b.timestamp) || a.cursor.localeCompare(b.cursor)
                )[0];
                if (first) {
                    query.beforeTime = String(first.timestamp);
                    query.beforeKey = first.cursor;
                }
            }
            const d = await api(base + '/' + encodeURIComponent(target) + '/messages?' + new URLSearchParams(query));
            if (v !== version || !active) return;
            if (d.accountId !== accountId) {
                void loadList();
                return;
            }
            header(d.links);
            let changed = false;
            for (const m of d.messages) {
                if (JSON.stringify(messages.get(m.cursor)) !== JSON.stringify(m)) {
                    messages.set(m.cursor, m);
                    changed = true;
                }
            }
            if (older || initial) hasOlder = d.hasMore;
            if (changed || initial || older) await renderMessages(older ? 'older' : initial ? 'initial' : 'refresh');
            if (!messages.size)
                $('status').textContent = 'GB chưa có lịch sử tin nhắn của người này. Bạn có thể gửi tin mới.';
        } catch (e) {
            if (v === version) $('status').textContent = e.message;
        } finally {
            if (v === version) loadingHistory = false;
        }
    }
    function openFull() {
        if (!selected?.links.length) return;
        const link = selected.links.find(l => l.khid === $('link').value) || selected.links[0];
        window.openMessageModalAndPaste?.(
            link.customerId,
            link.name || selected.name,
            link.pageId,
            false,
            selected.accountId
        );
    }
    $('full').onclick = openFull;
    $('back').onclick = () => {
        saveDraft();
        root.classList.remove('azc-selected');
    };
    $('older').onclick = () => loadHistory(true);
    $('threads').addEventListener('scroll', () => {
        const el = $('threads');
        if (hasMoreThreads && el.scrollHeight - el.scrollTop - el.clientHeight < 80) void loadList(true);
    });
    $('search').oninput = () => {
        clearTimeout(searchTimer);
        listSeq++;
        searchTimer = setTimeout(() => loadList(), 300);
    };
    $('text').oninput = () => {
        if (selected) {
            draft().text = $('text').value;
            draft().clientId = null;
        }
        resize();
    };
    $('text').onkeydown = e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            $('form').requestSubmit();
        }
    };
    $('photo').onclick = () => $('file').click();
    $('file').onchange = () => {
        const file = $('file').files[0];
        $('file').value = '';
        if (!file || !selected) return;
        if (!file.type.startsWith('image/') || file.size > 8 * 1024 * 1024) {
            $('status').textContent = 'Chọn một ảnh tối đa 8 MB.';
            return;
        }
        draft().file = file;
        draft().clientId = null;
        renderDraft();
    };
    $('form').onsubmit = async event => {
        event.preventDefault();
        if (!selected) return;
        saveDraft();
        const target = selected,
            uid = target.uid,
            d = draft(uid);
        if (d.busy || (!d.text.trim() && !d.file)) return;
        d.busy = true;
        d.clientId ??= crypto.randomUUID();
        const form = new FormData();
        form.append('message', d.text.trim());
        form.append('clientMessageId', d.clientId);
        form.append('expectedZaloAccountId', target.accountId);
        if (d.file) form.append('image', d.file);
        const link = target.links.find(l => l.khid === $('link').value) || target.links[0];
        let url;
        if (link) {
            url = '/api/send-message';
            form.append('customerId', link.customerId);
            form.append('currentPageID', link.pageId);
        } else {
            url = base + '/' + encodeURIComponent(uid) + '/send';
            form.append('accountId', target.accountId);
        }
        renderDraft();
        $('status').textContent = 'Đang gửi…';
        try {
            const result = await api(url, { method: 'POST', headers: { 'X-GB-Zalo-Chat': '1' }, body: form });
            if (!result.success) throw Error(result.message || result.error || 'Chưa xác nhận gửi thành công.');
            d.text = '';
            d.file = null;
            d.clientId = null;
            if (selected?.uid === uid && accountId === target.accountId) {
                $('status').textContent = 'Đã gửi.';
                renderDraft();
                version++;
                loadingHistory = false;
                await loadHistory(false, true);
            }
            void loadList();
        } catch (e) {
            if (e.result?.imageSent) d.file = null;
            if (e.result?.textSent) d.text = '';
            if (selected?.uid === uid && accountId === target.accountId)
                $('status').textContent = e.message + ' Phần chưa gửi vẫn được giữ để bạn kiểm tra.';
        } finally {
            d.busy = false;
            if (selected?.uid === uid && accountId === target.accountId) renderDraft();
        }
    };
    $('sync').onclick = async () => {
        const b = $('sync');
        b.disabled = true;
        $('list-status').textContent = 'Đang đồng bộ bạn bè…';
        try {
            const d = await api(base + '/sync-friends', { method: 'POST', headers: { 'X-GB-Zalo-Chat': '1' } });
            $('list-status').textContent = 'Đã đồng bộ ' + d.count + ' bạn bè.';
            await loadList();
        } catch (e) {
            $('list-status').textContent = e.message;
        } finally {
            b.disabled = false;
        }
    };
    const viewer = document.createElement('div');
    viewer.className = 'azc-media-viewer';
    viewer.hidden = true;
    viewer.setAttribute('role', 'dialog');
    viewer.setAttribute('aria-modal', 'true');
    viewer.setAttribute('aria-label', 'Xem tệp đính kèm');
    const viewerPanel = document.createElement('div');
    viewerPanel.className = 'azc-media-viewer-panel';
    const viewerClose = document.createElement('button');
    viewerClose.type = 'button';
    viewerClose.className = 'azc-media-viewer-close';
    viewerClose.setAttribute('aria-label', 'Đóng');
    viewerClose.textContent = '×';
    const viewerBody = document.createElement('div');
    viewerBody.className = 'azc-media-viewer-body';
    viewerPanel.append(viewerClose, viewerBody);
    viewer.append(viewerPanel);
    root.append(viewer);
    function closeViewer() {
        viewer.hidden = true;
        viewerBody.replaceChildren();
        document.removeEventListener('keydown', viewerKeydown);
    }
    function viewerKeydown(event) {
        if (event.key === 'Escape') closeViewer();
    }
    viewerClose.onclick = closeViewer;
    viewer.onclick = e => {
        if (e.target === viewer) closeViewer();
    };
    function showMedia(url, kind, name = '') {
        const safeUrlValue = safe(url);
        if (!safeUrlValue) return;
        viewerBody.replaceChildren();
        if (kind === 'image') {
            const img = document.createElement('img');
            img.src = safeUrlValue;
            img.alt = name || 'Ảnh đính kèm';
            viewerBody.append(img);
        } else if (kind === 'video') {
            const video = document.createElement('video');
            video.src = safeUrlValue;
            video.controls = true;
            video.autoplay = true;
            video.playsInline = true;
            viewerBody.append(video);
        } else {
            const card = document.createElement('div');
            card.className = 'azc-file-card';
            const icon = document.createElement('i');
            icon.className = 'bi bi-file-earmark-arrow-down';
            const title = document.createElement('div');
            title.textContent =
                name || decodeURIComponent(new URL(safeUrlValue).pathname.split('/').pop() || 'Tệp đính kèm');
            const download = document.createElement('a');
            download.className = 'btn btn-primary';
            download.textContent = 'Tải về máy';
            download.href = safeUrlValue;
            download.download = '';
            download.rel = 'noopener';
            try {
                const parsed = new URL(safeUrlValue);
                if (parsed.hostname.endsWith('cloudinary.com'))
                    download.href = safeUrlValue.replace('/upload/', '/upload/fl_attachment/');
            } catch (_) {}
            card.append(icon, title, download);
            viewerBody.append(card);
        }
        viewer.hidden = false;
        document.addEventListener('keydown', viewerKeydown);
        viewerClose.focus();
    }
    $('scroll').addEventListener('click', e => {
        const target = e.target.closest('.message-image,video.message-video,.message-images-container a');
        if (!target) return;
        e.preventDefault();
        e.stopPropagation();
        const isVideo = target.matches('video');
        const isImage = target.matches('img');
        const href = target.currentSrc || target.src || target.href;
        const name = target.getAttribute('download') || target.textContent?.trim() || '';
        showMedia(href, isVideo ? 'video' : isImage ? 'image' : 'file', name);
    });
    function activate(view) {
        active = view === 'zalo-chat';
        if (active) {
            void loadList();
            if (selected) void loadHistory();
        } else {
            saveDraft();
            version++;
            loadingHistory = false;
        }
    }
    dashboard.addEventListener('admin-view-change', e => activate(e.detail.view));
    activate(location.hash.slice(1));
    setInterval(() => {
        if (active && !document.hidden && GB.isActive('/admin')) {
            void loadHistory();
        }
    }, 4000);
    setInterval(() => {
        if (active && !document.hidden && GB.isActive('/admin')) void loadList();
    }, 15000);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && active && GB.isActive('/admin')) {
            void loadList();
            void loadHistory();
        }
    });
})();
