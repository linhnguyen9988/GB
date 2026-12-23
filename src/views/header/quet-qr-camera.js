  import { BarcodeDetectorPolyfill } from "https://cdn.jsdelivr.net/npm/@undecaf/barcode-detector-polyfill@0.9.21/dist/main.js";
  try {
    window['BarcodeDetector'].getSupportedFormats()
  } catch {
    window['BarcodeDetector'] = BarcodeDetectorPolyfill
  }

  import QrScanner from "/js/qr-scanner.min.js";
  const video = document.getElementById('qr-video');
  const videoContainer = document.getElementById('video-container');
  const camList = document.getElementById('cam-list');
  function handleQRNotFound(message) {
    $('#qrresult').empty().append(`
      <div class="qr-notfound-box text-center p-3">
        <div class="text-muted mb-2"><i class="bi bi-exclamation-circle"></i> ${message}</div>
        <button type="button" class="btn btn-outline-primary" onclick="retryQRScan()"><i class="bi bi-arrow-repeat"></i> Thử lại</button>
      </div>
    `);
    document.getElementById("video-container").style.display = "block";
    scanner.start().then(function () { _startRot(); });
  }
  window.retryQRScan = function () {
    resetQRCustomerInfo();
    scanner.start().then(function () { _startRot(); }).catch(function () {
      ShowCenterToast('warning', 'Không mở lại được camera. Bấm bắt đầu quét để thử lại.', 5000);
    });
  };

  function loadCustomerInfoByKhachId(khachId) {
    var mySeq = ++_qrReqSeq;
    khid = '';
    fbnamex = '';
    userid = '';
    realid = '';
    phonex = '';
    $.ajax({
      url: "/getfullinfo",
      method: "POST",
      data: { id: khachId },
      dataType: "JSON",
      success: function (data) {
          if (mySeq !== _qrReqSeq) return;
          if (!data || !data.data || data.data.length === 0 || !data.data[0]) {
            handleQRNotFound('Không tìm thấy khách hàng hoặc đơn hàng ứng với mã QR này.');
            return;
          }
          if (String(data.data[0].id) !== khachId) {
            handleQRNotFound('Mã khách trả về không khớp. Vui lòng quét lại tem.');
            return;
          }
          khid = khachId;
          var bomxa = '';
          var note;
          if (data.data[0].note === undefined || data.data[0].note === null || data.data[0].note == 'null') {
            note = '';
          } else {
            note = data.data[0].note;
          }
          if (data.data[0].label.includes('Bom')) {
            bomxa = '[Bom]';
          }
          if (data.data[0].label.includes('Xả')) {
            bomxa = '[Xả]';
          }
          if (data.data[0].label.includes('Có')) {
            bomxa = '[Vấn đề]';
          }
          realid = data.data[0].realfbid;
          fbnamex = data.data[0].fbname;
          userid = data.data[0].userid;
          phonex = data.data[0].phone;
          var buttonBusinessSuite = '';
          if (realid.length > 1) {
            buttonBusinessSuite = `<a href='https://business.facebook.com/latest/inbox/messenger?asset_id=223266991771270&selected_item_id=${data.data[0].realfbid}&mailbox_id=&thread_type=FB_MESSAGE' target="blank" class="btn btn-outline-primary" role="button">✉️</a>
            <a href='https://business.facebook.com/latest/inbox/messenger?asset_id=102116919355833&selected_item_id=${data.data[0].realfbid}&mailbox_id=&thread_type=FB_MESSAGE' target="blank" class="btn btn-outline-info" role="button">✉️</a>`;
          } else {
            $.ajax({
              url: "/getrealfbid",
              method: "POST",
              data: { phone: data.data[0].phone, userid: data.data[0].userid, tag: data.data[0].tag },
              dataType: "JSON",
              success: function (x) {
                console.log(x.data);
              }
            });
          }

          $('#qrresult').empty().append(`
            <div class="qr-customer-card">
              <div class="qr-customer-head">
                <img src="/images/ava/${data.data[0].userid}.jpg" class="qr-customer-avatar" onerror="this.src='/images/ava/default.jpg'">
                <div class="qr-customer-info">
                  <div class="qr-customer-name"></div>
                  ${data.data[0].fbname} ${bomxa ? `<span class="qr-bomxa-badge">${bomxa}</span>` : ''}
                </div>
                <div class="qr-customer-actions">
                  ${buttonBusinessSuite}
                  <button type="button" class="btn btn-outline-secondary btn-sm" onclick="PrintKH('${khachId}','${data.data[0].userid}','${data.data[0].fbname}','${data.data[0].phone}')" title="In KH"><i class="bi bi-printer"></i></button>
                  <button class="open-message-modal btn btn-outline-warning btn-sm" data-customer-id="${data.data[0].userid}" data-customer-name="${data.data[0].fbname}" data-sender-page-id="${data.data[0].pageid}" title="Nhắn tin"><i class="bi bi-send-fill"></i></button>
                </div>
              </div>

              <div class="qr-section-label"><i class="bi bi-box-seam"></i> Lên đơn</div>
              <div class="qr-lendon-row">
                <div class="input-group">
                  <span class="input-group-text qr-ig-icon"><i class="bi bi-coin"></i></span>
                  <input type="text" pattern="[0-9]+" inputmode="numeric" id="CODX" placeholder="COD" class="form-control" value="0" onfocus="SelectX(this)" onkeyup="onlyNumberAmount(this)">
                  <input type="text" pattern="[0-9]+" inputmode="numeric" id="SOKG" placeholder="KG" class="form-control" style="max-width:70px" value="${window.ACTIVE_CARRIER === 'jt' ? 2 : 1}" onfocus="SelectX(this)" onkeyup="onlyNumberAmount(this)">
                  <button type="button" id="pushviettelorder" class="btn btn-success" onclick="PushOrder()" title="Lên đơn ${window.ACTIVE_CARRIER === 'jt' ? 'J&T' : window.ACTIVE_CARRIER === 'viettel' ? 'Viettel' : ''}"><i class="bi bi-box-seam"></i> ${window.ACTIVE_CARRIER === 'jt' ? 'J&amp;T' : window.ACTIVE_CARRIER === 'viettel' ? 'Viettel' : 'Lên đơn'}</button>
                </div>
              </div>
              ${window.ACTIVE_CARRIER === 'jt' ? `
                <div class="text-start mb-2">
                  <label class="d-inline-flex align-items-center gap-1 small" for="qrJtExchange">
                    <input type="checkbox" class="form-check-input m-0 flex-shrink-0" id="qrJtExchange">
                    <span>Đổi trả</span>
                  </label>
                </div>
              ` : ''}
              <select id="diachilendonviettel" class="form-select qr-select mb-2"></select>

              <div class="qr-section-label"><i class="bi bi-person-lines-fill"></i> Thông tin</div>
              <div class="mb-2">
                <div class="input-group mb-1">
                  <a id="qr-customer-call" class="btn btn-outline-success disabled" role="button" aria-disabled="true" tabindex="-1" title="Nhập số điện thoại hợp lệ để gọi">📱</a>
                  <input type="tel" inputmode="numeric" autocomplete="tel-national" id="phoneviettel" class="form-control" value="${akaEsc(data.data[0].phone || '')}" aria-describedby="qr-phone-warning" oninput="updateQRPhoneState()" onfocusout="OnUpdatePhone('${userid}')">
                </div>
                <span id="qr-phone-warning" class="badge d-none" role="status" style="background:#fff3cd;color:#664d03;border:1px solid #ffe69c;white-space:normal;text-align:left;line-height:1.4">Khách chưa có số điện thoại.</span>
              </div>
              <div class="input-group mb-2">
                <span class="input-group-text qr-ig-icon"><i class="bi bi-tag-fill"></i></span>
                <select id="labelviettel" class="form-select" onchange="OnUpdateLabel('${userid}')">
                  <option value="" ${!data.data[0].label ? 'selected' : ''}>-- Nhãn khách hàng --</option>
                  <option value="Thân thiết" ${data.data[0].label === 'Thân thiết' ? 'selected' : ''}>Thân thiết</option>
                  <option value="Bom hàng" ${data.data[0].label === 'Bom hàng' ? 'selected' : ''}>Bom hàng</option>
                  <option value="Xả hàng" ${data.data[0].label === 'Xả hàng' ? 'selected' : ''}>Xả hàng</option>
                  <option value="Có vấn đề" ${data.data[0].label === 'Có vấn đề' ? 'selected' : ''}>Có vấn đề</option>
                  <option value="Xóa">Xóa (bỏ nhãn)</option>
                </select>
              </div>
              <div class="input-group mb-2">
                <span class="input-group-text qr-ig-icon"><i class="bi bi-house"></i></span>
                <textarea class="form-control" id="diachiviettel" rows="2" onfocusout="UpdateAddress2('${userid}')" placeholder="Địa chỉ">${data.data[0].diachi}</textarea>
                <button onclick="ThemDiaChi('${userid}')" type="button" class="btn btn-success" title="Thêm địa chỉ"><i class="bi bi-plus-lg"></i></button>
              </div>
              <div class="input-group mb-2">
                <span class="input-group-text qr-ig-icon"><i class="bi bi-card-text"></i></span>
                <textarea class="form-control" id="notescan" rows="2" onfocusout="OnUpdateNote('${userid}')" placeholder="Ghi chú">${note}</textarea>
              </div>
            </div>
            `);

          updateQRPhoneState();
          FillDiaChiLenDon(data.data[0].phone);

          var QR_DONHANG_DEFAULT_LIMIT = 5;

          window.loadQROrderList = function (userid, limit) {
            var params = { userid: userid };
            if (limit) {
              params.limit = limit;
            }
            $.ajax({
              url: "/getuserorder",
              method: "POST",
              dataType: "JSON",
              data: params,
              success: function (order) {
                if (mySeq !== _qrReqSeq) return;
                var select = document.getElementById("userorder");
                if (!select) return;
                removeOptions(select);
                for (var i = 0; i < order.data.length; i++) {
                  let date = String(order.data[i].date || '').substring(9);
                  if (order.data[i].realorderid.includes('1P1')) {
                    date = '[1P] ' + date;
                  }
                  const item = order.data[i];
                  const statustext = GBOrderStatus.get(item.provider, item.statuscode, item.statustext || 'TK Cũ').label;
                  AddOptions(select, order.data[i].realorderid, `${date} • ${Number(item.cod || 0).toLocaleString()} • ${item.kg}KG • ${statustext}`);
                }

                var btnAll = document.getElementById('btnxemtatcadonqr');
                if (btnAll) {
                  var conLai = limit && order.data.length >= limit;
                  btnAll.style.display = conLai ? '' : 'none';
                }
              }
            });
          };

          $.ajax({
            url: "/getuserorder",
            method: "POST",
            dataType: "JSON",
            data: { userid: userid, limit: QR_DONHANG_DEFAULT_LIMIT },
            success: function (order) {
              if (mySeq !== _qrReqSeq) return;
              if (order.data.length > 0) {
                $('#qrresult').append(`
                  <div class="qr-section-label"><i class="bi bi-bag-check"></i> Đơn hàng</div>
                  <div class="input-group mb-2">
                    <span class="input-group-text qr-ig-icon"><i class="bi bi-cart3"></i></span>
                    <select id="userorder" class="form-select"></select>
                    <!--<button type="button" class="btn btn-outline-secondary" id="btnprintagain" onclick="PrintOrderAgain2()" title="In lại (in thường)"><i class="bi bi-printer-fill"></i></button>-->
                    <button type="button" class="btn btn-outline-secondary" onclick="PrintOrderAgain()" title="In lại (in nhanh)"><i class="bi bi-printer"></i></button>
                    <button type="button" class="btn btn-outline-secondary" id="btncheckdon" onclick="handleCheckDonHang2()" title="Tra hành trình"><i class="bi bi-truck"></i></button>
                    <button type="button" class="btn btn-outline-secondary" id="btnchitietdon" title="Xem chi tiết đơn" onclick="DetailDonHang(document.getElementById('userorder').value)"><i class="bi bi-receipt"></i></button>
                    <button type="button" class="btn btn-outline-secondary" id="btnxemtatcadonqr" title="Xem tất cả đơn hàng" style="display:none;" onclick="loadQROrderList('${userid}', null)"><i class="bi bi-list-ul"></i></button>
                  </div>`);
                for (var i = 0; i < order.data.length; i++) {
                  let date = String(order.data[i].date || '').substring(9);
                  if (order.data[i].realorderid.includes('1P1')) {
                    date = '[1P] ' + date;
                  }
                  const item = order.data[i];
                  const statustext = GBOrderStatus.get(item.provider, item.statuscode, item.statustext || 'TK Cũ').label;
                  AddOptions(document.getElementById("userorder"), order.data[i].realorderid, `${date} • ${Number(item.cod || 0).toLocaleString()} • ${item.kg}KG • ${statustext}`);
                }
                var btnAllInit = document.getElementById('btnxemtatcadonqr');
                if (btnAllInit) {
                  btnAllInit.style.display = (order.data.length >= QR_DONHANG_DEFAULT_LIMIT) ? '' : 'none';
                }
              }
            }
          });
          var idlive = document.getElementById("liveidcombobox");
          var sllivecbb = document.getElementById("soluonglive");
          var idvalue = idlive.options[idlive.selectedIndex].value;
          var sllive = sllivecbb.options[sllivecbb.selectedIndex].value;
          if (idvalue != null) {
            $.ajax({
              url: "/getcommentchot",
              method: "POST",
              dataType: "JSON",
              data: { userid: data.data[0].userid, sllive: sllive },
              success: function (chot) {
                if (mySeq !== _qrReqSeq) return;
                if (chot.data.length > 0) {
                  var j = 0;
                  var t = 0;
                  var slchotx = 0, tongchot = 0;
                  PageIDx = chot.data[0].pageid;
                  const arr = [];
                  $('#qrresult').append(`
                  <div class="qr-section-label"><i class="bi bi-chat-dots"></i> Comment chốt</div>
                  <div class="input-group mb-2">
                    <span class="input-group-text qr-ig-icon"><i class="bi bi-list-ul"></i></span>
                    <select id="commentchot" class="form-select"></select>
                    <button type="button" class="btn btn-outline-success" id="btncopyfree" onclick="CopyMess()" title="Copy miễn ship"><i class="bi bi-truck"></i> Miễn</button>
                    <button type="button" class="btn btn-outline-warning" id="btncopyship" onclick="CopyMess2()" title="Copy có ship"><i class="bi bi-currency-dollar"></i> Ship</button>
                  </div>`);
                  for (var i = 0; i < chot.data.length; i++) {
                    var entries = ChotEntries(chot.data[i]);
                    if (entries.length > 0) {
                      var giatext = entries.map(function (e) { return e.gia + (e.sl > 1 ? ' x' + e.sl : ''); }).join(' + ');
                      entries.forEach(function (e) {
                        for (var sl = 0; sl < e.sl; sl++) {
                          tongchot++;
                          arr.push(e.gia);
                        }
                      });
                      AddOptions(document.getElementById("commentchot"), i, `${chot.data[i].message} 🔸 ${giatext}`);
                      j++;
                    } else {
                      AddOptions(document.getElementById("commentchot"), i, `${chot.data[i].message}`);
                    }
                  }
                  var tong = 0;
                  var fmess = 'Đơn hàng chị có:\r\n';
                  var sortedArr = [], count = 1;
                  sortedArr = arr.sort(function (a, b) {
                    return a - b
                  });
                  for (var a = 0; a < sortedArr.length; a = a + count) {
                    count = 1;
                    for (var s = a + 1; s < sortedArr.length; s++) {
                      if (sortedArr[a] === sortedArr[s])
                        count++;
                    }
                    tong += count * sortedArr[a];
                    fmess += count + ' áo giá ' + sortedArr[a] + ' = ' + count * sortedArr[a] + '\r\n';
                  }
                  var addtext = qrChotAddressText();
                  freeship = fmess + 'Miễn ship. Tổng ' + tong + '\r\n' + addtext;
                  thuship = fmess + 'Phí ship 20. Tổng ' + (tong + 20) + '\r\n' + addtext;
                  $('#qrresult').append(`<div class="qr-chot-summary"><i class="bi bi-check2-circle"></i> Chốt được: <strong>${tongchot}</strong> vải</div>`);
                } else {
                  $('#qrresult').append(`<div class="qr-chot-summary text-muted"><i class="bi bi-inbox"></i> Không có comment nào</div>`);
                }
              }
            });
          }
      },
      error: function () {
        if (mySeq === _qrReqSeq) handleQRNotFound('Lỗi tra cứu khách hàng, vui lòng thử lại.');
      }
    });
  }

  function setResult(result) {
    const code = result.data;
    const isDonHang = !code.includes(';') && (code.length >= 12 || code.includes('1P1'));
    const legacyCustomerId = /^[1-9]\d{4,10}$/.test(code) ? code : null;
    const legacyParts = code.split(';');

    if (!isDonHang && !legacyCustomerId &&
        !(legacyParts.length === 2 && /^\d+$/.test(legacyParts[0]) && legacyParts[1].trim())) {
      ShowCenterToast('warning', 'Không nhận diện được mã. Vui lòng quét lại đúng tem.', 4000);
      return;
    }

    _stopRot();
    scanner.stop();
    document.getElementById("video-container").style.display = "none";

    if (isDonHang) {
      DetailDonHang(code, function () {
        document.getElementById("video-container").style.display = "block";
        window.scanner && window.scanner.start().then(_startRot);
      });
    } else if (legacyCustomerId) {
      loadCustomerInfoByKhachId(legacyCustomerId);
    } else {
      document.getElementById("tenkhach").value = legacyParts[1];
      document.getElementById("COD").value = legacyParts[0];
      document.getElementById("searchkhach").click();
      $('#modalQR2').modal('hide');
    }
  }
  $('#modalQR2').on('hidden.bs.modal', function () { scanner.stop(); _stopRot(); resetQRCustomerInfo(); });

  const scanConfirmation = GBCustomerScanCode.createConfirmation();
  let scanAccepting = false;

  function _startRot() {
    scanConfirmation.reset();
    scanAccepting = true;
  }
  function _stopRot() {
    scanAccepting = false;
    scanConfirmation.reset();
  }

  window._startRot = _startRot;
  window._stopRot = _stopRot;

  const scanner = new QrScanner(video, function (result) {
    if (!scanAccepting) return;
    const confirmedCode = scanConfirmation.read(result.data);
    if (confirmedCode !== null) setResult({ data: confirmedCode });
  }, {
    onDecodeError: function () { },
    highlightScanRegion: true,
    highlightCodeOutline: true,
    maxScansPerSecond: 15,
    calculateScanRegion: function (v) {
      const videoWidth = v.videoWidth || 640;
      const videoHeight = v.videoHeight || 480;
      const width = Math.round(videoWidth * 0.85);
      const height = Math.round(videoHeight * 0.55);
      return {
        x: Math.floor((videoWidth - width) / 2),
        y: Math.floor((videoHeight - height) / 2),
        width: width,
        height: height,
        downScaledWidth: Math.min(width, 960),
        downScaledHeight: Math.round(height * Math.min(width, 960) / width),
      };
    },
  });
  QrScanner.listCameras(true).then(cameras => cameras.forEach(camera => {
    const option = document.createElement('option');
    option.value = camera.id;
    option.text = camera.label;
    camList.add(option);
    if (option.text == 'Back Ultra Wide Camera' || option.text == 'Camera cực rộng mặt sau') {//3 camera lay 
      option.selected = true;
      scanner.setCamera(option.value)
    }
  }));
  
  window.scanner = scanner;

  camList.addEventListener('change', event => {
    scanConfirmation.reset();
    scanner.setCamera(event.target.value);
  });

  document.getElementById('start-button').addEventListener('click', () => {
    resetQRCustomerInfo();
    scanner.start().then(function () { _startRot(); });
  });
