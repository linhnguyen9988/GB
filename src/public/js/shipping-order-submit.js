'use strict';

function confirmCustomerOrderProblems(review) {
    const text = ['Khách đang có đơn có vấn đề: ' + (review.customerName || ''),
        ...(review.problems || []).map(p => [p.carrier + ' · ' + p.billCode, 'Vấn đề: ' + p.status,
            p.issue ? 'Lý do: ' + p.issue : '', ...(p.notes || []).map(n => 'Ghi chú: ' + n)].filter(Boolean).join('\n')),
        'Bạn xác nhận tiếp tục lên đơn mới?'].join('\n\n');
    if (typeof HTMLDialogElement === 'undefined') return Promise.resolve(window.confirm(text));
    if (!document.getElementById('gb-order-problem-style')) {
        const style = document.createElement('style'); style.id = 'gb-order-problem-style';
        style.textContent = `.gb-order-problem{box-sizing:border-box;width:min(560px,calc(100vw - 28px));max-height:85dvh;padding:22px;border:1px solid #d9dee5;border-radius:16px;background:#fff;color:#20242b;box-shadow:0 16px 60px #0005}.gb-order-problem::backdrop{background:#0008}.gb-order-problem h3{font-size:20px;margin:0 0 10px}.gb-order-problem-list{max-height:50dvh;overflow:auto;margin:14px 0}.gb-order-problem article{border:1px solid #e5ba62;border-left:4px solid #e0a021;background:#fff8e9;border-radius:8px;padding:12px;margin-bottom:10px;overflow-wrap:anywhere}.gb-order-problem article div{margin-top:5px;white-space:pre-wrap}.gb-order-problem-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:16px}.gb-order-problem button{min-height:40px}.dark-mode .gb-order-problem,[data-bs-theme=dark] .gb-order-problem{background:#242730;color:#f1f3f5;border-color:#505460}.dark-mode .gb-order-problem article,[data-bs-theme=dark] .gb-order-problem article{background:#3b3223;border-color:#9c7a3a}`;
        document.head.appendChild(style);
    }
    return new Promise(resolve => {
        const dialog = document.createElement('dialog'); dialog.className = 'gb-order-problem';
        const title = document.createElement('h3'); title.textContent = 'Khách đang có đơn có vấn đề';
        title.id = 'gb-order-problem-title'; dialog.setAttribute('aria-labelledby', title.id);
        const customer = document.createElement('div'); customer.textContent = review.customerName || 'Khách hàng';
        const list = document.createElement('div'); list.className = 'gb-order-problem-list';
        for (const p of review.problems || []) {
            const article = document.createElement('article'), code = document.createElement('strong');
            code.textContent = p.carrier + ' · ' + p.billCode; article.appendChild(code);
            for (const text of ['Vấn đề: ' + p.status, p.issue ? 'Lý do: ' + p.issue : '', ...(p.notes || []).map(n => 'Ghi chú: ' + n)].filter(Boolean)) {
                const line = document.createElement('div'); line.textContent = text; article.appendChild(line);
            }
            list.appendChild(article);
        }
        const question = document.createElement('div'); question.textContent = 'Bạn có muốn tiếp tục lên đơn mới cho khách này?';
        const actions = document.createElement('div'); actions.className = 'gb-order-problem-actions';
        const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'btn btn-outline-secondary'; cancel.textContent = 'Hủy'; cancel.autofocus = true;
        const confirm = document.createElement('button'); confirm.type = 'button'; confirm.className = 'btn btn-warning'; confirm.textContent = 'Xác nhận lên đơn';
        let accepted = false;
        cancel.onclick = () => dialog.close(); confirm.onclick = () => {accepted = true; dialog.close();};
        dialog.addEventListener('click', e => {if (e.target === dialog) {const r = dialog.getBoundingClientRect();if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();}});
        dialog.addEventListener('close', () => {dialog.remove(); resolve(accepted);}, {once:true});
        actions.append(cancel, confirm); dialog.append(title, customer, list, question, actions);
        (document.querySelector('.modal.show .modal-content') || document.body).appendChild(dialog);
        dialog.showModal();
    });
}

function submitShippingOrder(carrier, { button, payload, onCreated, successMessage }) {
    if (button?.disabled) return;
    const jt = carrier === 'jt', name = jt ? 'J&T' : 'Viettel', deferred = $.Deferred();
    if (button) button.disabled = true;
    const finish = result => {if (button) button.disabled = false;deferred.resolve(result);};
    async function reviewAndRetry(data) {
        try {
            if (!await confirmCustomerOrderProblems(data)) {finish({cancelled:true});return;}
            send({...payload,problemConfirmationToken:data.problemConfirmationToken});
        } catch (_) {
            ShowCenterToast('danger', 'Chưa xác nhận được yêu cầu lên đơn. Vui lòng thử lại.', 5000);finish({success:false});
        }
    }
    function send(body) {
        $.ajax({url:jt ? '/pushorderjtex' : '/createorderviettel',method:'POST',dataType:'json',
            ...(jt ? {contentType:'application/json',data:JSON.stringify(body)} : {data:body})
        }).done(data => {
            if (data.requiresProblemConfirmation) {void reviewAndRetry(data);return;}
            const created = jt ? data.success : Boolean(data.realorderid);
            finish(data);
            if (!created) {
                const reason = jt ? data.message || 'Không tạo được đơn J&T.' : data.error || 'GB chưa xác nhận được đơn Viettel.';
                ShowCenterToast(data.order_created ? 'warning' : 'danger', gbEscapeText(reason), 5000);return;
            }
            onCreated();
            const code = jt ? data.order_code : data.realorderid;
            const printFailed = jt ? data.printDispatched === false : !data.printed;
            if (printFailed) {
                const reason = data.printMessage || 'Chưa gửi được lệnh in.';
                ShowCenterToast('warning', gbEscapeText(`Đã lên đơn ${name} ${code}. ${reason} Bạn có thể in lại từ danh sách đơn.`), 5000);return;
            }
            const message = successMessage ? successMessage(code) : `Đã lên đơn ${name} ${code}`;
            ShowCenterToast('success', gbEscapeText(message), successMessage ? 4000 : 5000);
        }).fail(xhr => {
            if (xhr.responseJSON?.requiresProblemConfirmation) {void reviewAndRetry(xhr.responseJSON);return;}
            const error = jt ? xhr.responseJSON?.message : xhr.responseJSON?.error;
            ShowCenterToast('danger', gbEscapeText(error || `Không nhận được phản hồi. Kiểm tra đơn ${name} trước khi gửi lại.`), 5000);
            finish({success:false});
        });
    }
    send(payload);return deferred.promise();
}
