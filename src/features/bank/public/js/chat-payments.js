'use strict';
window.GBChatPayments = {
    setup({ modalEl, getConversation, onSent }) {
        const button = document.getElementById('btn-send-payment-qr');
        if (!button) return;
        const overlay = document.createElement('div');
        overlay.className = 'gb-payment-overlay d-none';
        overlay.innerHTML = `<section class="gb-payment-dialog" role="dialog" aria-modal="true" aria-labelledby="gb-payment-title">
  <form novalidate>
   <div class="d-flex align-items-center justify-content-between mb-3"><strong id="gb-payment-title">Gửi QR thanh toán</strong><button type="button" class="btn-close" data-payment-close aria-label="Đóng"></button></div>
   <div class="small mb-3" data-payment-customer></div>
   <label for="gb-payment-amount" class="form-label">Số tiền (đ)</label>
   <input id="gb-payment-amount" type="text" inputmode="numeric" autocomplete="off" class="form-control" placeholder="Ví dụ: 147.000" aria-describedby="gb-payment-feedback">
   <div class="small text-muted mt-2"><span data-payment-account></span><br>Nội dung chuyển khoản được tạo tự động.</div>
   <div id="gb-payment-feedback" class="small mt-3" role="status"></div>
   <div class="d-flex gap-2 justify-content-end mt-3"><button type="button" class="btn btn-outline-secondary" data-payment-close>Đóng</button><button type="submit" class="btn btn-primary" data-payment-submit><i class="bi bi-qr-code"></i> Gửi QR</button></div>
  </form></section>`;
        modalEl.querySelector('.modal-content').appendChild(overlay);
        const form = overlay.querySelector('form'),
            amount = overlay.querySelector('input'),
            feedback = overlay.querySelector('[role="status"]'),
            submit = overlay.querySelector('[data-payment-submit]');
        let target = null,
            attempt = null,
            busy = false,
            revision = 0,
            defaultAccount = null;
        const showText = (text, bad = false) => {
            feedback.textContent = text;
            feedback.classList.toggle('text-danger', bad);
            feedback.classList.toggle('text-success', !bad);
        };
        function close() {
            if (busy) return;
            overlay.classList.add('d-none');
            target = null;
            revision++;
            button.focus();
        }
        overlay.querySelectorAll('[data-payment-close]').forEach(b => b.addEventListener('click', close));
        overlay.addEventListener('click', e => {
            if (e.target === overlay) close();
        });
        overlay.addEventListener('keydown', e => {
            e.stopPropagation();
            if (e.key === 'Escape') {
                e.preventDefault();
                close();
            }
            if (e.key === 'Tab') {
                const focusable = [...overlay.querySelectorAll('input,button')].filter(el => !el.disabled),
                    index = focusable.indexOf(document.activeElement);
                if (e.shiftKey && index <= 0) {
                    e.preventDefault();
                    focusable.at(-1)?.focus();
                } else if (!e.shiftKey && index === focusable.length - 1) {
                    e.preventDefault();
                    focusable[0]?.focus();
                }
            }
        });
        button.addEventListener('click', async () => {
            if (busy) return;
            const current = getConversation();
            if (!current.customerId || !current.pageId) return;
            const same =
                attempt &&
                attempt.customerId === String(current.customerId) &&
                attempt.pageId === String(current.pageId);
            if (!same) {
                attempt = null;
                amount.value = '';
            }
            target = { customerId: String(current.customerId), pageId: String(current.pageId) };
            revision++;
            overlay.querySelector('[data-payment-customer]').textContent = current.customerName || 'Khách hàng';
            showText('Đang tải tài khoản nhận tiền…');
            overlay.classList.remove('d-none');
            submit.disabled = true;
            defaultAccount = null;
            const opening = revision;
            try {
                const response = await fetch('/api/payments/account', { cache: 'no-store' }),
                    data = await response.json();
                if (opening !== revision) return;
                if (!response.ok || !data.success) throw Error(data.error || 'Chưa tải được tài khoản nhận QR.');
                defaultAccount = attempt?.receiver || data.account;
                overlay.querySelector('[data-payment-account]').textContent =
                    defaultAccount.bankName + ' · ' + defaultAccount.accountNumber;
                submit.disabled = false;
                showText('');
                amount.focus();
            } catch (e) {
                if (opening === revision) showText(e.message, true);
            }
        });
        amount.addEventListener('input', () => {
            const raw = amount.value.replace(/[.\s]/g, '');
            if (/^\d+$/.test(raw)) amount.value = Number(raw).toLocaleString('vi-VN');
        });
        modalEl.addEventListener('hide.bs.modal', e => {
            if (busy) e.preventDefault();
        });
        modalEl.addEventListener('hidden.bs.modal', () => {
            overlay.classList.add('d-none');
            target = null;
            revision++;
        });
        form.addEventListener('submit', async e => {
            e.preventDefault();
            if (busy || !target || !defaultAccount) return;
            const current = getConversation();
            if (String(current.customerId) !== target.customerId || String(current.pageId) !== target.pageId) {
                close();
                return;
            }
            const raw = amount.value.replace(/[.\s]/g, ''),
                value = /^[0-9]+$/.test(raw) ? Number(raw) : NaN;
            if (!Number.isSafeInteger(value) || value <= 0 || value > 999999999999) {
                showText('Nhập số tiền hợp lệ lớn hơn 0.', true);
                amount.focus();
                return;
            }
            if (
                !attempt ||
                attempt.customerId !== target.customerId ||
                attempt.pageId !== target.pageId ||
                attempt.amount !== value
            )
                attempt = {
                    ...target,
                    amount: value,
                    receiver: { ...defaultAccount },
                    defaultAccountId: defaultAccount.id,
                    clientKey: crypto.randomUUID()
                };
            const sending = attempt,
                version = revision;
            busy = true;
            submit.disabled = true;
            amount.disabled = true;
            overlay.querySelectorAll('[data-payment-close]').forEach(b => (b.disabled = true));
            showText('Đang tạo và gửi QR…');
            try {
                const response = await fetch('/api/payments/send-qr', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'GB-Chat' },
                    body: JSON.stringify(sending)
                });
                const data = await response.json();
                if (version !== revision) return;
                if (data.success) {
                    showText(
                        `Đã gửi QR ${value.toLocaleString('vi-VN')} đ · Mã ${data.request.code}. Đang chờ khách thanh toán.`
                    );
                    attempt = null;
                    amount.value = '';
                    submit.textContent = 'Gửi QR khác';
                    onSent?.(sending);
                } else {
                    if (response.status === 409) attempt = null;
                    showText(data.error || 'Chưa gửi được QR, bấm lại để thử với cùng mã.', true);
                }
            } catch (_) {
                if (version === revision)
                    showText('Kết nối bị gián đoạn. Bấm lại để kiểm tra/gửi tiếp cùng yêu cầu.', true);
            } finally {
                busy = false;
                submit.disabled = false;
                amount.disabled = false;
                overlay.querySelectorAll('[data-payment-close]').forEach(b => (b.disabled = false));
            }
        });
    }
};
