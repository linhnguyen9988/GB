'use strict';
// KHUNG 1 TRANG: bấm menu thì chỉ đổi phần giữa, không tải lại web.
//
// - Mỗi mục (C.Đơn, K.Hàng, Đơn hàng, Quản trị...) nằm trong một <div class="gb-section">.
//   Rời mục thì ẩn đi chứ không xóa, nên kết quả tìm và chữ đang gõ còn nguyên.
// - Mục C.Đơn vẫn nhận bình luận khi đang ẩn, nhưng phím tắt của nó bị tắt.
// - Server trả riêng phần giữa khi có header X-GB-Page (xem routes/pages.routes.js).
//
// Thêm một mục mới: thêm đường dẫn vào ROUTES và vào routes/pages.routes.js.
// File <script src> của một mục chỉ chạy đúng 1 lần, <script> viết thẳng chạy mỗi lần thay nội dung.
window.GB = (() => {
    const ROUTES = ['/', '/khachhang', '/donhang', '/admin', '/admin/returned-orders', '/profile'];
    // Mục có script gắn vào nội dung: tải 1 lần rồi giữ luôn, không thay nội dung.
    const KEEP = new Set(['/', '/khachhang', '/admin', '/profile']);
    const REFRESH_AFTER_MS = 60000; // quay lại Đơn hàng sau 1 phút thì tự lấy đơn mới

    const sections = new Map();
    const loadedScripts = new Set();
    let active = null;
    let navigation = 0;
    let standalone = true; // trang không dùng khung (readcomment, diennuoc)

    function keyOf(url) {
        if (url.origin !== location.origin) return null;
        const path = url.pathname.replace(/(.)\/+$/, '$1');
        if (/^\/care\/[^/]+$/.test(path)) return '/care';
        return ROUTES.includes(path) ? path : null;
    }
    const isActive = key => standalone || active === key;
    const on = (type, key, handler) => document.addEventListener(type, event => { if (event.detail.key === key) handler(event.detail); });
    const emit = (type, key) => document.dispatchEvent(new CustomEvent(type, { detail: { key, element: sections.get(key)?.element } }));

    function setCarrier(carrier) {
        carrier = carrier === 'jt' || carrier === 'viettel' ? carrier : null;
        if (window.ACTIVE_CARRIER === carrier) return;
        window.ACTIVE_CARRIER = carrier;
        document.dispatchEvent(new CustomEvent('gb:carrier'));
    }

    // Lấy phần giữa của một trang. Hết phiên đăng nhập thì cả web về trang đăng nhập.
    async function getPart(url) {
        const response = await fetch(url, { headers: { 'X-GB-Page': '1' }, cache: 'no-store', credentials: 'same-origin' });
        const finalUrl = new URL(response.url || url, location.href);
        if (response.redirected && !keyOf(finalUrl)) {
            location.assign(finalUrl.href);
            return new Promise(() => {});
        }
        if (!response.ok) {
            throw new Error(response.status === 403 ? 'Tài khoản này không có quyền mở mục đó.' : 'Máy chủ báo lỗi ' + response.status + '.');
        }
        if (response.headers.get('X-GB-Page') !== '1') throw new Error('Máy chủ trả về nội dung không đúng.');
        setCarrier(response.headers.get('X-GB-Carrier'));
        return response.text();
    }

    function parse(html) {
        const template = document.createElement('template');
        template.innerHTML = html;
        return template.content;
    }

    function runScript(source) {
        const src = source.getAttribute('src');
        if (src && loadedScripts.has(src)) return null;
        const script = document.createElement('script');
        for (const { name, value } of source.attributes) if (name !== 'defer' && name !== 'async') script.setAttribute(name, value);
        if (!src) {
            script.textContent = source.textContent;
            document.body.append(script);
            script.remove();
            return null;
        }
        loadedScripts.add(src);
        const external = new URL(src, location.href).origin !== location.origin;
        script.async = external;
        const done = new Promise((resolve, reject) => {
            script.onload = resolve;
            script.onerror = () => { loadedScripts.delete(src); reject(new Error('Không tải được ' + src)); };
        });
        document.body.append(script);
        if (external) { done.catch(error => console.error(error.message)); return null; }
        return done;
    }

    // CSS của mục đang ẩn phải tắt, nếu không sẽ ảnh hưởng mục đang mở.
    function setStyles(section, enabled) {
        for (const style of section.element.querySelectorAll('style, link[rel="stylesheet"]')) {
            if (style.dataset.gbMedia === undefined) style.dataset.gbMedia = style.getAttribute('media') || 'all';
            style.media = enabled ? style.dataset.gbMedia : 'not all';
        }
    }

    // CSS chỉ bắt đầu tải khi đã nằm trong trang, nên gọi sau khi gắn nội dung.
    function stylesReady(element) {
        const waiting = [...element.querySelectorAll('link[rel="stylesheet"]')].filter(link => !link.sheet)
            .map(link => new Promise(resolve => { link.onload = link.onerror = resolve; }));
        return Promise.race([Promise.all(waiting), new Promise(resolve => setTimeout(resolve, 1500))]);
    }

    function hideActive() {
        if (!active) return;
        const section = sections.get(active);
        for (const modal of document.querySelectorAll('.modal.show')) bootstrap.Modal.getInstance(modal)?.hide();
        section.scroll = window.scrollY;
        section.url = location.pathname + location.search + location.hash;
        emit('gb:hide', active);
        for (const input of section.element.querySelectorAll('input[type="password"]')) input.value = '';
        section.element.hidden = true;
        setStyles(section, false);
        active = null;
    }

    function markMenu() {
        for (const link of document.querySelectorAll('.js-nav-link')) link.classList.toggle('active', link.dataset.path === active);
    }

    async function fill(section, content) {
        const scripts = [...content.querySelectorAll('script')];
        for (const script of scripts) script.remove();
        section.element.style.visibility = 'hidden'; // chưa có CSS thì chưa cho thấy, khỏi bị nháy
        section.element.replaceChildren(content);
        await stylesReady(section.element);
        section.element.style.visibility = '';
        section.loadedAt = Date.now();
        // Nút gạt của bootstrap5-toggle chỉ tự chạy lúc mở web, nên gọi tay ở đây.
        $(section.element).find('input[type="checkbox"][data-toggle="toggle"]').bootstrapToggle();
        watchMore(section.element);
        // Tải song song, trình duyệt vẫn chạy đúng thứ tự (script.async = false).
        await Promise.all(scripts.map(runScript));
    }

    function show(key, scroll) {
        const section = sections.get(key);
        section.element.hidden = false;
        setStyles(section, true);
        active = key;
        markMenu();
        window.scrollTo(0, scroll);
    }

    async function mount(key, url, content) {
        const element = document.createElement('div');
        element.className = 'gb-section';
        element.dataset.section = key;
        const section = { element, url, scroll: 0, loadedAt: 0 };
        sections.set(key, section);
        document.getElementById('gb-sections').append(element);
        show(key, 0);
        try {
            await fill(section, content);
        } catch (error) {
            // Thiếu script thì mục này không dùng được: báo để người dùng bấm F5.
            console.error(error);
            ShowAlertModal('Mục này tải chưa xong. Kiểm tra mạng rồi bấm F5.', 'danger');
        }
        if (active === key) emit('gb:show', key);
    }

    function setBusy(busy) {
        document.getElementById('gb-sections').classList.toggle('gb-loading', busy);
    }

    // href: nơi cần tới. push: có thêm vào nút Back không.
    async function go(href, { push = true } = {}) {
        const url = new URL(href, location.href);
        const key = keyOf(url);
        if (!key) { location.assign(url.href); return; }
        const existing = sections.get(key);
        const address = url.pathname + url.search;
        const same = active === key;
        // Bấm từ mục khác bằng link trơn: mở lại đúng chỗ đang xem dở.
        const resume = existing && (KEEP.has(key) || (!same && ((push && !url.search && key !== '/care') || existing.url.split('#')[0] === address)));
        const id = ++navigation;

        if (resume) {
            setBusy(false);
            if (same) {
                if (url.hash && url.hash !== location.hash) location.hash = url.hash;
                emit('gb:again', key);
                return;
            }
            const target = push && !url.hash && !url.search ? existing.url : address + url.hash;
            hideActive();
            if (push) history.pushState(null, '', target);
            show(key, existing.scroll);
            if (url.hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
            emit('gb:show', key);
            if (key === '/donhang' && Date.now() - existing.loadedAt > REFRESH_AFTER_MS) void refresh(key);
            return;
        }

        setBusy(true);
        try {
            const content = parse(await getPart(address));
            if (id !== navigation) return; // đã bấm sang mục khác
            if (!same) hideActive();
            if (push && address + url.hash !== location.pathname + location.search + location.hash) history.pushState(null, '', address + url.hash);
            if (existing) {
                existing.url = address + url.hash;
                show(key, 0);
                await fill(existing, content);
                emit('gb:show', key);
            } else {
                await mount(key, address + url.hash, content);
            }
        } catch (error) {
            if (id !== navigation) return;
            console.error(error);
            ShowCenterToast('danger', error instanceof TypeError ? 'Mất kết nối, chưa mở được. Thử lại sau.' : error.message, 4000);
            // Bấm Back mà không tải được thì trả địa chỉ về mục đang hiện.
            if (!push && active) history.pushState(null, '', sections.get(active).url);
        } finally {
            if (id === navigation) setBusy(false);
        }
    }

    // Lấy lại danh sách đơn mà vẫn giữ tab trạng thái và vị trí cuộn.
    async function refresh(key) {
        const section = sections.get(key);
        const id = navigation;
        try {
            // keep: số đơn đang hiện, để danh sách không bị ngắn lại.
            const url = new URL(section.url, location.href);
            url.hash = '';
            url.searchParams.set('keep', section.element.querySelectorAll('.tab-pane.active [data-row]').length);
            const content = parse(await getPart(url.href));
            if (id !== navigation || active !== key || document.querySelector('.modal.show')) return;
            if (section.element.contains(document.activeElement) && document.activeElement.matches('input, textarea, select')) return;
            const tab = section.element.querySelector('[data-bs-toggle="pill"].active')?.dataset.bsTarget;
            const scroll = window.scrollY;
            await fill(section, content);
            if (tab) {
                for (const button of section.element.querySelectorAll('[data-bs-toggle="pill"]')) button.classList.toggle('active', button.dataset.bsTarget === tab);
                for (const pane of section.element.querySelectorAll('.tab-pane')) {
                    pane.classList.toggle('active', '#' + pane.id === tab);
                    pane.classList.toggle('show', '#' + pane.id === tab);
                }
            }
            window.scrollTo(0, scroll);
        } catch (error) { console.error(error); }
    }

    // ===== Kéo xuống tải thêm =====
    // autoMore(nút): kéo gần tới nút thì tự bấm. Sau mỗi lần tải xong gọi hàm trả về để kiểm tra tiếp.
    function autoMore(button) {
        const observer = new IntersectionObserver(entries => {
            if (entries.some(entry => entry.isIntersecting) && !button.disabled && !button.hidden) button.click();
        }, { rootMargin: '0px 0px 600px 0px' });
        observer.observe(button);
        return () => { observer.unobserve(button); observer.observe(button); };
    }
    // Trong file .ejs: <button class="gb-more" data-more-url="..."> nằm trong phần tử có data-more.
    // Server trả HTML các dòng tiếp theo (kèm nút mới nếu còn), thay vào đúng chỗ phần tử data-more.
    // Dòng có data-row trùng với dòng đang hiện thì bỏ qua.
    async function loadMore(button) {
        const holder = button.closest('[data-more]');
        const list = holder.parentElement;
        button.disabled = true;
        button.textContent = 'Đang tải thêm…';
        try {
            const template = parse(await getPart(button.dataset.moreUrl));
            if (!holder.isConnected) return;
            const shown = new Set([...list.querySelectorAll(':scope > [data-row]')].map(row => row.dataset.row));
            for (const row of template.querySelectorAll('[data-row]')) if (shown.has(row.dataset.row)) row.remove();
            holder.replaceWith(template);
            watchMore(list);
        } catch (error) {
            console.error(error);
            button.disabled = false;
            button.textContent = 'Tải lỗi, bấm để thử lại';
        }
    }
    function watchMore(root) {
        for (const button of root.querySelectorAll('.gb-more[data-more-url]:not([data-watched])')) {
            button.dataset.watched = '1';
            button.addEventListener('click', () => void loadMore(button));
            autoMore(button);
        }
    }

    // ===== Nhớ chỗ đang làm khi Safari tự tải lại tab để lâu =====
    // read(): trả về thứ cần nhớ (null thì thôi). restore(giá trị): gọi 1 lần sau khi mục đã tải xong.
    // Lưu trong sessionStorage: riêng từng tab, đóng tab là mất.
    const REMEMBER_MS = 12 * 60 * 60 * 1000;
    function remember(key, read, restore) {
        if (standalone) return;
        const name = 'gb-nho:' + (window.CURRENT_USER_ID || '') + ':' + key;
        const save = () => {
            try {
                const value = read();
                if (value) sessionStorage.setItem(name, JSON.stringify({ at: Date.now(), value }));
                else sessionStorage.removeItem(name);
            } catch (error) { console.warn('Không nhớ được trạng thái:', error.message); }
        };
        let saved = null;
        try { saved = JSON.parse(sessionStorage.getItem(name)); } catch { /* hỏng hoặc bị chặn thì mở như mới */ }
        if (saved && Date.now() - saved.at < REMEMBER_MS) {
            try { restore(saved.value); } catch (error) { console.error('Không mở lại được chỗ cũ:', error); }
        }
        document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
        window.addEventListener('pagehide', save);
    }
    function selectedRow(selector, idColumn) {
        const dt = $.fn.dataTable.isDataTable(selector) ? $(selector).DataTable() : null;
        const index = dt && dt.cell({ focused: true }).index();
        const row = index && dt.row(index.row).data();
        return row ? { id: String(row[idColumn]), column: index.column } : null;
    }
    function selectRow(selector, idColumn, wanted) {
        const dt = $(selector).DataTable();
        const row = wanted && dt.rows({ search: 'applied', order: 'applied' }).indexes().toArray()
            .find(index => String(dt.row(index).data()[idColumn]) === wanted.id);
        if (row === undefined || row === null) return;
        dt.cell.blur();
        dt.cell(row, wanted.column).focus();
    }

    // Bảng có phím tắt: ẩn mục thì tắt phím, quay lại thì chọn đúng dòng cũ theo ID (cột idColumn),
    // không theo vị trí, vì trong lúc ẩn có thể có thêm dòng mới.
    function keepRow(selector, key, idColumn, { live = false } = {}) {
        let saved = null;
        const table = () => $.fn.dataTable.isDataTable(selector) ? $(selector).DataTable() : null;
        const focused = dt => {
            const index = dt.cell({ focused: true }).index();
            const row = index && dt.row(index.row).data();
            return row ? { id: String(row[idColumn]), column: index.column } : null;
        };
        on('gb:hide', key, () => {
            const dt = table();
            if (!dt) return;
            saved = focused(dt);
            dt.keys.disable();
        });
        on('gb:show', key, () => {
            const dt = table();
            if (!dt) return;
            dt.columns.adjust();
            dt.keys.enable();
            if (!saved) return;
            const wanted = saved;
            saved = null;
            // Bảng không có dữ liệu mới thì để yên, chọn lại dòng sẽ điền đè lên form.
            if (!live && focused(dt)?.id === wanted.id) return;
            const row = dt.rows({ search: 'applied', order: 'applied' }).indexes().toArray()
                .find(index => String(dt.row(index).data()[idColumn]) === wanted.id);
            dt.cell.blur();
            if (row !== undefined) dt.cell(row, wanted.column).focus();
        });
        // Bảng tải xong lúc mục đang ẩn (vừa bấm Load đã qua mục khác).
        $(document).on('init.dt', selector, () => { saved = null; if (!isActive(key)) table()?.keys.disable(); });
    }

    document.addEventListener('DOMContentLoaded', () => {
        const first = document.getElementById('gb-first');
        if (!first) { markStandalone(); return; }
        standalone = false;
        const key = keyOf(new URL(location.href));
        const content = first.content;
        first.remove();
        history.scrollRestoration = 'manual';
        void mount(key, location.pathname + location.search + location.hash, content);

        document.addEventListener('click', event => {
            if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            const link = event.target.closest?.('a[href]');
            if (!link || link.target || link.hasAttribute('download') || link.getAttribute('href').startsWith('#')) return;
            const url = new URL(link.href, location.href);
            if (!keyOf(url)) return;
            event.preventDefault();
            void go(url.href);
        });
        document.addEventListener('submit', event => {
            const form = event.target;
            if (event.defaultPrevented || (form.getAttribute('method') || 'get').toLowerCase() !== 'get' || !form.getAttribute('action')) return;
            const url = new URL(form.getAttribute('action'), location.href);
            if (!keyOf(url)) return;
            event.preventDefault();
            url.search = new URLSearchParams(new FormData(form)).toString();
            void go(url.href);
        });
        window.addEventListener('popstate', () => {
            const url = new URL(location.href);
            const current = active && sections.get(active);
            // Chỉ đổi phần # trong cùng một mục thì không phải chuyển trang.
            if (current && keyOf(url) === active && (KEEP.has(active) || current.url.split('#')[0] === url.pathname + url.search)) return;
            void go(url.href, { push: false });
        });
    });

    function markStandalone() {
        for (const link of document.querySelectorAll('.js-nav-link')) link.classList.toggle('active', link.dataset.path === location.pathname);
    }

    return { go, isActive, getPart, parse, setCarrier, keepRow, autoMore, remember, selectedRow, selectRow,
        onShow: (key, handler) => on('gb:show', key, handler),
        onHide: (key, handler) => on('gb:hide', key, handler),
        onAgain: (key, handler) => on('gb:again', key, handler) };
})();
