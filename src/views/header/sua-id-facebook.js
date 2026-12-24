
  $(document).ready(function () {
    $('[data-toggle="tooltip"]').tooltip();
  });
  function GetToken() {
    document.getElementById("btngettoken").disabled = true;
    document.getElementById("btngettoken").innerHTML = '<span class="spinner-grow" style="width: 0.8rem; height: 0.8rem;" role="status"></span>&nbsp;Get Token';
    $.ajax({
      url: "/gettoken",
      method: "POST",
      dataType: "JSON",
      success: function (data) {
        if (data.data.hasOwnProperty('error')) {
          ShowCenterToast('danger', data.data.error, 3000);
        }
        $('#overlay').modal('show');
        setTimeout(function () {
          $('#overlay').modal('hide');
        }, 3000);
        //alert(data.data[0].access_token);
        document.getElementById("btngettoken").disabled = false;
        document.getElementById("btngettoken").innerHTML = 'Get Token';
      }
    });
  };

  function ShowEditRealID() {
    var table = $('#tblkhachhang').DataTable();
    var data = table.row(table.cell({ focused: true }).index().row).data();
    document.getElementById("notetoshow").insertAdjacentHTML("afterend",
      `<div class="modal" tabindex="-1" role="dialog" id="modalupdaterealid">
    <div class="modal-dialog" role="document">
    <div class="modal-content rounded-4 shadow">
    <div class="modal-header p-5 pb-4 border-bottom-0">
      <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
    </div>
    <form id="myForm">
    <div class="modal-body p-5 pt-0">
    
    <div class="row mt-2">
        <div class="col-md-12">
            <div class="input-group mb-3">
                <span class="input-group-text"><i class="bi bi-credit-card"></i></span>
                <input type="text" id="realfbidtoupdate" class="form-control input-sm">
            </div>
        </div>
    </div>
    <div class="row mt-2">
                        <div class="text-center"><button class="btn btn-primary" type="button"
                                onclick="UpdateRealID('${data[0]}')">Lưu</button></div>
                    </div>
                    </form>
    </div>
  </div>`);
    const realfbidtoupdate = document.getElementById('realfbidtoupdate');
    function handleInputLive() {
      document.getElementById('realfbidtoupdate').value = document.getElementById('realfbidtoupdate').value.split('selected_item_id=').pop().split('&')[0];
    }
    realfbidtoupdate.addEventListener('input', handleInputLive);
    document.getElementById("realfbidtoupdate").value = data[12];
    if (numx == 0) {
      $('#modalupdaterealid').modal('show');
      numx = 1;
    }
    $('#modalupdaterealid').on('hidden.bs.modal', function () {
      numx = 0
      var div = document.getElementById('modalupdaterealid');
      div.remove();
    });
  }
  function UpdateRealID(userid) {
    var realfbid = document.getElementById("realfbidtoupdate").value;
    if (!isNumeric(realfbid) || realfbid.length < 3) {
      ShowCenterToast('danger', 'Must be number', 3000);
      return;
    }
    $.ajax({
      url: "/updaterealfbid",
      method: "POST",
      dataType: "JSON",
      data: { userid: userid, realfbid: realfbid },
      success: function (data) {
        if (data.data.hasOwnProperty('error')) {
          ShowCenterToast('danger', data.data.error, 3000);
        } else {
          document.getElementById("realfbid").value = realfbid;
          ShowCenterToast('success', 'Done', 3000);
        }
        $('#modalupdaterealid').modal('hide');
      }
    });
  }
  
