  var qrAddressSequence = 0;
  var qrAddressRequest = null;
  function clearQRDeliveryAddress() {
    ++qrAddressSequence;
    var request = qrAddressRequest;
    qrAddressRequest = null;
    if (request) request.abort();
    var select = document.getElementById('diachilendonviettel');
    if (select) {
      select.innerHTML = '';
      select.disabled = true;
      select.onchange = null;
    }
  }
  function FillDiaChiLenDon(phone) {
    const select = document.getElementById('diachilendonviettel');
    if (!select) return;
    const ownerUserId = String(userid);
    const ownerPhone = String(phone || '').trim();
    if (!isValidVNCustomerPhone(ownerPhone)) {
      clearQRDeliveryAddress();
      return;
    }
    const sequence = ++qrAddressSequence;
    if (qrAddressRequest) qrAddressRequest.abort();
    select.disabled = true;
    select.innerHTML = '<option value="" disabled selected>Đang tải địa chỉ...</option>';
    function isCurrent() {
      return sequence === qrAddressSequence && select.isConnected &&
        document.getElementById('diachilendonviettel') === select && String(userid) === ownerUserId &&
        document.getElementById('phoneviettel')?.value.trim() === ownerPhone;
    }
    qrAddressRequest = $.ajax({
      url: "/getdiachilendon",
      method: "POST",
      data: { phone: ownerPhone, userid: ownerUserId },
      dataType: "JSON",
      success: function (data) {
        if (!isCurrent()) return;
        select.innerHTML = '';
        if (!Array.isArray(data?.data) || !data.data.length) {
          select.innerHTML = '<option value="" disabled selected>Chưa có địa chỉ lên đơn</option>';
          select.disabled = false;
          return;
        }
        select.disabled = false;

        for (var i = 0; i < data.data.length; i++) {
          var item = data.data[i];
          var opt = document.createElement('option');
          opt.value = item.id;
          opt.dataset.ownerUserId = ownerUserId;
          opt.dataset.ownerPhone = ownerPhone;
          opt.text = (item.jtready ? '✅ ' : '⚠️ ') + item.address;
          opt.dataset.xa = item.xa || '';
          opt.dataset.huyen = item.huyen || '';
          opt.dataset.tinh = item.tinh || '';
          opt.dataset.xajt = item.xajt || '';
          opt.dataset.huyenjt = item.huyenjt || '';
          opt.dataset.tinhjt = item.tinhjt || '';
          opt.dataset.address = item.address || '';
          opt.dataset.jtready = item.jtready ? '1' : '0';
          opt.dataset.dbid = item.id;
          select.appendChild(opt);
        }

        const autoCheck = (opt) => {
          if (opt && opt.dataset.jtready === '0' && !opt.disabled) {
            AutoValidateJT(opt);
          }
        };

        if (select.options.length > 0) {
          autoCheck(select.options[select.selectedIndex || 0]);
        }

        select.onchange = function () {
          autoCheck(this.options[this.selectedIndex]);
        };
      },
      error: function (_, status) {
        if (status === 'abort' || !isCurrent()) return;
        select.disabled = false;
        select.innerHTML = '<option value="" disabled selected>Lỗi tải địa chỉ, quét lại để thử</option>';
      }
    });
  }


