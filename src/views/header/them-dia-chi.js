  function removeOptions(selectElement) {
    var i, L = selectElement.options.length - 1;
    for (i = L; i >= 0; i--) {
      selectElement.remove(i);
    }
  }
  function ThemDiaChi(userid) {
    var diachi = titleCase(document.getElementById("diachiviettel").value.trim());
    var phone = document.getElementById("phoneviettel").value.trim();

    if (!updateQRPhoneState()) {
      document.getElementById('phoneviettel').focus();
      return;
    }
    if (diachi.length < 10) {
      ShowAlertModal('Địa chỉ phải trên 10 ký tự');
      return;
    }

    const addressSelect = document.getElementById('diachilendonviettel');
    $.ajax({
      url: "/checkaddress",
      method: "POST",
      data: { name: fbnamex, phone: phone, diachi: diachi, khid: khid, userid: userid },
      dataType: "JSON",
      success: function (data) {
        if (!addressSelect?.isConnected || document.getElementById('diachilendonviettel') !== addressSelect ||
            document.getElementById('phoneviettel')?.value.trim() !== phone || String(window.userid) !== String(userid)) return;
        if (data.hasOwnProperty('error')) {
          ShowAlertModal(data.error);
          return;
        }

        const select = document.getElementById('diachilendonviettel');

        [...select.options].forEach(opt => {
          if (opt.dataset.address === diachi) opt.remove();
        });

        const adxParts = (data.adx || '').split(',').map(s => s.trim());
        const xa = adxParts[0] || '';
        const huyen = adxParts[1] || '';
        const tinh = adxParts[2] || '';

        const opt = document.createElement('option');
        opt.value = data.id || diachi;
        opt.text = (data.jtready ? '✅ ' : '⚠️ ') + diachi;

        opt.dataset.address = diachi;
        opt.dataset.xa = xa;
        opt.dataset.huyen = huyen;
        opt.dataset.tinh = tinh;
        opt.dataset.xajt = data.xajt || '';
        opt.dataset.huyenjt = data.huyenjt || '';
        opt.dataset.tinhjt = data.tinhjt || '';
        opt.dataset.jtready = data.jtready ? '1' : '0';
        opt.dataset.dbid = data.id || '';

        opt.dataset.ownerUserId = String(userid);
        opt.dataset.ownerPhone = phone;
        select.disabled = false;
        select.appendChild(opt);
        select.value = opt.value;

        if (!data.jtready && data.jtSuggest && data.id) {
          opt.dataset.sugtinh = data.jtSuggest.tinhjt || '';
          opt.dataset.sughuyen = data.jtSuggest.huyenjt || '';
          OpenJTPickerForOpt(opt);
          ShowCenterToast('warning', 'J&T chưa nhận địa chỉ này, chọn Tỉnh/Huyện/Xã bên dưới', 4000);
        } else {
          ShowAlertModal(`GB: ${diachi}\nViettel: ${data.adx}`,'success');
        }
        UpdateAddress2(userid);
      }
    });
  }
