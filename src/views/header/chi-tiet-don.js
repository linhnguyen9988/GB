  function ChotEntries(row) {
    var out = [];
    if (!row || row.gia === '' || row.gia == null) return out;
    var sl1 = parseInt(row.slchot, 10);
    out.push({ gia: row.gia, sl: sl1 > 0 ? sl1 : 0 });
    if (row.gia2 !== '' && row.gia2 != null) {
      var sl2 = parseInt(row.slchot2, 10);
      out.push({ gia: row.gia2, sl: sl2 > 0 ? sl2 : 1 });
    }
    return out;
  }

  function countChotItems(rows) {
    var total = 0;
    for (var i = 0; i < rows.length; i++) {
      var e = ChotEntries(rows[i]);
      for (var k = 0; k < e.length; k++) total += e[k].sl;
    }
    return total;
  }

  function LoadChotForOrder(userid, valueEl) {
    if (!valueEl) return;
    if (!userid) { valueEl.textContent = '—'; return; }
    var sel = document.getElementById('soluonglive');
    var sllive = sel && sel.value ? sel.value : '1';
    $.ajax({
      url: "/getcommentchot",
      method: "POST",
      dataType: "JSON",
      data: { userid: userid, sllive: sllive },
      success: function (chot) {
        if (!document.body.contains(valueEl)) return;
        if (!chot || !Array.isArray(chot.data)) { valueEl.textContent = 'Không lấy được'; return; }
        if (chot.data.length === 0) { valueEl.textContent = 'Không có comment nào'; return; }
        var extra = Number(sllive) > 1 ? ` <span class="text-muted small">(${Number(sllive)} live gần nhất)</span>` : '';
        var soChot = countChotItems(chot.data);
        valueEl.innerHTML = `<strong>${soChot}</strong> vải${extra}`;
        var box = valueEl.closest('.order-detail-item');
        if (box) box.classList.toggle('order-detail-chot-ok', soChot > 0);
      },
      error: function () {
        if (document.body.contains(valueEl)) valueEl.textContent = 'Không lấy được';
      }
    });
  }

  function DetailDonHang(realorderid, onDone) {
    let motphan = '';
    if (realorderid.includes('1P1')) {
      realorderid = realorderid.replace('1P1', '');
      motphan = '(Hoàn 1 phần)';
    }
    $.ajax({
      url: "/detaildonhang",
      method: "POST",
      data: { realorderid: realorderid },
      dataType: "JSON",
      success: function (data) {
        if (!data || !data.data || !data.data[0]) {
          $('#qrresult').empty().append(
            `<div class="qr-notfound-box text-center p-3">
              <div class="text-muted mb-2"><i class="bi bi-exclamation-circle"></i> Không tìm thấy đơn hàng ứng với mã QR này.</div>
            </div>`
          );
          if (typeof onDone === 'function') onDone();
          return;
        }
        var d = data.data[0];
        var status = d.statuscode;
        var badge = GBOrderStatus.get(d.provider, status, d.statustext);
        var button = '';
        const isJT = d.provider === 'J&T';
        const issue = getJTOrderIssue(d);
        const isViettel = !d.provider || d.provider === 'Viettel';

        if (isViettel && Number(status) === 505) {
          button += `<button type="button" class="btn btn-outline-success" onclick="CapNhatDonViettel('${realorderid}', 3, 'phát tiếp')" data-bs-dismiss="modal"><i class="bi bi-arrow-repeat"></i> Phát tiếp</button>`;
          button += `<button type="button" class="btn btn-outline-danger" onclick="CapNhatDonViettel('${realorderid}', 2, 'duyệt hoàn')" data-bs-dismiss="modal"><i class="bi bi-box-arrow-in-left"></i> Duyệt hoàn</button>`;
        }

        if (/^[A-Za-z0-9_-]{1,45}$/.test(realorderid) && (isJT || isViettel) && status < 105) {
          const cancel = isJT ? 'CancelJTOrder' : 'CancelViettelOrder';
          button += `<button type="button" class="btn btn-outline-danger" onclick="${cancel}('${realorderid}')" data-bs-dismiss="modal"><i class="bi bi-x-circle"></i> Hủy đơn</button>`;
        }

        var noEditStatuses = [101, 107, 201, 503, 510, 501, 504, 502, 515, 551];
        if (d.provider === 'Viettel' && !motphan && !noEditStatuses.includes(Number(status))) {
          button += `<button type="button" class="btn btn-outline-secondary" onclick="OpenEditViettelOrder('${realorderid}')" data-bs-dismiss="modal"><i class="bi bi-pencil-square"></i> Sửa đơn</button>`;
        }

        var partialApproveStatuses = [202, 500, 505, 506, 507, 508, 509, 550];
        if (isViettel && partialApproveStatuses.includes(Number(status))) {
          button += `<button type="button" class="btn btn-outline-primary" onclick="CapNhatDonViettel('${realorderid}', 1, 'duyệt 1 phần')" data-bs-dismiss="modal"><i class="bi bi-check2-circle"></i> Duyệt 1 phần</button>`;
        }
        document.getElementById("notetoshow").insertAdjacentHTML("afterend",
          `<div class="modal fade" tabindex="-1" role="dialog" id="modaldetail">
    <div class="modal-dialog modal-dialog-centered" role="document">
      <div class="modal-content order-detail-card">
        <div class="modal-header order-detail-head">
          <div class="d-flex align-items-center gap-2">
            <img src="/images/ava/${d.userid}.jpg" class="order-detail-avatar" onerror="this.src='/images/ava/default.jpg'">
            <div>
              <div class="order-detail-name">${d.name}</div>
              <a href="tel:${d.phone}" class="order-detail-phone"><i class="bi bi-telephone-fill"></i> ${d.phone}</a>
            </div>
          </div>
          <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
        </div>

        <div class="modal-body order-detail-body">
          <div class="order-detail-row order-detail-id">
            <span class="order-detail-code" onclick="copyOrderNumber(this)"><i class="bi bi-upc"></i> ${d.realorderid}</span><span class="order-creator ms-2">${gbEscapeText(d.created_by_username || "Chưa ghi nhận")}</span>
            ${(!motphan && canRefreshOrderStatus(d)) ? `<button type="button" class="order-refresh-btn" title="Cập nhật trạng thái từ ${d.provider === 'J&T' ? 'J&T' : 'Viettel'}" onclick="RefreshStatusInDetail(this, '${d.realorderid}', '${d.provider || ''}')"><i class="bi bi-arrow-clockwise"></i></button>` : ''}
            ${motphan ? `<span class="badge bg-secondary">${motphan}</span>` : ''}
            <span class="badge gb-order-status text-bg-${badge.color} order-detail-status">${gbEscapeText(badge.label)}</span>
          </div>
          <div class="small text-warning-emphasis mb-2 order-detail-issue" ${issue ? '' : 'hidden'}>${gbEscapeText(issue)}</div>

          <div class="order-detail-grid">
            <div class="order-detail-item order-detail-item-wide">
              <i class="bi bi-tag-fill"></i>
              <div class="flex-grow-1" data-order-customer-label></div>
            </div>
            <div class="order-detail-item order-detail-item-wide">
              <i class="bi bi-cash-stack"></i>
              <div class="order-detail-financial w-100">${GBOrderFinancialView.render(d, d.financial_history || [])}${d.financial_history_error ? '<p class="text-danger small">Không tải được lịch sử thay đổi.</p>' : ''}</div>
            </div>
            <div class="order-detail-item">
              <i class="bi bi-aspect-ratio"></i>
              <div><span class="order-detail-label">Khối lượng</span><span class="order-detail-value order-detail-weight">${formatOrderDetailWeight(d)}</span></div>
            </div>
            <div class="order-detail-item order-detail-item-wide">
              <i class="bi bi-chat-dots"></i>
              <div><span class="order-detail-label">Chốt trên live</span><span class="order-detail-value detail-chot-value"><span class="spinner-border spinner-border-sm"></span></span></div>
            </div>
            <div class="order-detail-item order-detail-item-wide">
              <i class="bi bi-calendar-date"></i>
              <div><span class="order-detail-label">Ngày lên đơn</span><span class="order-detail-value">${d.date}</span></div>
            </div>
            ${d.diachi ? `<div class="order-detail-item order-detail-item-wide">
              <i class="bi bi-geo-alt-fill"></i>
              <div><span class="order-detail-label">Địa chỉ</span><span class="order-detail-value">${d.diachi}</span></div>
            </div>` : ''}
          </div>
        </div>

        <div class="modal-footer order-detail-foot">
          <button class="open-message-modal btn btn-outline-primary" data-customer-id="${d.userid}" data-customer-name="${d.name}" data-sender-page-id="${d.pageid}" data-bs-dismiss="modal"><i class="bi bi-send-fill"></i> Tin nhắn</button>
          <button type="button" class="btn btn-outline-primary" onclick="OrderJourney('${d.realorderid}','${d.name}','${d.userid}','${d.phone}')" data-bs-dismiss="modal"><i class="bi bi-truck"></i> Hành trình</button>
          <button type="button" class="btn btn-outline-primary" onclick="TuDocFileVaIn('${d.realorderid}')"><i class="bi bi-printer"></i> In lại</button>
          ${button}
        </div>
      </div>
    </div>
  </div>`);
        var detailModalEl = document.getElementById('notetoshow').nextElementSibling;
        GBOrderCustomerLabel.mount(detailModalEl && detailModalEl.querySelector('[data-order-customer-label]'), { customerId: d.customer_id, label: d.customer_label });
        LoadChotForOrder(d.userid, detailModalEl && detailModalEl.querySelector('.detail-chot-value'));
        if ($('#modaldetail').hasClass('show')) {
          console.log('Duplicated.');
        } else {
          $('#modaldetail').modal('show');
        }
        $('#modaldetail').on('hidden.bs.modal', function () {
          var div = document.getElementById('modaldetail');
          div.remove();
          if (typeof onDone === 'function') onDone();
        });
      },
      error: function () {
        $('#qrresult').empty().append(
          `<div class="qr-notfound-box text-center p-3">
            <div class="text-muted mb-2"><i class="bi bi-exclamation-circle"></i> Lỗi tra cứu đơn hàng, vui lòng thử lại.</div>
          </div>`
        );
        if (typeof onDone === 'function') onDone();
      }
    })

  }

  function copyOrderNumber(element) {
    const orderNumber = element.innerText.trim();
    const toast = document.getElementById('copy-toast');

    if (!orderNumber || orderNumber === '...') return;

    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(orderNumber).then(() => showSuccess(element, toast));
    } else {
      const textArea = document.createElement("textarea");
      textArea.value = orderNumber;
      document.body.appendChild(textArea);
      textArea.select();
      try {
        document.execCommand('copy');
        showSuccess(element, toast);
      } catch (err) {
        ShowAlertModal('Lỗi: Trình duyệt không hỗ trợ copy');
      }
      document.body.removeChild(textArea);
    }
  }

  function showSuccess(element, toast) {
    const originalColor = element.style.color;
    const originalBorder = element.style.borderColor;
    element.style.color = "#28a745";
    element.style.borderColor = "#28a745";

    setTimeout(() => {
      element.style.color = "";
      element.style.borderColor = "";
      element.style.fontWeight = "";
    }, 1500);
  }

  function handleCheckDonHang2() {
    const orderNum = document.getElementById("userorder").value;
    const name = fbnamex;
    const uId = userid;
    const phone = phonex;

    OrderJourney(orderNum, name, uId, phone);
  }

