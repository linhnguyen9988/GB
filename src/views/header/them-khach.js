  function isNumeric(n) {
    return !isNaN(parseFloat(n)) && isFinite(n);
  }

  function setImageVisible(id, visible) {
    var img = document.getElementById(id);
    img.style.visibility = (visible ? 'visible' : 'hidden');
  }
  function InsertUser() {
    var userid = document.getElementById("fbid").value;
    var phone = document.getElementById("mobilephone").value;
    var diachi = document.getElementById("useraddress").value;
    var label = document.getElementById("labelkhach").value;
    var note = document.getElementById("usernote").value;
    var avalink = document.getElementById("avalink").value;
    var fbname = document.getElementById("namefb").value;
    var realfbid = document.getElementById("realfbid").value;
    $.ajax({
      url: "/insertuser",
      method: "POST",
      data: { phone: phone, diachi: diachi, label: label, note: note, userid: userid, avalink: avalink, fbname: fbname, realfbid: realfbid },
      dataType: "JSON",
      success: function (data) {
      }
    });
    $('#modalnote').modal('hide');
  }
  function SelectX(element) {
    element.select();
    element.setSelectionRange(0, 99999);
  }
  function onlyNumberAmount(input) {
    let v = input.value.replace(/\D+/g, '');
    if (v.length > 14) v = v.slice(0, 14);
    input.value = v.replace(/(^\d{1,3}|\d{3})(?=(?:\d{3})+(?:,|$))/g, '$1.').replace(/^0+/, '');
  }

  function SendConfirmShip(userid, chat, pageid) {
    $.ajax({
      url: "/replycomment",
      method: "POST",
      data: { commentid: '', pageid: pageid, userid: userid, chat: chat },
      dataType: "JSON",
      success: function (x) {
        if (x.data.hasOwnProperty('message_id')) {
          ShowCenterToast('success', 'Đã gửi tin nhắn.', 3000);
        } else {
          var mess = x.data.error.message;
          ShowCenterToast('danger', mess, 3000);
        }
      }
    });
  }

