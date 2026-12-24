// Cả file nằm trong một hàm để tên như getRowIdx, toast, InItKeys không đụng với loadcomment.js,
// vì hai mục cùng nằm trên một trang. Hàm nào gọi từ onclick="..." phải có tên ở danh sách cuối file.
(() => {
var s = document.getElementById("tenkhach");
var searchfor = '';
var ROWS_PER_LOAD = 20;
var oldphone = '';
var nuocx = 0;
var cn = 0;
const toast = new Bs5Utils();
function handleCheckDonHang() {
    try {
        var orderNum = document.getElementById('donhangdalen').value;
        var name = document.getElementById('fbname').value;
        var uId = document.getElementById('userid').value;
        var phone = document.getElementById('userphone').value;

        if (typeof OrderJourney === "function") {
            OrderJourney(orderNum, name, uId, phone);
        } else {
            ShowAlertModal("Không tìm thấy hàm OrderJourney");
        }
    } catch (e) {
        ShowAlertModal("Lỗi thực thi: " + e.message);
    }
}

function handleXemChiTietDon() {
    var orderNum = document.getElementById('donhangdalen').value;
    if (!orderNum || orderNum === 'undefined') {
        ShowAlertModal("Chưa có đơn hàng nào để xem chi tiết!");
        return;
    }
    if (typeof DetailDonHang === "function") {
        DetailDonHang(orderNum);
    } else {
        ShowAlertModal("Không tìm thấy hàm DetailDonHang");
    }
}

function handleInLaiDon() {
    var orderNum = document.getElementById('donhangdalen').value;
    if (!orderNum || orderNum === 'undefined') {
        ShowAlertModal("Chưa có đơn hàng nào để in lại!");
        return;
    }
    if (typeof TuDocFileVaIn === "function") {
        TuDocFileVaIn(orderNum);
    } else {
        ShowAlertModal("Không tìm thấy hàm TuDocFileVaIn");
    }
}

function ResetLenDonKhachHang(userid) {
    if (document.getElementById('userid').value !== userid) return;
    const cod = document.getElementById('COD');
    const kg = document.getElementById('KG');
    const address = document.getElementById('diachilendon');
    cod.value = cod.defaultValue;
    kg.value = kg.defaultValue;
    const exchange = document.getElementById('customerJtExchange');
    if (exchange) exchange.checked = false;
    if (address.options[0]?.value !== '') {
        const placeholder = new Option('Chọn địa chỉ lên đơn', '');
        placeholder.disabled = true;
        address.add(placeholder, 0);
    }
    address.value = '';
    LoadDonHangDaLen(userid);
}

function LenDonKhachHang() {
    if (!window.ACTIVE_CARRIER) return ShowCenterToast('warning', 'Chưa chọn tài khoản lên đơn mặc định trong trang quản trị.', 5000);
    if (window.ACTIVE_CARRIER === 'jt') return LenDonKhachHangJT();

    var btn = document.getElementById('btnlendonkh');
    var phone = document.getElementById('userphone').value.trim();
    var add = document.getElementById('diachilendon');
    var cod = document.getElementById('COD').value.replace(/\./g, '').replace(/,/g, '').trim();
    var kgInput = document.getElementById('KG');
    var kg = kgInput.value;
    var realfbidEl = document.getElementById('realfbid');
    var realfbid = realfbidEl ? realfbidEl.value : '';

    if (phone.length != 10 && phone.substring(0, 2) != '02') {
        ShowAlertModal('Sai SĐT');
        return;
    }
    if (!add || !add.options[add.selectedIndex]?.value) {
        ShowAlertModal('Chưa có địa chỉ');
        return;
    }
    var opt = add.options[add.selectedIndex];
    var address = (opt.dataset && opt.dataset.address) ? opt.dataset.address : opt.text.replace(/^[✅⚠️🔄❌]\s*/, '');
    if (!address || address.length < 5) {
        ShowAlertModal('Chưa có địa chỉ');
        return;
    }
    if (!isNumeric(cod) || cod < 0) cod = 0;
    if (!isNumeric(kg) || kg <= 0) kg = Number(kgInput.defaultValue);

    var fbnameNow = (document.getElementById('fbname').value || '').trim();
    var useridNow = document.getElementById('userid').value;
    var khidNow = window.khid;
    try {
        var rowNow = $('#tblkhachhang').DataTable().row(getRowIdx()).data();
        if (rowNow && String(rowNow[0]) === String(useridNow)) khidNow = rowNow[18];
    } catch (e) { }

    if (!fbnameNow) {
        ShowAlertModal('Chưa có tên khách');
        return;
    }

    return submitShippingOrder('viettel', {
        button: btn,
        payload: {
            fbname: fbnameNow,
            phone: phone,
            address: address,
            cod: cod,
            kg: kg,
            khid: khidNow,
            userid: useridNow,
            realfbid: realfbid
        },
        onCreated: () => ResetLenDonKhachHang(useridNow),
        successMessage: code => `${fbnameNow} • ${code} • ${(+cod).toLocaleString()} đ`
    });
}

function LenDonKhachHangJT() {
    var btn = document.getElementById('btnlendonkh');
    var phone = document.getElementById('userphone').value.trim();
    var add = document.getElementById('diachilendon');
    var cod = document.getElementById('COD').value.replace(/\./g, '').replace(/,/g, '').trim();
    var kgInput = document.getElementById('KG');
    var kg = kgInput.value;
    var realfbidEl = document.getElementById('realfbid');
    var realfbid = realfbidEl ? realfbidEl.value : '';

    if (phone.length != 10 && phone.substring(0, 2) != '02') {
        ShowAlertModal('Sai SĐT');
        return;
    }
    if (!add || !add.options[add.selectedIndex]?.value) {
        ShowAlertModal('Chưa có địa chỉ');
        return;
    }
    var opt = add.options[add.selectedIndex];
    var address = (opt.dataset && opt.dataset.address) ? opt.dataset.address : opt.text.replace(/^[✅⚠️🔄❌]\s*/, '');
    if (!address || address.length < 5) {
        ShowAlertModal('Chưa có địa chỉ');
        return;
    }
    var xajt = opt.dataset.xajt || '';
    var huyenjt = opt.dataset.huyenjt || '';
    var tinhjt = opt.dataset.tinhjt || '';
    if (opt.dataset.jtready !== '1' || !xajt) {
        if (opt.dataset.dbid && opt.dataset.xa && typeof OpenJTPickerForOpt === 'function') {
            OpenJTPickerForOpt(opt);
            ShowCenterToast('warning', 'Chọn đủ Tỉnh/Huyện/Xã J&T rồi lên đơn lại', 3000);
            return;
        }
        ShowAlertModal('Địa chỉ chưa có dữ liệu J&T. Bấm + để validate địa chỉ mới.');
        return;
    }
    if (!isNumeric(cod) || cod < 0) cod = 0;
    if (!isNumeric(kg) || kg <= 0) kg = Number(kgInput.defaultValue);

    var fbnameNow = (document.getElementById('fbname').value || '').trim();
    var useridNow = document.getElementById('userid').value;
    var khidNow = window.khid;
    try {
        var rowNow = $('#tblkhachhang').DataTable().row(getRowIdx()).data();
        if (rowNow && String(rowNow[0]) === String(useridNow)) khidNow = rowNow[18];
    } catch (e) { }

    if (!fbnameNow) {
        ShowAlertModal('Chưa có tên khách');
        return;
    }

    return submitShippingOrder('jt', {
        button: btn,
        payload: {
            fbname: fbnameNow,
            phone: phone,
            address: address,
            cod: String(cod),
            kg: parseFloat(kg),
            khid: khidNow,
            userid: useridNow,
            realfbid: realfbid,
            tinh: tinhjt,
            huyen: huyenjt,
            xa: xajt,
            ...(document.getElementById('customerJtExchange')?.checked ? { isExchange: '1' } : {})
        },
        onCreated: () => ResetLenDonKhachHang(useridNow),
        successMessage: code => `${fbnameNow} • ${code} • ${(+cod).toLocaleString()} đ`
    });
}

(function injectLenDonButton() {
    function tryInject() {
        var kgInput = document.getElementById('labelkg');
        if (!kgInput || document.getElementById('btnlendonkh')) return;

        var btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'btnlendonkh';
        btn.className = 'btn btn-success';
        var carrierName = window.ACTIVE_CARRIER === 'jt' ? 'J&amp;T' : window.ACTIVE_CARRIER === 'viettel' ? 'Viettel' : 'Lên đơn';
        btn.title = 'Lên đơn ' + carrierName.replace('&amp;', '&');
        btn.innerHTML = '<i class="bi bi-box-seam"></i> ' + carrierName;
        btn.onclick = LenDonKhachHang;

        kgInput.insertAdjacentElement('afterend', btn);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', tryInject);
    } else {
        tryInject();
    }
})();

(function injectXemChiTietButton() {
    var observer;
    function tryInject() {
        if (document.getElementById('btnchitietdonkh')) {
            if (observer) observer.disconnect();
            return;
        }
        var trackBtn = document.querySelector('[onclick="handleCheckDonHang()"]');
        if (!trackBtn) return;

        var btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'btnchitietdonkh';
        btn.className = trackBtn.className || 'btn btn-primary';
        btn.title = 'Xem chi tiết đơn';
        btn.innerHTML = '<i class="bi bi-receipt"></i>';
        btn.onclick = handleXemChiTietDon;

        trackBtn.insertAdjacentElement('afterend', btn);
        if (observer) observer.disconnect();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', tryInject);
    } else {
        tryInject();
    }
    observer = new MutationObserver(tryInject);
    observer.observe(document.body, { childList: true, subtree: true });
})();
$('#nuocngoaix').change(function () {
    OnUpdateUser()
});
$('#checknote').change(function () {
    OnUpdateUser()
});

function GetLabelColor(label) {
    if (!label || label.length === 0) return '';
    if (label.includes('Xả') || label.includes('Bom')) return 'red';
    if (label.includes('Nước')) return '#F333FF';
    if (label.includes('Có')) return '#F47803';
    if (label.includes('Thân')) return 'green';
    return '';
}
function GetLabelBadgeClass(label) {
    if (!label || label.length === 0) return '';
    if (label.includes('Xả') || label.includes('Bom')) return 'red';
    if (label.includes('Thân')) return 'green';
    if (label.includes('Có')) return 'orange';
    if (label.includes('Nước')) return 'lightpink';
    return '';
}
function OnUpdateUser() {
    var table = $('#tblkhachhang').DataTable();
    var userid = document.getElementById("userid").value;
    if (!userid || document.getElementById("fbname").value.length < 1) {
        return;
    }
    var data = null;
    table.rows().every(function () {
        if (this.data()[0] == userid) { data = this.data(); }
    });
    if (!data) return;

    var nn = data[10];
    var checknote = data[15];
    if (document.getElementById("checknote").checked) {
        cn = 1;
        checknote = 1;
    } else {
        cn = 2;
        checknote = 0;
    }
    if ($('#nuocngoaix').is(":checked")) {
        nn = $('#nuocngoaix').attr('data-onlabel');
        if (nn != data[10]) { nuocx = 1; }
    } else {
        nn = $('#nuocngoaix').attr('data-offlabel');
        if (nn != data[10]) { nuocx = 2; }
    }
    var phone = document.getElementById("userphone").value;
    var cod = document.getElementById("COD").value.replace(/\./g, '').replace(/,/g, '').trim();
    var kg = document.getElementById("KG").value;
    var diachi = titleCase(document.getElementById("diachi").value);
    var label = document.getElementById("labelkh").value;
    var note = document.getElementById("note").value;
    var realfbid = document.getElementById("realfbid").value;
    if (!isNumeric(cod)) cod = 0;
    if (!isNumeric(kg)) kg = 0;
    if (label == 'Xóa') label = '';

    var oldCheck = (parseInt(data[15]) || 0) ? 1 : 0;
    if ((phone == data[2]) && (diachi == data[3]) && (label == data[4]) && (note == data[6]) && nn == data[10] && checknote == oldCheck) {
        return;
    }

    table.rows().every(function (rowIdx) {
        if (this.data()[0] == userid) {
            if (oldphone.length > 0) {
                this.cell(rowIdx, 1).data(this.cell(rowIdx, 1).data().replaceAll(oldphone, phone));
                oldphone = phone;
            } else {
                this.cell(rowIdx, 1).data(this.cell(rowIdx, 1).data() + `<br><span class="label label--pink" onclick="CP('${phone}')"><b>${phone}</b><a href="tel:${phone}">📱</a></span>`);
            }
            if (nuocx == 1 && !this.cell(rowIdx, 1).data().includes('Nước ngoài')) {
                this.cell(rowIdx, 1).data(this.cell(rowIdx, 1).data() + `<span class="label label--lightpink">Nước ngoài</span>`);
            } else if (nn != 'Nước ngoài') {
                this.cell(rowIdx, 1).data(this.cell(rowIdx, 1).data().split(`<span class="label label--lightpink">Nước ngoài</span>`)[0]);
            }
            if (data[4] && data[4].length > 0) {
                var oldBadge = `<span class="label label--${GetLabelBadgeClass(data[4])}">${data[4]}</span>`;
                this.cell(rowIdx, 1).data(this.cell(rowIdx, 1).data().split(oldBadge).join(''));
            }
            if (label && label.length > 0) {
                var newBadge = `<span class="label label--${GetLabelBadgeClass(label)}">${label}</span>`;
                if (phone.length > 0) {
                    this.cell(rowIdx, 1).data(this.cell(rowIdx, 1).data() + newBadge);
                } else {
                    this.cell(rowIdx, 1).data(this.cell(rowIdx, 1).data() + `<br>` + newBadge);
                }
            }
            this.cell(rowIdx, 2).data(phone);
            this.cell(rowIdx, 3).data(diachi);
            this.cell(rowIdx, 4).data(label);
            this.cell(rowIdx, 6).data(note);
            this.cell(rowIdx, 10).data(nn);
            this.cell(rowIdx, 15).data(checknote);
            this.cell(rowIdx, 16).data(cod);
            this.cell(rowIdx, 17).data(kg);
        }
    });
    table.draw(false);

    var newColor = GetLabelColor(label);
    table.rows().every(function (rowIdx) {
        if (this.data()[0] == userid) {
            $(this.cell(rowIdx, 1).node()).css('color', newColor);
            $(this.cell(rowIdx, 4).node()).css('color', newColor);
        }
    });

    ShowCenterToast('primary', 'Đã cập nhật thông tin khách hàng.', 3000);

    $.ajax({
        url: "/updateuser",
        method: "POST",
        data: { phone: phone, diachi: diachi, label: label, note: note, userid: userid, nn: nn, realfbid: realfbid, checknote: checknote, cod: cod, kg: kg },
        dataType: "JSON"
    });
    nuocx = 0; cn = 0;
}

$("#tenkhach").on("keydown", function (e) {
    var keyCode = (e.keyCode ? e.keyCode : e.which);
    if (keyCode == 13) {
        SearchKhach();
    }
});
function getRowIdx() {
    return $('#tblkhachhang').DataTable().cell({
        focused: true
    }).index().row;
}
function isNumeric(n) {
    return !isNaN(parseFloat(n)) && isFinite(n);
}
function UpdateRealFBID() {
    var x = $('#tblkhachhang').DataTable().row(getRowIdx()).data();
    if (x[19] == null || x[19] == '') {
        return;
    }
    $.ajax({
        url: "/getrealfbid",
        method: "POST",
        data: { phone: document.getElementById("userphone").value, userid: document.getElementById("userid").value, tag: x[19] },
        dataType: "JSON",
        success: function (x) {
            console.log(x.data);
        }
    });
}

var initkey = 0;
function InItKeys() {
    var t = $('#tblkhachhang').DataTable();
    t.on('key-focus', function (e, datatable, cell) {
        removeopt();
        var x = datatable.row(cell.index().row).data();
        oldphone = x[2];
        document.getElementById("fbname").value = x[11];
        document.getElementById("userphone").value = x[2];
        document.getElementById("diachi").value = x[3];
        document.getElementById("note").value = x[6];
        document.getElementById("labelkh").value = x[4];
        document.getElementById("aka").value = x[9];
        document.getElementById("realfbid").value = x[12];
        const userIdField = document.getElementById('userid');
        const exchange = document.getElementById('customerJtExchange');
        if (exchange && userIdField.value !== String(x[0])) exchange.checked = false;
        userIdField.value = x[0];
        //document.getElementById("COD").value = 0;
        var kgInput = document.getElementById("KG");
        kgInput.value = kgInput.defaultValue;
        if (x[15] == 1) {
            document.getElementById("checknote").checked = true;
            ShowImportant('Quan trọng', x[6]);
        } else {
            document.getElementById("checknote").checked = false;
        }
        if (x[10] == 'Nước ngoài') {
            $('#nuocngoaix').bootstrapToggle('on', true);
        } else {
            $('#nuocngoaix').bootstrapToggle('off', true);
        }
        FillDiaChi();
    }).on('key', function (e, datatable, keyCode, cell, originalEvent) {
        var x = datatable.row(cell.index().row).data();
        if ($('#viettelnotetext').is(':focus') || $('#message-input').is(':focus') || $('#notescan').is(':focus') || $('#diachiviettel').is(':focus') || $('#diachimodal').is(':focus') || $('#tblkhachhang_filter input').is(':focus') || $('#MessToSend').is(':focus') || $('#OrderNote').is(':focus') || $('#tenkhach').is(':focus') || $('#fbname').is(':focus') || $('#userphone').is(':focus') || $('#diachi').is(':focus') || $('#note').is(':focus')) {
            return;
        }
        if (keyCode == 67) {
            navigator.clipboard.writeText(x[11]);
        } else if (keyCode == 77) {
            const link = document.createElement('a');
            link.href = 'javascript:void(0);';
            link.dataset.customerId = x[0];
            link.dataset.customerName = x[11];
            link.dataset.senderPageId = x[8];
            link.className = 'open-message-modal';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        } else if (keyCode == 80) {
            window.OpenFacebookGraphConversationFromIds(x[8], x[0], x[11]);
        } else if (keyCode == 85) {
            UpdatePsid(x[0]);
        } else if (keyCode == 78) {
            //Nút N
        }
        //console.log(keyCode);
    });
    initkey = 1;
}
function UpdateDCLD(dccu, dcmoi) {
    $.ajax({
        url: "/updatediachilendon",
        method: "POST",
        data: { dccu: dccu, dcmoi: dcmoi },
        dataType: "JSON",
        success: function (data) {
            console.log('done')
        }
    });
}
function FixAddress() {
    $.ajax({
        url: "/fixaddress",
        method: "POST",
        data: {},
        dataType: "JSON",
        success: function (data) {
        }
    });
}
function UpdatePsid(uid) {
    var x = $('#tblkhachhang').DataTable().row(getRowIdx()).data();
    $.ajax({
        url: '/updateuserpsid', method: 'POST', data: { psid: x[0], pageid: x[8] }, dataType: 'JSON',
        success: function (data) {
            const avatarUrl = data && data.data && data.data.picture && data.data.picture.data ? data.data.picture.data.url : '';
            const avatar = document.getElementById(String(uid));
            if (avatar && avatarUrl) avatar.src = avatarUrl;
            if (data.avatarSaved === false) ShowCenterToast('warning', 'Đã cập nhật tên nhưng không tải được avatar: ' + (data.avatarError || ''), 4500);
            else if (data.avatarAvailable === false) ShowCenterToast('warning', 'Đã cập nhật tên; Facebook không cấp avatar cho khách này.', 4500);
            else ShowCenterToast('success', 'Đã cập nhật thông tin khách.', 3000);
        },
        error: function (xhr) {
            const body = xhr.responseJSON || {}, message = body.error || 'Không cập nhật được thông tin khách';
            const code = body.graphCode, subcode = body.graphSubcode;
            ShowCenterToast('danger', message + (code ? ' (Facebook ' + code + (subcode ? '/' + subcode : '') + ')' : ''), 5000);
        }
    });
}

function SearchKhach() {
    var stringforsearch = s.value;
    if (stringforsearch.length < 2) {
        return;
    }
    if ($.fn.dataTable.isDataTable('#tblkhachhang')) {
        $('#tblkhachhang').DataTable().destroy();
    }
    $.ajax({
        url: "/getuserinfo",
        method: "POST",
        data: { stringforsearch: stringforsearch },
        dataType: "JSON",
        success: function (data) {
            var html = '';
            var zzzlabel = '';
            if (data.data.length > 0) {
                for (var i = 0; i < data.data.length; i++) {
                    if (data.data[i].realfbid == data.data[i].userid) {
                        continue;
                    }
                    var note = data.data[i].note;
                    if (note === undefined || note === null || note == 'null') {
                        note = '';
                    }
                    var aka = data.data[i].aka;
                    var idpage = data.data[i].pageid;
                    var buttonpage1, buttonpage2;
                    if (aka == null) {
                        aka = '';
                    }
                    var xlabel = data.data[i].label;
                    var phone = data.data[i].phone;
                    var diachi = data.data[i].diachi;
                    if (diachi === null) { diachi = '' }
                    var name = `<img id='${data.data[i].userid}' src='/images/ava/${data.data[i].userid}.jpg' class="avatar"><b onclick="CP('${data.data[i].fbname}')">${data.data[i].fbname}</b>`;
                    if (diachi > 0) {
                        name = name + `<svg width="20px" height="20px" viewBox="0 0 512 512" version="1.1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" fill="currentColor"><g id="SVGRepo_bgCarrier" stroke-width="0"></g><g id="SVGRepo_tracerCarrier" stroke-linecap="round" stroke-linejoin="round"></g><g id="SVGRepo_iconCarrier"><g id="Page-1" stroke="none" stroke-width="1" fill="none" fill-rule="evenodd"> <g id="location-outline" fill="currentColor" transform="translate(106.666667, 42.666667)"> <path d="M149.333333,7.10542736e-15 C231.807856,7.10542736e-15 298.666667,66.8588107 298.666667,149.333333 C298.666667,176.537017 291.413333,202.026667 278.683512,224.008666 C270.196964,238.663333 227.080238,313.32711 149.333333,448 C71.5864284,313.32711 28.4697022,238.663333 19.9831547,224.008666 C7.25333333,202.026667 2.84217094e-14,176.537017 2.84217094e-14,149.333333 C2.84217094e-14,66.8588107 66.8588107,7.10542736e-15 149.333333,7.10542736e-15 Z M149.333333,85.3333333 C113.987109,85.3333333 85.3333333,113.987109 85.3333333,149.333333 C85.3333333,184.679557 113.987109,213.333333 149.333333,213.333333 C184.679557,213.333333 213.333333,184.679557 213.333333,149.333333 C213.333333,113.987109 184.679557,85.3333333 149.333333,85.3333333 Z" id="Combined-Shape"> </path> </g> </g> </g></svg>`;
                    }
                    if (data.data[i].akacount > 0 && phone) {
                        name = name + `<svg style="cursor:pointer" onclick="event.stopPropagation(); OpenAKAByPhone('${data.data[i].phone}','${data.data[i].userid}','${data.data[i].realfbid || ''}')" width="20px" height="20px" viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg" fill="currentColor" class="bi bi-people-fill"><title>Trùng SĐT - bấm để xem</title><path d="M7 14s-1 0-1-1 1-4 5-4 5 3 5 4-1 1-1 1H7zm4-6a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"></path><path fill-rule="evenodd" d="M5.216 14A2.238 2.238 0 0 1 5 13c0-1.355.68-2.75 1.936-3.72A6.325 6.325 0 0 0 5 9c-4 0-5 3-5 4s1 1 1 1h4.216z"></path><path d="M4.5 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"></path></svg>`;
                    }
                    if (idpage == '223266991771270') {
                        name = name + `<i class="bi bi-1-square"></i>`;
                        buttonpage1 = `<a href='https://business.facebook.com/latest/inbox/messenger?asset_id=223266991771270&selected_item_id=${data.data[i].realfbid}&mailbox_id=&thread_type=FB_MESSAGE' target="blank"><i class="bi bi-messenger"></i></a>`;
                        buttonpage2 = `<button type="button" class="btn btn-link p-0 open-facebook-graph-chat" title="Mở khung chat Messenger" data-page-id="${idpage}" data-psid="${data.data[i].userid}" data-name="${String(data.data[i].fbname || '').replace(/[&<>"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch]))}"><i class="bi bi-messenger"></i></button>`;
                    }
                    if (idpage == '102116919355833') {
                        name = name + `<i class="bi bi-2-square"></i>`;
                        buttonpage1 = `<a href='https://business.facebook.com/latest/inbox/messenger?asset_id=102116919355833&selected_item_id=${data.data[i].realfbid}&mailbox_id=&thread_type=FB_MESSAGE' target="blank"><i class="bi bi-messenger"></i></a>`;
                        buttonpage2 = `<button type="button" class="btn btn-link p-0 open-facebook-graph-chat" title="Mở khung chat Messenger" data-page-id="${idpage}" data-psid="${data.data[i].userid}" data-name="${String(data.data[i].fbname || '').replace(/[&<>"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch]))}"><i class="bi bi-messenger"></i></button>`;
                    }
                    if (data.data[i].nuocngoai == 'Nước ngoài') {
                        if (phone.length > 0) {
                            name = name + `<svg fill="currentColor" width="20px" height="20px" viewBox="0 0 32 32" version="1.1" xmlns="http://www.w3.org/2000/svg" stroke="currentColor" stroke-width="0.704"><g id="SVGRepo_bgCarrier" stroke-width="0"></g><g id="SVGRepo_tracerCarrier" stroke-linecap="round" stroke-linejoin="round"></g><g id="SVGRepo_iconCarrier"> <path d="M15.5 2c-8.008 0-14.5 6.492-14.5 14.5s6.492 14.5 14.5 14.5 14.5-6.492 14.5-14.5-6.492-14.5-14.5-14.5zM10.752 3.854c-0.714 1.289-1.559 3.295-2.113 6.131h-4.983c1.551-2.799 4.062-4.993 7.096-6.131zM3.154 10.987h5.316c-0.234 1.468-0.391 3.128-0.415 5.012h-6.060c0.067-1.781 0.468-3.474 1.159-5.012zM1.988 17.001h6.072c0.023 1.893 0.188 3.541 0.422 5.012h-5.29c-0.694-1.543-1.138-3.224-1.204-5.012zM3.67 23.015h4.977c0.559 2.864 1.416 4.867 2.134 6.142-3.046-1.134-5.557-3.336-7.111-6.142zM15.062 30.009c-1.052-0.033-2.067-0.199-3.045-0.46-0.755-1.236-1.736-3.363-2.356-6.534h5.401v6.994zM15.062 22.013h-5.578c-0.234-1.469-0.396-3.119-0.421-5.012h5.998v5.012zM15.062 15.999h-6.004c0.025-1.886 0.183-3.543 0.417-5.012h5.587v5.012zM15.062 9.985h-5.422c0.615-3.148 1.591-5.266 2.344-6.525 0.987-0.266 2.015-0.435 3.078-0.47v6.995zM29.003 15.999h-5.933c-0.025-1.884-0.182-3.544-0.416-5.012h5.172c0.693 1.541 1.108 3.23 1.177 5.012zM27.322 9.985h-4.837c-0.549-2.806-1.382-4.8-2.091-6.090 2.967 1.154 5.402 3.335 6.928 6.090zM16.063 2.989c1.067 0.047 2.102 0.216 3.092 0.493 0.751 1.263 1.72 3.372 2.331 6.503h-5.423v-6.996zM16.063 10.987h5.587c0.234 1.469 0.392 3.126 0.417 5.012h-6.004v-5.012zM16.063 17.001h5.998c-0.023 1.893-0.187 3.543-0.421 5.012h-5.577v-5.012zM16.063 29.991v-6.977h5.402c-0.617 3.152-1.591 5.271-2.343 6.512-0.978 0.272-2.005 0.418-3.059 0.465zM20.367 29.114c0.714-1.276 1.56-3.266 2.112-6.1h4.835c-1.522 2.766-3.967 4.95-6.947 6.1zM27.795 22.013h-5.152c0.234-1.471 0.398-3.119 0.423-5.012h5.927c-0.067 1.787-0.508 3.468-1.198 5.012z"></path> </g></svg><br><span class="label label--lightpink">${data.data[i].nuocngoai}</span>`;
                        } else {
                            name = name + `<svg fill="currentColor" width="20px" height="20px" viewBox="0 0 32 32" version="1.1" xmlns="http://www.w3.org/2000/svg" stroke="currentColor" stroke-width="0.704"><g id="SVGRepo_bgCarrier" stroke-width="0"></g><g id="SVGRepo_tracerCarrier" stroke-linecap="round" stroke-linejoin="round"></g><g id="SVGRepo_iconCarrier"> <path d="M15.5 2c-8.008 0-14.5 6.492-14.5 14.5s6.492 14.5 14.5 14.5 14.5-6.492 14.5-14.5-6.492-14.5-14.5-14.5zM10.752 3.854c-0.714 1.289-1.559 3.295-2.113 6.131h-4.983c1.551-2.799 4.062-4.993 7.096-6.131zM3.154 10.987h5.316c-0.234 1.468-0.391 3.128-0.415 5.012h-6.060c0.067-1.781 0.468-3.474 1.159-5.012zM1.988 17.001h6.072c0.023 1.893 0.188 3.541 0.422 5.012h-5.29c-0.694-1.543-1.138-3.224-1.204-5.012zM3.67 23.015h4.977c0.559 2.864 1.416 4.867 2.134 6.142-3.046-1.134-5.557-3.336-7.111-6.142zM15.062 30.009c-1.052-0.033-2.067-0.199-3.045-0.46-0.755-1.236-1.736-3.363-2.356-6.534h5.401v6.994zM15.062 22.013h-5.578c-0.234-1.469-0.396-3.119-0.421-5.012h5.998v5.012zM15.062 15.999h-6.004c0.025-1.886 0.183-3.543 0.417-5.012h5.587v5.012zM15.062 9.985h-5.422c0.615-3.148 1.591-5.266 2.344-6.525 0.987-0.266 2.015-0.435 3.078-0.47v6.995zM29.003 15.999h-5.933c-0.025-1.884-0.182-3.544-0.416-5.012h5.172c0.693 1.541 1.108 3.23 1.177 5.012zM27.322 9.985h-4.837c-0.549-2.806-1.382-4.8-2.091-6.090 2.967 1.154 5.402 3.335 6.928 6.090zM16.063 2.989c1.067 0.047 2.102 0.216 3.092 0.493 0.751 1.263 1.72 3.372 2.331 6.503h-5.423v-6.996zM16.063 10.987h5.587c0.234 1.469 0.392 3.126 0.417 5.012h-6.004v-5.012zM16.063 17.001h5.998c-0.023 1.893-0.187 3.543-0.421 5.012h-5.577v-5.012zM16.063 29.991v-6.977h5.402c-0.617 3.152-1.591 5.271-2.343 6.512-0.978 0.272-2.005 0.418-3.059 0.465zM20.367 29.114c0.714-1.276 1.56-3.266 2.112-6.1h4.835c-1.522 2.766-3.967 4.95-6.947 6.1zM27.795 22.013h-5.152c0.234-1.471 0.398-3.119 0.423-5.012h5.927c-0.067 1.787-0.508 3.468-1.198 5.012z"></path> </g></svg><br><span class="label label--lightpink">${data.data[i].nuocngoai}</span>`;
                        }
                    }
                    if (phone === null) { phone = '' }
                    if (phone.length > 0) {
                        name = name + `<br><span class="label label--pink" data-toggle="phone" onclick="CP('${phone}')"><b>${phone}</b><a href="tel:${phone}">📱</a></span>`;
                    }
                    if (xlabel.length > 0) {
                        if (xlabel.includes('Xả') || xlabel.includes('Bom')) {
                            zzzlabel = 'red';
                        } else if (xlabel.includes('Thân')) {
                            zzzlabel = 'green';
                        } else if (xlabel.includes('Có')) {
                            zzzlabel = 'orange';
                        } else if (xlabel.includes('Nước')) {
                            zzzlabel = 'lightpink';
                        }
                        if (phone.length > 0) {
                            name = name + `<span class="label label--${zzzlabel}">${xlabel}</span>`;
                        } else {
                            name = name + `<br><span class="label label--${zzzlabel}">${xlabel}</span>`;
                        }
                    }
                    var buttonchat = `<a href="javascript:void(0);" data-customer-id="${data.data[i].userid}" data-customer-name="${data.data[i].fbname}" data-sender-page-id="${data.data[i].pageid}" class="open-message-modal"><i class="bi bi-chat-square-text-fill"></i></a>`;
                    html += `
                                <tr>
                                    <td>${data.data[i].userid}</td>
                                    <td>${name}</td>
                                    <td>${phone}</td>
                                    <td>${diachi}</td>
                                    <td>${data.data[i].label}</td>
                                    <td>${data.data[i].fbnamex}</td>
                                    <td>${note}</td>
                                    <td>${buttonchat}${buttonpage1}${buttonpage2}</td>
                                    <td>${idpage}</td>
                                    <td>${aka}</td>
                                    <td>${data.data[i].nuocngoai}</td>
                                    <td>${data.data[i].fbname}</td>
                                    <td>${data.data[i].realfbid}</td>
                                    <td>${data.data[i].threadid}</td>
                                    <td></td>
                                    <td>${data.data[i].important}</td>
                                    <td>${data.data[i].cod}</td>
                                    <td>${data.data[i].kg}</td>
                                    <td>${data.data[i].id}</td>
                                    <td>${data.data[i].tag}</td>
                                </tr>
                                `;

                }
            }
            $('#tblkhachhang tbody').html(html);
            $('#tblkhachhang').DataTable(
                {
                    keys: {
                        blurable: false,
                    },

                    language: {
                        "decimal": "",
                        "emptyTable": "Chưa có dữ liệu",
                        "info": "Hiển thị _START_ tới _END_ trong tổng số _TOTAL_ khách hàng.",
                        "infoEmpty": "Không có khách nào",
                        "infoFiltered": "(lọc trong _MAX_ khách hàng)",
                        "infoPostFix": "",
                        "thousands": ".",
                        "lengthMenu": "Hiển thị _MENU_ khách hàng",
                        "loadingRecords": "Đang tải...",
                        "processing": "Đang xử lý",
                        "search": "Tìm kiếm:",
                        "zeroRecords": "Không tìm thấy khách hàng nào",
                        "paginate": {
                            "first": "Đầu tiên",
                            "last": "Cuối cùng",
                            "next": "Tới",
                            "previous": "Lùi"
                        },
                        "aria": {
                            "sortAscending": ": activate to sort column ascending",
                            "sortDescending": ": activate to sort column descending"
                        },
                        "select": {
                            "rows": {
                                "1": " - Đang chọn 1 khách.",
                                "_": " - Đang chọn %d khách."
                            }
                        },
                    },
                    lengthChange: false,
                    pageLength: ROWS_PER_LOAD, // kéo xuống thì thêm, xem ShowMoreRows
                    columnDefs: [
                        { target: 0, visible: false, searchable: false },
                        {
                            target: 1,
                            createdCell: function (td, cellData, rowData, row, col) {
                                if (cellData.length > 0) {
                                    if (rowData[4].includes('Xả') || rowData[4].includes('Bom')) { $(td).css('color', 'red') }
                                    else if (rowData[4].includes('Nước')) { $(td).css('color', '#F333FF') }
                                    else if (rowData[4].includes('Có')) { $(td).css('color', '#F47803') }
                                    else if (rowData[4].includes('Thân')) { $(td).css('color', 'green') }
                                }
                            }
                        },
                        { target: 2, visible: false },
                        { target: 3, visible: false },
                        {
                            target: 4,
                            searchable: false,
                            createdCell: function (td, cellData, rowData, row, col) {
                                if (cellData.length > 0) {
                                    if (rowData[4].includes('Xả') || rowData[4].includes('Bom')) { $(td).css('color', 'red') }
                                    else if (rowData[4].includes('Nước')) { $(td).css('color', '#F333FF') }
                                    else if (rowData[4].includes('Có')) { $(td).css('color', '#F47803') }
                                    else if (rowData[4].includes('Thân')) { $(td).css('color', 'green') }
                                }
                            },
                            visible: false,
                        },
                        { target: 5, visible: false },
                        { target: 6, visible: false, searchable: false },
                        { target: 7, visible: true, searchable: false },
                        { target: 8, visible: false, searchable: false },
                        { target: 9, visible: false, searchable: false },
                        { target: 10, visible: false, searchable: false },
                        { target: 11, visible: false, searchable: false },
                        { target: 12, visible: false, searchable: false },
                        { target: 13, visible: false, searchable: false },
                        { target: 14, visible: false, searchable: false },
                        { target: 15, visible: false, searchable: false },
                        { target: 16, visible: false, searchable: false },
                        { target: 17, visible: false, searchable: false },
                        { target: 18, visible: false, searchable: false },
                        { target: 19, visible: false, searchable: false },
                    ],
                    order: [5, 'asc'],
                }
            );
            if (initkey === 0) {
                InItKeys();
            }
            $('#tblkhachhang tbody td:eq(0)').click();
        }
    });
}
function MakeUpCol7() {
    var table = $('#tblkhachhang').DataTable();
    table.rows().every(function (rowIdx, tableLoop, rowLoop) {
        if (table.cell(rowIdx, 8).data() == '223266991771270') {
            table.cell(rowIdx, 7).data(table.cell(rowIdx, 7).data() + `<a onclick="ChatBox('${table.cell(rowIdx, 14).data()}','223266991771270','${table.cell(rowIdx, 12).data()}','${table.cell(rowIdx, 2).data()}', '')"><i class="bi bi-envelope-fill"></i></a><a onclick="ChatBox('${table.cell(rowIdx, 15).data()}','102116919355833','${table.cell(rowIdx, 12).data()}','${table.cell(rowIdx, 2).data()}', '')"><i class="bi bi-envelope-fill"></i></a>`);
        } else {
            table.cell(rowIdx, 7).data(table.cell(rowIdx, 7).data() + `<a onclick="ChatBox('${table.cell(rowIdx, 14).data()}','102116919355833','${table.cell(rowIdx, 12).data()}','${table.cell(rowIdx, 2).data()}', '')"><i class="bi bi-envelope-fill"></i></a><a onclick="ChatBox('${table.cell(rowIdx, 15).data()}','223266991771270','${table.cell(rowIdx, 12).data()}','${table.cell(rowIdx, 2).data()}', '')"><i class="bi bi-envelope-fill"></i></a>`);
        }
    }).draw(false);
}
function CP(x) {
    navigator.clipboard.writeText(x);
}
function CopyPhoneF() {
    var copyText = document.getElementById("userphone");
    copyText.select();
    copyText.setSelectionRange(0, 99999);
    navigator.clipboard.writeText(copyText.value);
}

var orderadd = document.getElementById('diachilendon');
var donhang = document.getElementById('donhangdalen');
function removeopt() {
    removeOptions(orderadd);
    removeOptions(donhang);
}
function removeOptions(selectElement) {
    var i, L = selectElement.options.length - 1;
    for (i = L; i >= 0; i--) {
        selectElement.remove(i);
    }
}

function AddDiaChi() {
    var x = $('#tblkhachhang').DataTable().row(getRowIdx()).data();
    var diachi = titleCase(document.getElementById('diachi').value.trim());
    var phone = document.getElementById('userphone').value.trim();
    var fbnamex = document.getElementById('fbname').value;
    var userid = document.getElementById('userid').value;

    window.fbnamex = fbnamex;
    window.khid = x[18];
    window.userid = userid;

    if (phone.length !== 10 && !(phone.length === 11 && phone.startsWith("02"))) {
        ShowAlertModal('Sai số điện thoại, kiểm tra lại');
        return;
    }
    if (diachi.length < 10) {
        ShowAlertModal('Địa chỉ phải trên 10 ký tự');
        return;
    }

    $.ajax({
        url: "/checkaddress",
        method: "POST",
        data: { name: fbnamex, phone: phone, diachi: diachi, khid: x[18], userid: userid },
        dataType: "JSON",
        success: function (data) {
            if (data.hasOwnProperty('error')) {
                ShowCenterToast('danger', data.error, 4000);
                return;
            }

            const select = document.getElementById('diachilendon');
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

            select.appendChild(opt);
            select.value = opt.value;
            //OnUpdateUser();
            if (!data.jtready && data.jtSuggest && data.id && typeof OpenJTPickerForOpt === 'function') {
                opt.dataset.sugtinh = data.jtSuggest.tinhjt || '';
                opt.dataset.sughuyen = data.jtSuggest.huyenjt || '';
                OpenJTPickerForOpt(opt);
                ShowCenterToast('warning', 'J&T chưa nhận địa chỉ này, chọn Tỉnh/Huyện/Xã bên dưới', 4000);
            } else {
                ShowAlertModal(`GB: ${diachi}\nViettel: ${data.adx}`,'success');
            }

            document.getElementById('diachi').value = diachi;
        }
    });
}

function FillDiaChi() {
    var x = $('#tblkhachhang').DataTable().row(getRowIdx()).data();
    window.fbnamex = x[11];
    window.khid = x[18];
    window.userid = x[0];

    const select = document.getElementById('diachilendon');
    removeOptions(select);

    $.ajax({
        url: "/getdiachilendon",
        method: "POST",
        data: { phone: x[2], userid: x[0] },
        dataType: "JSON",
        success: function (data) {
            for (var i = 0; i < data.data.length; i++) {
                var item = data.data[i];
                var opt = document.createElement('option');
                opt.value = item.id;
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

            if (select.options.length > 0) {
                const firstOpt = select.options[0];
                if (firstOpt.dataset.jtready === '0' && !firstOpt.disabled) {
                    AutoValidateJT(firstOpt);
                }
            }
            select.onchange = function () {
                const opt = this.options[this.selectedIndex];
                if (opt && opt.dataset.jtready === '0' && !opt.disabled) {
                    AutoValidateJT(opt);
                }
            };
        }
    });

    LoadDonHangDaLen(x[0]);
}

var DONHANG_DEFAULT_LIMIT = 5;

function LoadDonHangDaLen(userid, limit = DONHANG_DEFAULT_LIMIT) {
    var donhang = document.getElementById('donhangdalen');
    if (!donhang || !userid) return;

    var params = { userid: userid };
    if (Number.isInteger(limit) && limit > 0) {
        params.limit = limit;
    }

    $.ajax({
        url: "/getuserorder",
        method: "POST",
        data: params,
        dataType: "JSON",
        success: function (data) {
            if (document.getElementById('userid').value !== String(userid)) return;
            removeOptions(donhang);
            const orders = params.limit ? data.data.slice(0, params.limit) : data.data;
            for (const order of orders) {
                let date = String(order.date || '').substring(9);
                if (order.realorderid.includes('1P1')) {
                    date = '[1P] ' + date;
                }
                const statustext = GBOrderStatus.get(order.provider, order.statuscode, order.statustext || 'TK Cũ').label;
                AddOptions(donhang, order.realorderid,
                    date + " - " + order.name + " - " + Number(order.cod || 0).toLocaleString() + "đ [" + order.kg + " KG] [" + statustext + "]");
            }

            var btnAll = document.getElementById('btnxemtatcadon');
            if (btnAll) {
                var conLai = params.limit && data.data.length >= params.limit;
                btnAll.style.display = conLai ? '' : 'none';
            }
        }
    });
}

(function injectXemTatCaDonButton() {
    var observer;
    function tryInject() {
        if (document.getElementById('btnxemtatcadon')) {
            if (observer) observer.disconnect();
            return;
        }
        var donhangSelect = document.getElementById('donhangdalen');
        if (!donhangSelect) return;

        var btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'btnxemtatcadon';
        btn.className = 'btn btn-outline-secondary';
        btn.title = 'Xem tất cả đơn hàng';
        btn.innerHTML = '<i class="bi bi-list-ul"></i>';
        btn.style.display = 'none';
        btn.onclick = function () {
            var uid = window.userid || document.getElementById('userid').value;
            LoadDonHangDaLen(uid, null);
        };

        donhangSelect.insertAdjacentElement('afterend', btn);
        if (observer) observer.disconnect();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', tryInject);
    } else {
        tryInject();
    }
    observer = new MutationObserver(tryInject);
    observer.observe(document.body, { childList: true, subtree: true });
})();
window.saveFile = function saveFile() {
    $.ajax({
        url: "/getdonhangjt",
        method: "POST",
        data: {},
        dataType: "JSON",
        success: function (data) {
            const order = eval("[" + data.data + "]");
            var opts = [{ sheetid: 'Danh sách Lên đơn', header: true }];
            alasql('SELECT * INTO XLSX("Len_Don_JT.xlsx",?) FROM ?',
                [opts, [order]]);
        }
    });
}
window.saveFileVT = function saveFileVT() {
    $.ajax({
        url: "/getdonhangvt",
        method: "POST",
        data: {},
        dataType: "JSON",
        success: function (data) {
            const order = eval("[" + data.data + "]");
            var opts = [{ sheetid: 'Danh sách Lên đơn', header: true }];
            alasql('SELECT * INTO XLSX("Len_Don_Viettel.xlsx",?) FROM ?',
                [opts, [order]]);
        }
    });
}
function CopyNameF() {
    var copyText = document.getElementById("fbname");
    copyText.select();
    copyText.setSelectionRange(0, 99999);
    navigator.clipboard.writeText(copyText.value);
}
function SelectAll() {
    var searchtext = document.getElementById("tenkhach");
    searchtext.select();
    searchtext.setSelectionRange(0, 99999);
}

async function handleRowDoubleClick(rowElement) {
    var data = $('#tblkhachhang').DataTable().row(rowElement).data();
    if (!data) return;

    var nameHtml = data[1];
    var customerName = document.createElement('template');
    customerName.innerHTML = data[11] ?? '';
    var phone = data[2] ? data[2].trim() : "";
    var idKhachHang = data[18];

    var avatarUrl = $('<div>').html(nameHtml).find('img').attr('src') || "";

    if (!avatarUrl) {
        avatarUrl = window.location.origin + `/images/ava/${data[0]}.jpg`;
    } else if (avatarUrl.startsWith('/')) {
        avatarUrl = window.location.origin + avatarUrl;
    }

    var printData = {
        date: ToDay(),
        name: customerName.content.textContent.trim(),
        phone: phone,
        comment: "",
        gia: "",
        id: idKhachHang,
        avabase64: avatarUrl,
        address: data[3],
        region: data[10]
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
                    heightMm: 297,
                    marginTopPx: -5
                }
            })
        })
            .then(r => r.json())
            .then(res => {
                if (res.success);
            });
    } else {
        console.error("Lỗi server tạo PDF:", resPdf.message);
    }
}

