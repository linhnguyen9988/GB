'use strict';
(() => {
    const root = document.querySelector('.admin-dashboard'), panel = root?.querySelector('[data-panel="bank"]');
    if (!panel) return;
    const find = selector => panel.querySelector(selector), form = find('[data-bank-filter]');
    const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
    const money = value => new Intl.NumberFormat('vi-VN').format(value) + ' ₫';
    const dateTime = value => value ? new Date(value).toLocaleString('vi-VN', {timeZone: 'Asia/Ho_Chi_Minh'}) : 'Chưa có';
    const bankNames={mb:'MB Bank',ocb:'OCB',acb:'ACB',techcombank:'Techcombank',vietcombank:'Vietcombank',vietinbank:'VietinBank'};
    let activeBank='mb',accountSequence=0;
    let active = false, page = 1, pages = 1, sequence = 0, controller, accountsBusy = false;
    function setStatus(text, danger = false) {
        const el = find('[data-bank-message]'); el.textContent = text; el.classList.toggle('text-danger', danger);
    }
    async function load(silent = false) {
        const requestId = ++sequence;
        controller?.abort(); controller = new AbortController();
        const params = new URLSearchParams(new FormData(form)); params.set('page', page);params.set('bank',activeBank);
        if (!silent) setStatus('Đang tải lịch sử giao dịch…');
        find('[data-bank-refresh]').disabled = true;
        try {
            const response = await fetch('/api/admin/bank-transactions?' + params, {credentials: 'same-origin', cache: 'no-store', signal: controller.signal});
            const result = await response.json();
            if (!response.ok || !result.success) throw new Error(result.message || 'Không tải được lịch sử ngân hàng.');
            if (requestId !== sequence) return;
            page = result.page; pages = result.pages;
            const selectedAccount = form.elements.account.value;
            form.elements.account.innerHTML = '<option value="">Tất cả tài khoản</option>' + result.accounts.map(a => `<option value="${esc(a.id)}">${esc(a.label)} · ${esc(a.account)}</option>`).join('');
            form.elements.account.value = selectedAccount;
            for (const [key, value] of Object.entries(result.summary)) {
                const el = find(`[data-bank-total="${key}"]`);
                if (el) el.textContent = key === 'count' ? new Intl.NumberFormat('vi-VN').format(value) : money(value);
            }
            find('[data-bank-body]').innerHTML = result.data.length ? result.data.map(row => `<tr>
                <td class="bank-time">${esc(row.occurredAt)}<small>${esc(bankNames[String(row.bank).toLowerCase()]||row.bank)} ${esc(row.account)}</small></td>
                <td><span class="badge ${row.direction === 'in' ? 'text-bg-success' : 'text-bg-danger'}">${row.direction === 'in' ? 'Tiền vào' : 'Tiền ra'}</span></td>
                <td class="numeric bank-amount ${row.direction === 'in' ? 'bank-in' : 'bank-out'}">${row.direction === 'in' ? '+' : '−'}${esc(money(row.amount))}</td>
                <td class="bank-content">${esc(row.content || 'Không có nội dung')}<small>Mã GD: ${esc(row.reference || 'Chưa có')}</small></td></tr>`).join('')
                : '<tr><td colspan="4" class="text-center muted py-4">Không có giao dịch phù hợp.</td></tr>';
            find('[data-bank-page]').textContent = `Trang ${page}/${pages} · ${result.summary.count} giao dịch`;
            const reader = result.reader;
            const state = reader.state === 'connected' ? (reader.stale ? 'Đồng bộ đang chậm' : 'Đang kết nối')
                : reader.state === 'paused_after_errors' ? 'Bộ đọc đã tạm dừng do lỗi'
                : ['awaiting_auth','auth_required'].includes(reader.state) ? 'Cần xác thực đăng nhập ngân hàng' : reader.state === 'storage_error' ? 'Chưa lưu được giao dịch vào DB' : reader.state === 'waiting_for_credentials' ? 'Đang chờ cấu hình tài khoản' : reader.state === 'partially_connected' ? 'Một số tài khoản chưa kết nối' : 'Bộ đọc chưa kết nối';
            setStatus(`${state}${reader.account ? ' · '+bankNames[activeBank]+' ' + reader.account : ''} · Đồng bộ gần nhất: ${dateTime(reader.lastSuccess)}`, reader.stale || reader.state !== 'connected');
        } catch (error) {
            if (requestId !== sequence || error.name === 'AbortError') return;
            setStatus(error.message, true);
            find('[data-bank-body]').innerHTML = '<tr><td colspan="4" class="text-center muted py-4">Không tải được dữ liệu theo bộ lọc này.</td></tr>';
            panel.querySelectorAll('[data-bank-total]').forEach(el => {el.textContent = '—';});
        } finally {
            if (requestId === sequence) {
                find('[data-bank-refresh]').disabled = false;
                find('[data-bank-prev]').disabled = page <= 1;
                find('[data-bank-next]').disabled = page >= pages;
            }
        }
    }
    form.addEventListener('submit', event => {event.preventDefault(); page = 1; void load();});
    find('[data-bank-refresh]').addEventListener('click', () => void load());
    find('[data-bank-prev]').addEventListener('click', () => {if (page > 1) {page--; void load();}});
    find('[data-bank-next]').addEventListener('click', () => {if (page < pages) {page++; void load();}});
    for (const button of panel.querySelectorAll('[data-bank-period]')) button.addEventListener('click', () => {
        const end = new Date(root.dataset.today + 'T00:00:00Z');
        if (button.dataset.bankPeriod === 'yesterday') end.setUTCDate(end.getUTCDate() - 1);
        const start = new Date(end);
        if (button.dataset.bankPeriod === 'week') start.setUTCDate(start.getUTCDate() - 6);
        form.elements.from.value = start.toISOString().slice(0, 10); form.elements.to.value = end.toISOString().slice(0, 10);
        page = 1; void load();
    });
    const accountForm = find('[data-bank-account-form]');
    const stateLabels = {awaiting_auth:'Đang chờ OTP/xác nhận',auth_required:'Cần đăng nhập lại',connected: 'Đã kết nối', pending: 'Chờ kết nối', read_error: 'Lỗi đọc giao dịch', paused_after_errors: 'Đã tạm dừng do lỗi', storage_error: 'Chưa lưu được vào DB'};
    function accountMessage(text, error = false) {
        const el = find('[data-bank-account-message]'); el.textContent = text; el.classList.toggle('text-danger', error);
    }
    async function accountRequest(url, options = {}) {
        const response = await fetch(url, {credentials: 'same-origin', cache: 'no-store', ...options,
            headers: {'Content-Type': 'application/json', 'X-Requested-With': 'GB-Admin'}});
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || 'Không thực hiện được yêu cầu.');
        return result;
    }
    async function loadAccounts() {
        if (accountsBusy) return;
        const bank=activeBank,seq=++accountSequence;
        try {
            const result = await accountRequest('/api/admin/bank-accounts?bank='+encodeURIComponent(bank));
            if(seq!==accountSequence||bank!==activeBank)return;
            find('[data-bank-accounts]').innerHTML = result.accounts.length ? result.accounts.map(a => `<div class="bank-account-row" data-bank-row-code="${esc(a.bank)}">
                <div><strong>${esc(a.label)}${a.isDefault?' <span class="bank-default-badge">Mặc định gửi QR</span>':''}</strong><span>${esc(a.bankName||bankNames[a.bank]||a.bank)} ${esc(a.account)} · ${esc(stateLabels[a.state] || 'Chưa kết nối')}</span>
                <small>Đồng bộ: ${esc(dateTime(a.lastSuccess))}</small></div>
                <div class="bank-account-actions">
                ${['read_error','paused_after_errors','auth_required'].includes(a.state)?`<button type="button" data-bank-reconnect="${esc(a.id)}" data-bank-label="${esc(a.label)}" data-bank-code="${esc(a.bank)}">Đăng nhập lại</button>`:''}
                ${['awaiting_auth','auth_required'].includes(a.state)?`<button type="button" data-bank-auth="${esc(a.id)}" data-bank-label="${esc(a.label)}" data-bank-code="${esc(a.bank)}">Xác thực</button>`:''}
                ${!a.isDefault?`<button type="button" data-bank-default="${esc(a.id)}">Dùng để gửi QR</button>`:''}
                <button type="button" class="text-danger" data-bank-delete="${esc(a.id)}" data-bank-label="${esc(a.label)}">Xóa</button></div></div>`).join('')
                : '<p class="muted">Chưa có tài khoản ngân hàng này. Bấm Thêm tài khoản để bắt đầu.</p>';
        } catch (error) {accountMessage(error.message, true);}
    }
    accountForm.addEventListener('submit', async event => {
        event.preventDefault(); if (accountsBusy || !accountForm.reportValidity()) return;
        accountsBusy = true; const button = accountForm.querySelector('button[type="submit"]'); button.disabled = true;
        accountMessage('Đang lưu tài khoản…');
        try {
            await accountRequest('/api/admin/bank-accounts', {method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(accountForm)))});
            accountForm.reset();accountForm.elements.bank.value=activeBank; find('.bank-account-add').open = false;
            accountMessage('Đã thêm tài khoản. Bộ đọc sẽ thử kết nối trong ít phút.');
        } catch (error) {accountMessage(error.message, true);}
        finally {accountForm.elements.password.value = ''; button.disabled = false; accountsBusy = false;}
        await loadAccounts(); if (active) void load(true);
    });
    find('[data-bank-accounts]').addEventListener('click', async event => {
        const button = event.target.closest('[data-bank-delete]'); if (!button || accountsBusy) return;
        if (!window.confirm(`Xóa tài khoản ${button.dataset.bankLabel}? Bộ đọc sẽ ngừng theo dõi; lịch sử đã lưu vẫn được giữ.`)) return;
        accountsBusy = true; button.disabled = true;
        try {
            await accountRequest('/api/admin/bank-accounts/' + encodeURIComponent(button.dataset.bankDelete), {method: 'DELETE'});
            accountMessage('Đã xóa tài khoản. Lịch sử đã ghi nhận vẫn được giữ.');
        } catch (error) {accountMessage(error.message, true);}
        finally {accountsBusy = false; button.disabled = false;}
        await loadAccounts(); if (active) void load(true);
    });
    const authDialog=find('[data-bank-auth-modal]'),loginForm=find('[data-bank-login-form]'),verifyForm=find('[data-bank-verify-form]');
    let authAccount=null,authChallenge=null,authEpoch=0;
    async function pollAuth() {
        if(!authDialog.open||!authAccount)return;
        const id=authAccount,epoch=authEpoch;
        try {
            const result=await accountRequest('/api/admin/bank-accounts/'+encodeURIComponent(id)+'/auth');
            if(!authDialog.open||id!==authAccount||epoch!==authEpoch)return;
            const auth=result.auth;find('[data-bank-auth-message]').textContent=auth.message||'Đang xác thực…';
            if(authChallenge?.id!==auth.id)verifyForm.elements.value.value='';authChallenge=auth;
            verifyForm.hidden=!['captcha','otp'].includes(auth.kind);
            find('[data-bank-verify-label]').firstChild.textContent=auth.kind==='otp'?'OTP đăng nhập':'Ký tự trong ảnh';
            verifyForm.elements.value.inputMode=auth.kind==='otp'?'numeric':'text';
            const image=find('[data-bank-captcha]');image.hidden=!auth.image;
            if(auth.image&&/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(auth.image))image.src=auth.image;else image.removeAttribute('src');
        } catch(e){if(epoch===authEpoch)find('[data-bank-auth-message]').textContent=e.message;}
    }
    function openAuth(button) {
        authAccount=button.dataset.bankReconnect||button.dataset.bankAuth;authChallenge=null;authEpoch++;
        loginForm.reset();verifyForm.reset();verifyForm.hidden=true;
        find('[data-bank-auth-browser]').hidden=button.dataset.bankCode!=='vietcombank';
        find('[data-bank-auth-title]').textContent=button.dataset.bankLabel||'Đăng nhập ngân hàng';
        find('[data-bank-auth-message]').textContent='Đang kiểm tra kết nối…';authDialog.showModal();void pollAuth();
    }
    find('[data-bank-auth-close]').addEventListener('click',()=>authDialog.close());
    authDialog.addEventListener('close',()=>{authEpoch++;authAccount=null;authChallenge=null;loginForm.reset();verifyForm.reset();find('[data-bank-captcha]').removeAttribute('src');void loadAccounts();});
    loginForm.addEventListener('submit',async event=>{
        event.preventDefault();if(!authAccount||accountsBusy)return;
        const id=authAccount,epoch=authEpoch,values=Object.fromEntries(new FormData(loginForm));
        if(!values.browserId)delete values.browserId;
        accountsBusy=true;loginForm.querySelector('button').disabled=true;
        try{await accountRequest('/api/admin/bank-accounts/'+encodeURIComponent(id)+'/reconnect',{method:'POST',body:JSON.stringify(values)});
            if(epoch===authEpoch)find('[data-bank-auth-message]').textContent='Đã yêu cầu đăng nhập lại. Đợi ít giây để hiện bước xác thực nếu ngân hàng yêu cầu.';
        }catch(e){if(epoch===authEpoch)find('[data-bank-auth-message]').textContent=e.message;}
        finally{loginForm.elements.password.value='';loginForm.querySelector('button').disabled=false;accountsBusy=false;}
    });
    verifyForm.addEventListener('submit',async event=>{
        event.preventDefault();if(!authAccount||!authChallenge?.id||accountsBusy)return;
        const id=authAccount,epoch=authEpoch,value=verifyForm.elements.value.value.trim();if(!value)return;
        accountsBusy=true;verifyForm.querySelector('button').disabled=true;
        try{await accountRequest('/api/admin/bank-accounts/'+encodeURIComponent(id)+'/auth',{method:'POST',body:JSON.stringify({challengeId:authChallenge.id,value})});
            if(epoch===authEpoch)find('[data-bank-auth-message]').textContent='Đã gửi xác thực, đang chờ ngân hàng…';
        }catch(e){if(epoch===authEpoch)find('[data-bank-auth-message]').textContent=e.message;}
        finally{verifyForm.elements.value.value='';verifyForm.querySelector('button').disabled=false;accountsBusy=false;}
    });
    find('[data-bank-accounts]').addEventListener('click',async event=>{
        const login=event.target.closest('[data-bank-reconnect],[data-bank-auth]');if(login&&!accountsBusy){openAuth(login);return;}
        const button=event.target.closest('[data-bank-default]');if(!button||accountsBusy)return;
        accountsBusy=true;button.disabled=true;
        try{await accountRequest('/api/admin/bank-accounts/'+encodeURIComponent(button.dataset.bankDefault)+'/default',{method:'PUT',body:'{}'});accountMessage('Đã chọn làm tài khoản mặc định gửi QR. QR đã gửi trước đó giữ nguyên tài khoản nhận tiền.');}
        catch(e){accountMessage(e.message,true);}
        finally{accountsBusy=false;button.disabled=false;}await loadAccounts();
    });
    setInterval(()=>{if(authDialog.open&&!document.hidden)void pollAuth();},5000);
    function selectBank(bank) {
        if(!bankNames[bank]||accountsBusy)return;
        activeBank=bank;page=1;accountSequence++;
        panel.querySelectorAll('[data-bank-tab]').forEach(b=>{const on=b.dataset.bankTab===bank;b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;});
        panel.querySelectorAll('[data-bank-title]').forEach(el=>el.textContent=bankNames[bank]);
        accountForm.elements.bank.value=bank;accountForm.elements.browserId.value='';
        find('[data-vcb-browser]').hidden=bank!=='vietcombank';
        form.elements.account.value='';find('[data-bank-accounts]').textContent='Đang tải tài khoản…';
        void loadAccounts();if(active)void load();
    }
    panel.querySelectorAll('[data-bank-tab]').forEach(b=>{
        b.addEventListener('click',()=>selectBank(b.dataset.bankTab));
        b.addEventListener('keydown',event=>{const tabs=[...panel.querySelectorAll('[data-bank-tab]')];let index=tabs.indexOf(b);
            if(event.key==='ArrowRight')index=(index+1)%tabs.length;else if(event.key==='ArrowLeft')index=(index+tabs.length-1)%tabs.length;else return;
            event.preventDefault();tabs[index].focus();selectBank(tabs[index].dataset.bankTab);
        });
    });
    function activate(view) {active = view === 'bank'; if (active) {void loadAccounts(); void load();} else {sequence++; controller?.abort();}}
    root.addEventListener('admin-view-change', event => activate(event.detail.view));
    activate(root.querySelector('.sidebar .nav-item.active')?.dataset.view);
    setInterval(() => {if (active && !document.hidden) {void loadAccounts(); void load(true);}}, 30000);
    document.addEventListener('visibilitychange', () => {if (active && !document.hidden) {void loadAccounts(); void load(true);}});
})();
