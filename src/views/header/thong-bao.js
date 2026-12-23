  function gbEscapeText(value) { const e = document.createElement('span'); e.textContent = value == null ? '' : String(value); return e.innerHTML; }
  const socket = io();
  var lockToast = 0;

  var alertModalQueue = [];
  var alertModalShowing = false;

  function EnsureAlertModal() {
    if (document.getElementById('modalalertx')) return;
    document.body.insertAdjacentHTML('beforeend',
      `<div class="modal fade" tabindex="-1" id="modalalertx" aria-hidden="true">
    <div class="modal-dialog modal-sm modal-dialog-centered">
      <div class="modal-content rounded-4 shadow">
        <div class="modal-body text-center p-4">
          <div id="alertx_icon" class="mb-2" style="font-size:2.6rem;line-height:1;"></div>
          <h5 id="alertx_title" class="fw-bold mb-2"></h5>
          <div id="alertx_msg" class="mb-3" style="white-space:pre-line;word-break:break-word;"></div>
          <button type="button" class="btn btn-primary px-4" id="alertx_ok" data-bs-dismiss="modal">OK</button>
        </div>
      </div>
    </div>
  </div>`);
    var el = $('#modalalertx');
    el.on('shown.bs.modal', function () {
      document.getElementById('alertx_ok').focus();
    });
    el.on('hidden.bs.modal', function () {
      alertModalShowing = false;
      if ($('.modal.show').length) {
        document.body.classList.add('modal-open');
      }
      if (alertModalQueue.length) {
        var n = alertModalQueue.shift();
        ShowAlertModal(n.message, n.type);
      }
    });
  }

  function ShowAlertModal(message, type) {
    message = (message === undefined || message === null) ? '' : String(message);
    if (alertModalShowing) {
      alertModalQueue.push({ message: message, type: type });
      return;
    }
    if (!type) {
      if (message.indexOf('✅') === 0) type = 'success';
      else if (message.indexOf('❌') === 0 || /^lỗi/i.test(message)) type = 'danger';
      else type = 'warning';
    }
    message = message.replace(/^(✅|❌)\s*/, '');
    var cfg = {
      success: { icon: '✅', title: 'Thành công' },
      danger: { icon: '❌', title: 'Lỗi' },
      warning: { icon: '⚠️', title: 'Thông báo' },
      info: { icon: 'ℹ️', title: 'Thông báo' }
    }[type] || { icon: '⚠️', title: 'Thông báo' };
    EnsureAlertModal();
    document.getElementById('alertx_icon').textContent = cfg.icon;
    document.getElementById('alertx_title').textContent = cfg.title;
    document.getElementById('alertx_msg').textContent = message;
    alertModalShowing = true;
    $('#modalalertx').modal('show');
  }
