  var _qrReqSeq = 0;

  function resetQRCustomerInfo() {
    ++_qrReqSeq;
    $('#qrresult').empty();
    khid = '';
    userid = '';
    fbnamex = '';
    realid = '';
    phonex = '';
    var videoContainerEl = document.getElementById("video-container");
    if (videoContainerEl) {
      videoContainerEl.style.display = "block";
    }
  }

  function ScanQR2() {
    resetQRCustomerInfo();
    $('#modalQR2').modal('show');
    scanner.start().then(function () { _startRot(); });
  }
  function IDToBarcode(id, height) {
    var canvas = document.createElement("canvas");
    JsBarcode(canvas, id, { width: 2, format: "code128", height: height, displayValue: false });
    return canvas.toDataURL("image/png");
  }
  function MakeQRCode(data, style) {
    var qr = qrcode(0, 'H');//LMQH
    qr.addData(data, style);//test style = byte
    qr.make();
    return qr.createImgTag(3);
  }
