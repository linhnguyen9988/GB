  async function PrintKH(id, userid, name, phone) {
    var avatarUrl = window.location.origin + `/images/ava/${userid}.jpg`;

    var printData = {
      date: ToDay(),
      name: name.replace(/<[^>]*>?/gm, '').trim(),
      phone: phone ? phone.replace(/<[^>]*>?/gm, '').trim() : "",
      comment: "",
      gia: "",
      id: id,
      avabase64: avatarUrl
    };

    const resPdf = await fetch('/api/generate-pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(printData)
    }).then(r => r.json());

    if (resPdf.success) {
      fetch('/print-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: window.CURRENT_USER_ID,
          type: 'pdf',
          content: resPdf.pdfBase64,
          config: {
            printerName: "XP-80C",
            widthMm: 80,
            heightMm: 100,
            marginTopPx: -5
          }
        })
      })
        .then(r => r.json())
        .then(res => {
          if (res.success) {
          } else {
            ShowAlertModal("Máy in đang Offline!");
          }
        });
    } else {
      ShowAlertModal("Lỗi tạo PDF từ Server!");
    }
  }

  function PrintOrderAgain() {
    TuDocFileVaIn(document.getElementById("userorder").value);
  }

  function PrintOrderAgain2() {//cho nay code chay bang c# luon
    $.ajax({
      url: "/printviettelmanual",
      method: "POST",
      dataType: "JSON",
      data: { realorderid: document.getElementById("userorder").value },
      success: function (data) {
        $('#qrresult').empty();
        document.getElementById("video-container").style.display = "block";
      }
    });
  }
  function AddOptions(select, value, innerHTML) {
    var opt = document.createElement('option');
    opt.value = value;
    opt.innerHTML = innerHTML;
    select.appendChild(opt);
  }
  function catGonChuoi(chuoi, doDaiToiDa) {
    if (chuoi.length <= doDaiToiDa) {
      return chuoi;
    }
    return chuoi.substring(0, doDaiToiDa) + "...";
  }
  var fbnamex = ``;
  var khid = '';

  // In lại tem: server dựng lại tem từ bảng lendon (Viettel -> HTML, J&T -> tem GB/J&T) rồi gửi tới máy in
  function TuDocFileVaIn(realorderid) {
    realorderid = String(realorderid || '').replace('1P1', '').trim();
    if (!realorderid || realorderid === 'undefined') {
      ShowAlertModal("Chưa chọn đơn hàng để in lại!");
      return Promise.resolve(false);
    }
    return new Promise(function (resolve) {
      $.ajax({
        url: "/reprintorder",
        method: "POST",
        data: { realorderid: realorderid },
        success: function (res) {
          if (res && res.success) {
            $('#qrresult').empty();
            var vc = document.getElementById("video-container");
            if (vc) vc.style.display = "block";
            ShowCenterToast('success', 'Đã gửi lệnh in lại: ' + realorderid, 2500);
            resolve(true);
          } else {
            ShowAlertModal((res && res.message) || "Không in lại được");
            resolve(false);
          }
        },
        error: function (xhr) {
          ShowAlertModal((xhr.responseJSON && xhr.responseJSON.message) || "Lỗi kết nối route in");
          resolve(false);
        }
      });
    });
  }

