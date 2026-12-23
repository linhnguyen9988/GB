  let currentTrackingOrderNumber = '';

  function OrderJourney(orderNumber, customerName, userId, customerPhone) {
    if (!orderNumber || orderNumber === 'undefined') {
      ShowAlertModal("Mã vận đơn không hợp lệ!");
      return;
    }

    currentTrackingOrderNumber = orderNumber;

    document.getElementById('header-order-number').innerText = orderNumber;
    document.getElementById('header-order-weight').textContent = '—';
    document.getElementById('header-order-issue').hidden = true;
    document.getElementById('header-customer-name').innerText = customerName || 'Khách hàng';

    const avatarImg = document.getElementById('header-customer-avatar');
    avatarImg.src = userId ? `/images/ava/${userId}.jpg` : '/images/ava/default.jpg';

    document.getElementById('header-customer-phone').innerText = customerPhone || '---';
    const phoneLink = document.getElementById('header-customer-phone-link');
    if (customerPhone) {
      phoneLink.href = `tel:${customerPhone}`;
      phoneLink.style.pointerEvents = "auto";
    } else {
      phoneLink.href = "#";
      phoneLink.style.pointerEvents = "none";
    }

    document.getElementById('tab-journey-btn').classList.add('active');
    document.getElementById('tab-calllog-btn').classList.remove('active');

    $('#trackingModal').modal('show');

    setupTrackingRefreshButton(orderNumber);
    loadOrderJourney(orderNumber);
  }

  function switchTrackingTab(tab) {
    document.getElementById('tab-journey-btn').classList.toggle('active', tab === 'journey');
    document.getElementById('tab-calllog-btn').classList.toggle('active', tab === 'calllog');

    if (!currentTrackingOrderNumber) return;

    if (tab === 'journey') {
      loadOrderJourney(currentTrackingOrderNumber);
    } else {
      loadOrderCallLog(currentTrackingOrderNumber);
    }
  }

  function loadOrderJourney(orderNumber) {
    const content = document.getElementById('modal-tracking-content');
    content.innerHTML = '<div class="text-center p-4"><i class="fa fa-spinner fa-spin"></i> Đang tải hành trình...</div>';

    fetch(`/api/orders/logs/${orderNumber}`)
      .then(response => {
        if (!response.ok) throw new Error('Không thể kết nối API');
        return response.json();
      })
      .then(res => {
        const logs = Array.isArray(res) ? res : (res.data || []);
        if (logs.length > 0) {
          let html = '';
          logs.forEach((log) => {
            const formattedCOD = new Intl.NumberFormat('vi-VN').format(log.money_collection || 0) + ' ₫';
            const status = GBOrderStatus.get(log.provider, log.status_code, log.status_name);
            const phone = log.employee_phone || '';
            const picsHtml = GBPodViewer.thumbnails(log.sigpic, log.pod_images);

            html += `
                    <div class="tracking-card">
                        <span class="card-status badge gb-order-status text-bg-${status.color}">${gbEscapeText(status.label)}</span>
                        - <span class="card-time">${log.status_date_raw || ''}</span>
                        <div class="card-location">📍 ${log.location || 'Đang cập nhật...'}</div>
                        ${log.employee_name ? `<a href="tel:${phone}" class="shipper-tag"><b>${log.employee_name}</b>&nbsp;${phone ? '- ' + phone : ''}</a>` : ''}
                        <div style="font-size: 0.8rem; color: #28a745; margin-top: 5px; font-weight: 600;">💰 COD: ${formattedCOD}</div>
                        ${log.note ? `<div class="text-muted mt-1" style="font-size:0.8rem">📝 ${gbEscapeText(log.note)}</div>` : ''}
                        ${picsHtml}
                    </div>`;
          });
          content.innerHTML = html;
        } else {
          content.innerHTML = `
                    <div class="text-center p-4">
                        <img src="https://cdn-icons-png.flaticon.com/512/4076/4076432.png" style="width: 80px; opacity: 0.5">
                        <p class="mt-3 text-muted">Đơn hàng này chưa có hành trình chi tiết.</p>
                    </div>`;
        }
      })
      .catch(err => {
        content.innerHTML = `<div class="alert alert-danger">Lỗi: ${err.message}</div>`;
      });
  }

  function loadOrderCallLog(orderNumber) {
    const content = document.getElementById('modal-tracking-content');
    content.innerHTML = '<div class="text-center p-4"><i class="fa fa-spinner fa-spin"></i> Đang tải lịch sử cuộc gọi...</div>';

    fetch(`/api/orders/call-log/${orderNumber}`)
      .then(response => {
        if (!response.ok) return response.json().then(e => { throw new Error(e.error || 'Không thể kết nối API'); });
        return response.json();
      })
      .then(res => {
        const logs = Array.isArray(res) ? res : (res.data || []);
        if (logs.length > 0) {
          let html = '';
          logs.forEach((log) => {
            const isSuccess = (log.CALL_STATUS || '').includes('Thành công');
            const durationSec = Math.round((log.CALL_DURATION || 0) / 1000);
            const phone = log.EMPLOYEE_TELEPHONE || '';

            html += `
                    <div class="tracking-card">
                        <span class="card-status" style="color:${isSuccess ? '#28a745' : '#dc3545'}"><i class="bi bi-telephone${isSuccess ? '-inbound' : '-x'}"></i> ${log.CALL_STATUS || ''}</span>
                        - <span class="card-time">${log.CALL_TIME || ''}</span>
                        <div class="card-location">⏱️ ${isSuccess ? 'Thời lượng' : 'Đổ chuông'}: ${durationSec}s</div>
                        ${log.EMPLOYEE_FULLNAME ? `<a href="tel:${phone}" class="shipper-tag"><b>${log.EMPLOYEE_FULLNAME}</b>&nbsp;${phone ? '- ' + phone : ''}</a>` : ''}
                    </div>`;
          });
          content.innerHTML = html;
        } else {
          content.innerHTML = `
                    <div class="text-center p-4">
                        <img src="https://cdn-icons-png.flaticon.com/512/4076/4076432.png" style="width: 80px; opacity: 0.5">
                        <p class="mt-3 text-muted">Đơn hàng này chưa có cuộc gọi nào.</p>
                    </div>`;
        }
      })
      .catch(err => {
        content.innerHTML = `<div class="alert alert-danger">Lỗi: ${err.message}</div>`;
      });
  }

  function on() {
    document.getElementById("overlayx").style.display = "block";
    setTimeout(function () {
      document.getElementById("overlayx").style.display = "none";
    }, 2000);
  }