$('#tblkhachhang tbody').on('dblclick', 'tr', function () {
    handleRowDoubleClick(this);
});

let lastTap = 0;
$('#tblkhachhang tbody').on('touchend', 'tr', function (e) {
    let currentTime = new Date().getTime();
    let tapLength = currentTime - lastTap;

    if (tapLength < 300 && tapLength > 0) {
        e.preventDefault();
        handleRowDoubleClick(this);
    }
    lastTap = currentTime;
});

let phoneTimer = null;
let lastLoadedPhone = '';

$(document).off('blur change input', '#userphone')
    .on('change', '#userphone', function () {
        const newPhone = this.value.trim();
        if (!newPhone || newPhone === lastLoadedPhone) return;

        clearTimeout(phoneTimer);
        phoneTimer = setTimeout(() => {
            lastLoadedPhone = newPhone;
            OnUpdateUser();
            loadDiaChiByPhone(newPhone);
        }, 350);
    });

function loadDiaChiByPhone(phone) {
    const selDiaChi = document.getElementById('diachilendon');
    const selDon = document.getElementById('donhangdalen');
    if (!phone || !selDiaChi) return;

    window.userid = document.getElementById('userid').value;

    selDiaChi.innerHTML = '<option>Đang tải...</option>';
    if (selDon) selDon.innerHTML = '';

    $.ajax({
        url: "/getdiachilendon",
        method: "POST",
        data: { phone: phone, userid: window.userid },
        dataType: "JSON",
        success: function (res) {
            selDiaChi.innerHTML = '';
            if (!res.data || res.data.length === 0) {
                selDiaChi.innerHTML = '<option>Chưa có địa chỉ cho SĐT này</option>';
                ShowCenterToast('warning', 'Không tìm thấy địa chỉ', 3000);
                return;
            }
            res.data.forEach(function (item) {
                const opt = document.createElement('option');
                opt.value = item.id;
                opt.text = (item.jtready ? '✅ ' : '⚠️ ') + item.address;
                opt.dataset.address = item.address || '';
                opt.dataset.jtready = item.jtready ? '1' : '0';
                opt.dataset.xa = item.xa || '';
                opt.dataset.huyen = item.huyen || '';
                opt.dataset.tinh = item.tinh || '';
                opt.dataset.xajt = item.xajt || '';
                opt.dataset.huyenjt = item.huyenjt || '';
                opt.dataset.tinhjt = item.tinhjt || '';
                opt.dataset.dbid = item.id;
                selDiaChi.appendChild(opt);
            });

            const firstOpt = selDiaChi.options[0];
            if (firstOpt && firstOpt.dataset.jtready === '0') {
                AutoValidateJT(firstOpt);
            }

            selDiaChi.onchange = function () {
                const opt = this.options[this.selectedIndex];
                if (opt && opt.dataset.jtready === '0' && !opt.disabled) {
                    AutoValidateJT(opt);
                }
            };

            ShowCenterToast('info', res.data.length + ' địa chỉ cho ' + phone, 2500);
        },
        error: function (xhr) {
            console.error('Lỗi load địa chỉ:', xhr);
            selDiaChi.innerHTML = '<option>Lỗi tải</option>';
        }
    });
}

