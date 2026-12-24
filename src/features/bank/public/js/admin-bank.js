'use strict';
(() => {
    const root = document.querySelector('.admin-dashboard'),
        panel = root?.querySelector('[data-panel="bank"]');
    if (!panel) return;
    const find = selector => panel.querySelector(selector),
        form = find('[data-bank-filter]');
    const esc = value =>
        String(value ?? '').replace(
            /[&<>"']/g,
            c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
        );
    const money = value => new Intl.NumberFormat('vi-VN').format(value) + ' ₫';
    const dateTime = value =>
        value ? new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : 'Chưa có';
    const bankNames = {
        mb: 'MB Bank',
        ocb: 'OCB',
        acb: 'ACB',
        techcombank: 'Techcombank',
        vietcombank: 'Vietcombank',
        vietinbank: 'VietinBank'
    };
    let activeBank = 'mb',
        accountSequence = 0;
    let active = false,
        page = 1,
        pages = 1,
        sequence = 0,
        controller,
        moreBusy = false,
        accountsBusy = false;
    function setStatus(text, danger = false) {
        const el = find('[data-bank-message]');
        el.textContent = text;
        el.classList.toggle('text-danger', danger);
    }
    const shownIds = new Set(); // giao dịch đang hiện, để không bị trùng khi có giao dịch mới chen vào
    // silent: tự cập nhật mỗi 30 giây, chỉ thêm giao dịch mới lên đầu.
    // append: kéo xuống thì nối thêm 20 giao dịch cũ hơn.
    async function load(silent = false, append = false) {
        if (silent && moreBusy) return;
        moreBusy = append;
        const requestId = ++sequence;
        controller?.abort();
        controller = new AbortController();
        const params = new URLSearchParams(new FormData(form));
        params.set('page', append ? page + 1 : 1);
        params.set('bank', activeBank);
        let loaded = false;
        if (!silent && !append) setStatus('Đang tải lịch sử giao dịch…');
        find('[data-bank-refresh]').disabled = true;
        try {
            const response = await fetch('/api/admin/bank-transactions?' + params, {
                credentials: 'same-origin',
                cache: 'no-store',
                signal: controller.signal
            });
            const result = await response.json();
            if (!response.ok || !result.success) throw new Error(result.message || 'Không tải được lịch sử ngân hàng.');
            if (requestId !== sequence) return;
            if (append) page = result.page;
            pages = result.pages;
            const selectedAccount = form.elements.account.value;
            form.elements.account.innerHTML =
                '<option value="">Tất cả tài khoản</option>' +
                result.accounts
                    .map(a => `<option value="${esc(a.id)}">${esc(a.label)} · ${esc(a.account)}</option>`)
                    .join('');
            form.elements.account.value = selectedAccount;
            for (const [key, value] of Object.entries(result.summary)) {
                const el = find(`[data-bank-total="${key}"]`);
                if (el) el.textContent = key === 'count' ? new Intl.NumberFormat('vi-VN').format(value) : money(value);
            }
            const body = find('[data-bank-body]');
            // Tự cập nhật mà không còn giao dịch nào trùng là đã về hơn 20 cái mới: hiện lại từ đầu cho khỏi sót.
            const merge = append || (silent && result.data.some(row => shownIds.has(String(row.id))));
            if (!merge) { shownIds.clear(); page = result.page; }
            const fresh = result.data.filter(row => !shownIds.has(String(row.id)));
            fresh.forEach(row => shownIds.add(String(row.id)));
            const html = fresh
                      .map(
                          row => `<tr>
                <td class="bank-time">${esc(row.occurredAt)}<small>${esc(bankNames[String(row.bank).toLowerCase()] || row.bank)} ${esc(row.account)}</small></td>
                <td><span class="badge ${row.direction === 'in' ? 'text-bg-success' : 'text-bg-danger'}">${row.direction === 'in' ? 'Tiền vào' : 'Tiền ra'}</span></td>
                <td class="numeric bank-amount ${row.direction === 'in' ? 'bank-in' : 'bank-out'}">${row.direction === 'in' ? '+' : '−'}${esc(money(row.amount))}</td>
                <td class="bank-content">${esc(row.content || 'Không có nội dung')}<small>Mã GD: ${esc(row.reference || 'Chưa có')}</small></td></tr>`
                      )
                      .join('');
            if (append) body.insertAdjacentHTML('beforeend', html);
            else if (merge) body.insertAdjacentHTML('afterbegin', html);
            else body.innerHTML = html || '<tr><td colspan="4" class="text-center muted py-4">Không có giao dịch phù hợp.</td></tr>';
            find('[data-bank-page]').textContent = `Đang hiện ${shownIds.size}/${result.summary.count} giao dịch`;
            loaded = true;
            setStatus('Cập nhật lúc ' + new Date().toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }));
        } catch (error) {
            if (requestId !== sequence || error.name === 'AbortError') return;
            setStatus(error.message, true);
            if (append || silent) return; // giữ các giao dịch đang hiện
            shownIds.clear();
            find('[data-bank-body]').innerHTML =
                '<tr><td colspan="4" class="text-center muted py-4">Không tải được dữ liệu theo bộ lọc này.</td></tr>';
            panel.querySelectorAll('[data-bank-total]').forEach(el => {
                el.textContent = '—';
            });
        } finally {
            if (requestId === sequence) {
                find('[data-bank-refresh]').disabled = false;
                moreBusy = false;
                const more = find('[data-bank-more]');
                more.disabled = false;
                more.hidden = page >= pages || !shownIds.size;
                more.textContent = 'Tải thêm';
                if (loaded) checkMore();
            }
        }
    }
    form.addEventListener('submit', event => {
        event.preventDefault();
        page = 1;
        void load();
    });
    find('[data-bank-refresh]').addEventListener('click', () => void load());
    find('[data-bank-more]').addEventListener('click', event => {
        if (moreBusy || page >= pages) return;
        event.currentTarget.disabled = true;
        event.currentTarget.textContent = 'Đang tải thêm…';
        void load(false, true);
    });
    const checkMore = GB.autoMore(find('[data-bank-more]'));
    for (const button of panel.querySelectorAll('[data-bank-period]'))
        button.addEventListener('click', () => {
            const end = new Date(root.dataset.today + 'T00:00:00Z');
            if (button.dataset.bankPeriod === 'yesterday') end.setUTCDate(end.getUTCDate() - 1);
            const start = new Date(end);
            if (button.dataset.bankPeriod === 'week') start.setUTCDate(start.getUTCDate() - 6);
            form.elements.from.value = start.toISOString().slice(0, 10);
            form.elements.to.value = end.toISOString().slice(0, 10);
            page = 1;
            void load();
        });
    const accountForm = find('[data-bank-account-form]');
    function accountMessage(text, error = false) {
        const el = find('[data-bank-account-message]');
        el.textContent = text;
        el.classList.toggle('text-danger', error);
    }
    async function accountRequest(url, options = {}) {
        const response = await fetch(url, {
            credentials: 'same-origin',
            cache: 'no-store',
            ...options,
            headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'GB-Admin' }
        });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || 'Không thực hiện được yêu cầu.');
        return result;
    }
    async function loadAccounts() {
        if (accountsBusy) return;
        const bank = activeBank,
            seq = ++accountSequence;
        try {
            const result = await accountRequest('/api/admin/bank-accounts?bank=' + encodeURIComponent(bank));
            if (seq !== accountSequence || bank !== activeBank) return;
            find('[data-bank-accounts]').innerHTML = result.accounts.length
                ? result.accounts
                      .map(
                          a => `<div class="bank-account-row" data-bank-row-code="${esc(a.bank)}">
                <div><strong>${esc(a.label)}${a.isDefault ? ' <span class="bank-default-badge">Mặc định gửi QR</span>' : ''}</strong><span>${esc(a.bankName || bankNames[a.bank] || a.bank)} ${esc(a.account)}</span></div>
                <div class="bank-account-actions">
                ${!a.isDefault ? `<button type="button" data-bank-default="${esc(a.id)}">Dùng để gửi QR</button>` : ''}
                <button type="button" class="text-danger" data-bank-delete="${esc(a.id)}" data-bank-label="${esc(a.label)}">Xóa</button></div></div>`
                      )
                      .join('')
                : '<p class="muted">Chưa có tài khoản ngân hàng này. Bấm Thêm tài khoản để bắt đầu.</p>';
        } catch (error) {
            accountMessage(error.message, true);
        }
    }
    accountForm.addEventListener('submit', async event => {
        event.preventDefault();
        if (accountsBusy || !accountForm.reportValidity()) return;
        accountsBusy = true;
        const button = accountForm.querySelector('button[type="submit"]');
        button.disabled = true;
        accountMessage('Đang lưu tài khoản…');
        try {
            await accountRequest('/api/admin/bank-accounts', {
                method: 'POST',
                body: JSON.stringify(Object.fromEntries(new FormData(accountForm)))
            });
            accountForm.reset();
            accountForm.elements.bank.value = activeBank;
            find('.bank-account-add').open = false;
            accountMessage('Đã thêm tài khoản.');
        } catch (error) {
            accountMessage(error.message, true);
        } finally {
            button.disabled = false;
            accountsBusy = false;
        }
        await loadAccounts();
        if (active) void load(true);
    });
    find('[data-bank-accounts]').addEventListener('click', async event => {
        const button = event.target.closest('[data-bank-delete]');
        if (!button || accountsBusy) return;
        if (!window.confirm(`Xóa tài khoản ${button.dataset.bankLabel}? Lịch sử đã lưu vẫn được giữ.`)) return;
        accountsBusy = true;
        button.disabled = true;
        try {
            await accountRequest('/api/admin/bank-accounts/' + encodeURIComponent(button.dataset.bankDelete), {
                method: 'DELETE'
            });
            accountMessage('Đã xóa tài khoản. Lịch sử đã ghi nhận vẫn được giữ.');
        } catch (error) {
            accountMessage(error.message, true);
        } finally {
            accountsBusy = false;
            button.disabled = false;
        }
        await loadAccounts();
        if (active) void load(true);
    });
    find('[data-bank-accounts]').addEventListener('click', async event => {
        const button = event.target.closest('[data-bank-default]');
        if (!button || accountsBusy) return;
        accountsBusy = true;
        button.disabled = true;
        try {
            await accountRequest(
                '/api/admin/bank-accounts/' + encodeURIComponent(button.dataset.bankDefault) + '/default',
                { method: 'PUT', body: '{}' }
            );
            accountMessage('Đã chọn làm tài khoản mặc định gửi QR. QR đã gửi trước đó giữ nguyên tài khoản nhận tiền.');
        } catch (e) {
            accountMessage(e.message, true);
        } finally {
            accountsBusy = false;
            button.disabled = false;
        }
        await loadAccounts();
    });
    const notifyForm = find('[data-notify-form]'),
        notifyKey = find('[data-notify-key]'),
        notifyUrl = find('[data-notify-url]');
    function notifyMessage(text, danger = false) {
        const el = find('[data-notify-message]');
        el.textContent = text;
        el.classList.toggle('text-danger', danger);
    }
    async function loadNotify() {
        const bank = activeBank;
        try {
            const result = await accountRequest('/api/admin/bank-notify?bank=' + encodeURIComponent(bank));
            if (bank !== activeBank) return;
            notifyForm.elements.account.value = result.account || '';
            notifyKey.value = result.key || '';
            notifyUrl.value = location.origin + '/bank-notify';
            notifyMessage(result.account ? '' : 'Chưa khai số tài khoản nhận thông báo của ' + bankNames[bank] + '.');
        } catch (error) {
            notifyMessage(error.message, true);
        }
    }
    notifyForm.addEventListener('submit', async event => {
        event.preventDefault();
        try {
            await accountRequest('/api/admin/bank-notify', {
                method: 'PUT',
                body: JSON.stringify({ bank: activeBank, account: notifyForm.elements.account.value })
            });
            notifyMessage('Đã lưu số tài khoản.');
        } catch (error) {
            notifyMessage(error.message, true);
        }
    });
    find('[data-notify-show]').addEventListener('click', event => {
        const hidden = notifyKey.type === 'password';
        notifyKey.type = hidden ? 'text' : 'password';
        event.currentTarget.textContent = hidden ? 'Ẩn key' : 'Hiện key';
    });
    find('[data-notify-regenerate]').addEventListener('click', async () => {
        if (!confirm('Tạo key mới? Shortcut đang dùng key cũ sẽ ngừng hoạt động cho tới khi bạn cập nhật key mới.'))
            return;
        try {
            const result = await accountRequest('/api/admin/bank-notify/key', { method: 'POST', body: '{}' });
            notifyKey.value = result.key;
            notifyMessage('Đã tạo key mới. Hãy cập nhật key trong Phím tắt.');
        } catch (error) {
            notifyMessage(error.message, true);
        }
    });
    panel.querySelectorAll('[data-notify-copy]').forEach(button =>
        button.addEventListener('click', async () => {
            const value = button.dataset.notifyCopy === 'key' ? notifyKey.value : notifyUrl.value;
            try {
                await navigator.clipboard.writeText(value);
                notifyMessage('Đã chép.');
            } catch (_) {
                notifyMessage('Trình duyệt không cho chép tự động. Hãy chọn và chép thủ công.', true);
            }
        })
    );
    function selectBank(bank) {
        if (!bankNames[bank] || accountsBusy) return;
        activeBank = bank;
        page = 1;
        accountSequence++;
        panel.querySelectorAll('[data-bank-tab]').forEach(b => {
            const on = b.dataset.bankTab === bank;
            b.setAttribute('aria-selected', String(on));
            b.tabIndex = on ? 0 : -1;
        });
        panel.querySelectorAll('[data-bank-title]').forEach(el => (el.textContent = bankNames[bank]));
        accountForm.elements.bank.value = bank;
        form.elements.account.value = '';
        find('[data-bank-accounts]').textContent = 'Đang tải tài khoản…';
        void loadAccounts();
        void loadNotify();
        if (active) void load();
    }
    panel.querySelectorAll('[data-bank-tab]').forEach(b => {
        b.addEventListener('click', () => selectBank(b.dataset.bankTab));
        b.addEventListener('keydown', event => {
            const tabs = [...panel.querySelectorAll('[data-bank-tab]')];
            let index = tabs.indexOf(b);
            if (event.key === 'ArrowRight') index = (index + 1) % tabs.length;
            else if (event.key === 'ArrowLeft') index = (index + tabs.length - 1) % tabs.length;
            else return;
            event.preventDefault();
            tabs[index].focus();
            selectBank(tabs[index].dataset.bankTab);
        });
    });
    function activate(view) {
        active = view === 'bank';
        if (active) {
            void loadAccounts();
            void loadNotify();
            void load();
        } else {
            sequence++;
            controller?.abort();
        }
    }
    root.addEventListener('admin-view-change', event => activate(event.detail.view));
    activate(root.querySelector('.sidebar .nav-item.active')?.dataset.view);
    setInterval(() => {
        if (active && !document.hidden && GB.isActive('/admin')) {
            void loadAccounts();
            void load(true);
        }
    }, 30000);
    document.addEventListener('visibilitychange', () => {
        if (active && !document.hidden && GB.isActive('/admin')) {
            void loadAccounts();
            void load(true);
        }
    });
})();
