  function UpdateAddress(userid) {
    $.ajax({
      url: "/updateaddress",
      method: "POST",
      data: { userid: userid, address: document.getElementById("diachimodal").value },
      dataType: "JSON",
      success: function (data) { }
    })
  }
  function UpdateAddress2(userid) {
    var diachi = document.getElementById("diachiviettel");
    var add = document.getElementById("diachilendonviettel");
    if (add.length > 0) {
      if (add.selectedIndex != null) {
        var address = add.options[add.selectedIndex].text;
        if (diachi.value.length == 0 && address.length > 0) {
          diachi.value = address.replace("✅ ", "");
        }
      }
    }
    $.ajax({
      url: "/updateaddress2",
      method: "POST",
      data: { userid: userid, address: diachi.value },
      dataType: "JSON",
      success: function (data) { }
    })
  }
  function isValidVNCustomerPhone(value) {
    var phone = String(value == null ? '' : value).trim();
    return /^(?:03[2-9]|05[25689]|07[06789]|08[1-9]|09[0-46-9])[0-9]{7}$/.test(phone) || /^02[0-9]{9}$/.test(phone);
  }

  function updateQRPhoneState() {
    var input = document.getElementById('phoneviettel');
    if (!input) return false;
    var phone = input.value.trim();
    var valid = isValidVNCustomerPhone(phone);
    var badge = document.getElementById('qr-phone-warning');
    if (badge) {
      badge.classList.toggle('d-none', valid);
      badge.textContent = phone ? 'SĐT chưa đúng: di động 10 số theo đầu số VN; số bàn 11 số, bắt đầu 02.' : 'Khách chưa có số điện thoại.';
    }
    input.setAttribute('aria-invalid', String(!valid));
    var call = document.getElementById('qr-customer-call');
    if (call) {
      if (valid) call.setAttribute('href', 'tel:' + phone);
      else call.removeAttribute('href');
      call.setAttribute('aria-disabled', String(!valid));
      call.classList.toggle('disabled', !valid);
      call.tabIndex = valid ? 0 : -1;
      call.title = valid ? 'Gọi ' + phone : 'Nhập số điện thoại hợp lệ để gọi';
    }
    if (!valid) clearQRDeliveryAddress();
    return valid;
  }

  function OnUpdatePhone(userid) {
    var input = document.getElementById('phoneviettel');
    if (!updateQRPhoneState()) return;
    var phone = input.value.trim();
    $.ajax({
      url: '/onupdatephone',
      method: 'POST',
      data: { userid: userid, phone: phone },
      dataType: 'JSON',
      success: function () {
        if (!input.isConnected || document.getElementById('phoneviettel') !== input ||
            input.value.trim() !== phone || String(window.userid) !== String(userid)) return;
        phonex = phone;
        updateQRPhoneState();
        FillDiaChiLenDon(phone);
      }
    });
  }
  function OnUpdateNote(userid) {
    $.ajax({
      url: "/onupdatenote",
      method: "POST",
      data: { userid: userid, note: document.getElementById("notescan").value },
      dataType: "JSON",
      success: function (data) {
      }
    })
  }
  function OnUpdateLabel(userid) {
    var rawLabel = document.getElementById("labelviettel").value;
    var label = (rawLabel === 'Xóa') ? '' : rawLabel;
    $.ajax({
      url: "/onupdatelabel",
      method: "POST",
      data: { userid: userid, label: label },
      dataType: "JSON",
      success: function (data) {
        var bomxa = '';
        if (label.includes('Bom')) {
          bomxa = '[Bom]';
        } else if (label.includes('Xả')) {
          bomxa = '[Xả]';
        } else if (label.includes('Có')) {
          bomxa = '[Vấn đề]';
        }
        var badge = document.querySelector('.qr-bomxa-badge');
        if (bomxa) {
          if (badge) {
            badge.textContent = bomxa;
          } else {
            var infoEl = document.querySelector('.qr-customer-info');
            if (infoEl) {
              infoEl.insertAdjacentHTML('beforeend', `<span class="qr-bomxa-badge">${bomxa}</span>`);
            }
          }
        } else if (badge) {
          badge.remove();
        }
        ShowCenterToast('success', 'Đã lưu nhãn khách hàng.', 3000);
      }
    })
  }

  function RC() {
    $.ajax({
      url: "/restartchrome",
      method: "POST",
      data: {},
      dataType: "JSON",
      success: function (data) {
        if (data.data.hasOwnProperty('error')) {
          ShowCenterToast('danger', data.data.error, 3000);
        } else {
          ShowCenterToast('success', data.data.success, 3000);
        }
      }
    });
  }