// ===== Kéo xuống xem thêm 20 khách =====
function ShowMoreRows() {
    if (!$.fn.dataTable.isDataTable('#tblkhachhang')) return;
    var table = $('#tblkhachhang').DataTable();
    var info = table.page.info();
    if (info.end < info.recordsDisplay) table.page.len(info.length + ROWS_PER_LOAD).draw(false);
}
var moreRows = document.getElementById('khachhangMore');
moreRows.addEventListener('click', ShowMoreRows);
var checkMoreRows = GB.autoMore(moreRows);
$('#tblkhachhang').on('draw.dt', function () {
    var info = $('#tblkhachhang').DataTable().page.info();
    moreRows.hidden = info.end >= info.recordsDisplay;
    checkMoreRows();
});
// Bấm mũi tên tới gần dòng cuối cũng thêm khách, trước khi bảng kịp nhảy sang trang khác.
$('#tblkhachhang').on('key-focus.dt', function (event, table, cell) {
    var position = table.rows({ search: 'applied', order: 'applied' }).indexes().indexOf(cell.index().row);
    if (position >= table.page.info().length - 3) setTimeout(ShowMoreRows, 0);
});

// ===== Khung 1 trang =====
GB.keepRow('#tblkhachhang', '/khachhang', 0);

function ApplyCarrier() {
    var btn = document.getElementById('btnlendonkh');
    var jt = window.ACTIVE_CARRIER === 'jt';
    var name = jt ? 'J&T' : window.ACTIVE_CARRIER === 'viettel' ? 'Viettel' : 'Lên đơn';
    if (btn) {
        btn.title = 'Lên đơn ' + name;
        btn.innerHTML = '<i class="bi bi-box-seam"></i> ' + gbEscapeText(name);
    }
    var kg = document.getElementById('KG');
    var untouched = kg.value === kg.defaultValue;
    kg.defaultValue = jt ? '2' : '1';
    if (untouched) kg.value = kg.defaultValue;
    document.getElementById('customerJtExchangeBox').hidden = !jt;
    if (!jt) document.getElementById('customerJtExchange').checked = false;
}
// Đổi hãng mặc định trong Quản trị thì nút lên đơn ở đây đổi theo ngay.
document.addEventListener('gb:carrier', ApplyCarrier);
ApplyCarrier();
var shownOnce = false;
GB.onShow('/khachhang', function () {
    // Máy khác có thể vừa đổi hãng mặc định: hỏi lại server, getPart tự cập nhật.
    if (shownOnce) GB.getPart('/khachhang').catch(function (error) { console.error(error); });
    shownOnce = true;
    // Kết quả tìm về lúc đang ở mục khác thì chưa chọn được dòng nào.
    if ($.fn.dataTable.isDataTable('#tblkhachhang') && !$('#tblkhachhang').DataTable().cell({ focused: true }).any()) {
        $('#tblkhachhang tbody td:eq(0)').click();
    }
});

// Safari tự tải lại tab để lâu: tìm lại đúng khách đang xem.
var searchToRestore = null;
GB.remember('/khachhang', function () {
    if (searchToRestore) return searchToRestore;
    if (s.value.length < 2 || !$.fn.dataTable.isDataTable('#tblkhachhang')) return null;
    return { search: s.value, row: GB.selectedRow('#tblkhachhang', 0) };
}, function (saved) {
    searchToRestore = saved;
    s.value = saved.search;
    $('#tblkhachhang').one('init.dt', function () {
        setTimeout(function () {
            searchToRestore = null;
            GB.selectRow('#tblkhachhang', 0, saved.row);
        }, 0);
    });
    SearchKhach();
});

Object.assign(window, {
    handleCheckDonHang, handleInLaiDon, OnUpdateUser, SearchKhach, SelectAll, UpdateRealFBID, AddDiaChi, CopyNameF, CopyPhoneF, CP, FixAddress, UpdateDCLD, MakeUpCol7
});
})();
