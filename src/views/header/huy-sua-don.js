  function ShowImportant(title, note) {
    document.getElementById("notetoshow").insertAdjacentHTML("afterend",
      `<div class="modal" tabindex="-1" role="dialog" id="modalimp">
    <div class="modal-dialog" role="document">
      <div class="modal-content rounded-4 shadow">
        <div class="modal-header p-5 pb-4 border-bottom-0">
          <h3 class="fw-bold mb-0">${title}</h3>
          <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
        </div>
  
        <div class="modal-body p-5 pt-0">
            <strong><div class="text1">${note}</div></strong>
        </div>
      </div>
    </div>
  </div>`);
    if ($('#modalimp').hasClass('show')) {
      console.log('Duplicated.');
    } else {
      $('#modalimp').modal('show');
    }

    $('#modalimp').on('hidden.bs.modal', function () {
      var div = document.getElementById('modalimp');
      div.remove();
    });
  }

  function CancelViettelOrder(mavandon) {
    $.ajax({
      url: "/huydonviettel",
      method: "POST",
      data: { realorderid: mavandon, xoa: 0 },
      dataType: "JSON",
      success: function (data) {
        ShowCenterToast('success', (data.message || 'Đã xử lý') + ': ' + mavandon, 3000);
      },
      error: function (xhr) {
        var msg = (xhr.responseJSON && xhr.responseJSON.message) || 'Không thể hủy đơn, thử lại sau.';
        ShowCenterToast('danger', msg + ': ' + mavandon, 3500);
      }
    });
  }

  function CancelJTOrder(mavandon) {
    $.ajax({
      url: '/cancelorderjt',
      method: 'POST',
      data: { orderid: mavandon },
      dataType: 'JSON',
      success: function (data) {
        const message = data.message || 'J&T chưa xác nhận hủy đơn';
        ShowCenterToast(data.success ? 'success' : 'danger', gbEscapeText(mavandon + ' · ' + message), 5000);
      },
      error: function (xhr) {
        const message = xhr.responseJSON?.message || 'Chưa nhận được phản hồi hủy đơn từ GB.';
        ShowCenterToast('danger', gbEscapeText(mavandon + ' · ' + message), 5000);
      }
    });
  }

  // type: 1-Duyệt đơn hàng, 2-Duyệt hoàn, 3-Phát tiếp
  function CapNhatDonViettel(mavandon, type, label) {
    document.getElementById("notetoshow").insertAdjacentHTML("afterend",
      `<div class="modal fade" tabindex="-1" role="dialog" id="modalviettelnote">
    <div class="modal-dialog modal-dialog-centered" role="document">
    <div class="modal-content rounded-4 shadow">
    <div class="modal-header p-4 pb-2 border-bottom-0">
      <h5 class="fw-bold mb-0">Ghi chú cho "${label}"</h5>
      <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
    </div>
    <div class="modal-body p-4 pt-0">
      <textarea class="form-control" id="viettelnotetext" rows="3" maxlength="150" placeholder="Không bắt buộc"></textarea>
      <div class="text-end mt-3">
        <button type="button" class="btn btn-light me-2" data-bs-dismiss="modal">Hủy</button>
        <button type="button" class="btn btn-primary" onclick="ConfirmCapNhatDonViettel('${mavandon}', ${type}, '${label}')">Xác nhận</button>
      </div>
    </div>
    </div>
    </div>
  </div>`);
    $('#modalviettelnote').modal('show');
    $('#modalviettelnote').on('hidden.bs.modal', function () {
      var div = document.getElementById('modalviettelnote');
      if (div) div.remove();
    });
  }

  function ConfirmCapNhatDonViettel(mavandon, type, label) {
    var note = document.getElementById('viettelnotetext').value.trim();
    $('#modalviettelnote').modal('hide');

    $.ajax({
      url: "/capnhatdonviettel",
      method: "POST",
      data: { realorderid: mavandon, type: type, note: note },
      dataType: "JSON",
      success: function (data) {
        ShowCenterToast('success', (data.message || 'Đã xử lý') + ': ' + mavandon, 3000);
      },
      error: function (xhr) {
        var msg = (xhr.responseJSON && xhr.responseJSON.message) || ('Không thể ' + label + ', thử lại sau.');
        ShowCenterToast('danger', msg + ': ' + mavandon, 3500);
      }
    });
  }

