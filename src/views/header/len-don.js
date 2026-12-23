  function PushOrder() {
    if (!window.ACTIVE_CARRIER) return ShowCenterToast('warning', 'Chưa chọn tài khoản lên đơn mặc định trong trang quản trị.', 5000);
    if (window.ACTIVE_CARRIER === 'jt') PushJTOrder();
    else PushViettelOrder();
  }

  function resetQROrderAfterSuccess(kgInput) {
    if (document.getElementById('SOKG') === kgInput && document.getElementById('modalQR2').classList.contains('show')) {
      window.retryQRScan();
    }
  }

  function PushJTOrder() {
    var pushBtn = document.getElementById("pushjtorder") || document.getElementById("pushviettelorder");
    var phone = document.getElementById('phoneviettel').value;
    var add = document.getElementById("diachilendonviettel");
    var selectedOpt = add.options[add.selectedIndex];
    if (!selectedOpt) return ShowAlertModal('Chưa có địa chỉ');
    var address = selectedOpt.text.replace(/^[✅⚠️🔄❌]\s*/, '');
    var cod = document.getElementById("CODX").value;
    var kgInput = document.getElementById("SOKG");
    var kg = kgInput.value;

    var xa = selectedOpt.dataset.xa || '';
    var huyen = selectedOpt.dataset.huyen || '';
    var tinh = selectedOpt.dataset.tinh || '';
    var xajt = selectedOpt.dataset.xa || '';
    var huyenjt = selectedOpt.dataset.huyen || '';
    var tinhjt = selectedOpt.dataset.tinh || '';
    var jtready = selectedOpt.dataset.jtready === '1';

    xajt = selectedOpt.dataset.xajt || '';
    huyenjt = selectedOpt.dataset.huyenjt || '';
    tinhjt = selectedOpt.dataset.tinhjt || '';

    if (!jtready || !xajt) {
      if (selectedOpt.dataset.dbid && selectedOpt.dataset.xa) {
        OpenJTPickerForOpt(selectedOpt);
        ShowCenterToast('warning', 'Chọn đủ Tỉnh/Huyện/Xã J&T rồi lên đơn lại', 3000);
        return;
      }
      ShowAlertModal('Địa chỉ chưa có dữ liệu J&T. Bấm + để validate địa chỉ mới.');
      return;
    }
    if (!updateQRPhoneState()) {
      document.getElementById('phoneviettel').focus();
      return;
    }
    if (address.length < 5) {
      ShowAlertModal('Chưa có địa chỉ');
      return;
    }
    if (cod == '' || cod < 0) cod = 0;
    if (!isNumeric(kg) || kg <= 0) kg = Number(kgInput.defaultValue);

    cod = cod.toString().replaceAll('.', '');
    kg = parseFloat(kg);

    return submitShippingOrder('jt', {
      button: pushBtn,
      payload: {
        fbname: fbnamex,
        phone: phone,
        address: address,
        cod: cod,
        kg: kg,
        khid: khid,
        userid: userid,
        realfbid: realid,
        tinh: tinhjt,
        huyen: huyenjt,
        xa: xajt,
        ...(document.getElementById('qrJtExchange')?.checked ? { isExchange: '1' } : {})
      },
      onCreated: () => resetQROrderAfterSuccess(kgInput)
    });
  }

  function PushViettelOrder() {
    var pushBtn = document.getElementById("pushviettelorder");
    var phone = document.getElementById('phoneviettel').value.trim();
    var add = document.getElementById("diachilendonviettel");
    var selectedOpt = add.options[add.selectedIndex];
    if (add.disabled || !selectedOpt || !selectedOpt.value || selectedOpt.disabled) return ShowAlertModal('Đang tải hoặc chưa có địa chỉ, vui lòng thử lại.');
    if (selectedOpt.dataset.ownerUserId && (selectedOpt.dataset.ownerUserId !== String(userid) || selectedOpt.dataset.ownerPhone !== phone)) {
      FillDiaChiLenDon(phone);
      return ShowAlertModal('Thông tin khách vừa thay đổi, đang tải lại địa chỉ.');
    }
    var address = selectedOpt.dataset.address || selectedOpt.text.replace(/^[✅⚠️🔄❌]\s*/, '');
    var cod = document.getElementById("CODX").value;
    var kgInput = document.getElementById("SOKG");
    var kg = kgInput.value;

    if (!updateQRPhoneState()) {
      document.getElementById('phoneviettel').focus();
      return;
    }
    if (address.length < 5) {
      ShowAlertModal('Chưa có địa chỉ');
      return;
    }
    if (cod == '' || cod < 0) {
      cod = 0;
    }
    if (!isNumeric(kg) || kg <= 0) kg = Number(kgInput.defaultValue);

    var fbnameSend = fbnamex, khidSend = khid, useridSend = userid, realidSend = realid;
    if (!fbnameSend || !useridSend) {
      ShowAlertModal('Chưa tải xong thông tin khách, quét lại QR.');
      return;
    }

    return submitShippingOrder('viettel', {
      button: pushBtn,
      payload: { fbname: fbnameSend, phone: phone, address: address, cod: cod, kg: kg, khid: khidSend, userid: useridSend, realfbid: realidSend },
      onCreated: () => resetQROrderAfterSuccess(kgInput)
    });
  }

  function titleCase(str) {
    var splitStr = str.toLowerCase().split(' ');
    for (var i = 0; i < splitStr.length; i++) {
      splitStr[i] = splitStr[i].charAt(0).toUpperCase() + splitStr[i].substring(1);
    }
    return splitStr.join(' ');
  }
