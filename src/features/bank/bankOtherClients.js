'use strict';
function create(config){
 switch(config.bank){
 case 'acb':return new (require('./bankAcb').Acb)(config);
 case 'ocb':case 'techcombank':return new (require('./bankBackbase').Backbase)(config);
 case 'vietinbank':return new (require('./bankVietinbank').Vietinbank)(config);
 case 'vietcombank':return new (require('./bankVcb').Vcb)(config);
 default:throw Object.assign(new Error('Invalid bank'),{code:'INVALID_BANK'});
 }
}
module.exports={create};
