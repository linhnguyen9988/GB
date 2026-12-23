  var thuship, freeship = '';
  var realid = '';
  var userid = '';
  let phonex = '';
  let isCopyMessTriggered = false;
  let copiedText = '';
  let PageIDx = null;

  function qrChotAddressText() {
    function hasText(value) {
      var text = String(value == null ? '' : value).trim();
      return text.length > 5 && !/^(null|undefined)$/i.test(text);
    }
    var raw = document.getElementById('diachiviettel');
    var select = document.getElementById('diachilendonviettel');
    var phone = document.getElementById('phoneviettel');
    var saved = select && !select.disabled && Array.from(select.options).some(function (option) {
      return !option.disabled && option.value && hasText(option.dataset.address) &&
        (!option.dataset.ownerUserId || option.dataset.ownerUserId === String(userid)) &&
        (!option.dataset.ownerPhone || option.dataset.ownerPhone === String(phone ? phone.value : '').trim());
    });
    return (raw && hasText(raw.value)) || saved ? 'Em ship nha.' : 'Chị cho em xin địa chỉ gửi hàng nha.';
  }

  function refreshQRChotAddress(message) {
    return String(message || '').replace(/(?:Em ship nha\.|Chị cho em xin địa chỉ gửi hàng nha\.)$/, qrChotAddressText());
  }

  async function CopyMess() {
    try {
      freeship = refreshQRChotAddress(freeship);
      await navigator.clipboard.writeText(freeship);
      window.copiedText = freeship;
    } catch (err) {
      console.error('Lỗi khi truy cập clipboard:', err);
      ShowAlertModal('Lỗi: Vui lòng cho phép trang web truy cập clipboard và thử lại.');
      window.copiedText = '';
      return;
    }
    window.openMessageModalAndPaste(userid, fbnamex, PageIDx, true);
  }

  async function CopyMess2() {
    try {
      thuship = refreshQRChotAddress(thuship);
      await navigator.clipboard.writeText(thuship);
      window.copiedText = thuship;
    } catch (err) {
      console.error('Lỗi khi truy cập clipboard:', err);
      ShowAlertModal('Lỗi: Vui lòng cho phép trang web truy cập clipboard và thử lại.');
      window.copiedText = '';
      return;
    }
    window.openMessageModalAndPaste(userid, fbnamex, PageIDx, true);
  }

