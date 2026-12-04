'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
const accounts = require('./bankAccountStore');
const {BANKS,bankCode}=require('./bankCatalog');
const STATE_DIR = process.env.BANK_STATE_DIR || path.join(os.homedir(), '.local/state/gb-bank-reader');
const {createRepository, validateFilters} = require('./bankTransactionRepository');
const repository = createRepository(require('../configs/DBConnection'));
async function readerStatus(dir = STATE_DIR) {
    try {
        const raw = JSON.parse(await fs.readFile(path.join(dir, 'status.json'), 'utf8'));
        const lastSuccess = Number.isFinite(Date.parse(raw.lastSuccess)) ? raw.lastSuccess : null;
        return {accounts: Array.isArray(raw.accounts) ? raw.accounts.map(a => ({id: String(a.id), bank: String(a.bank || 'mb'), state: String(a.state), lastSuccess: a.lastSuccess || null})) : [], state: String(raw.state || 'unknown'), account: /^\*{3}\d{4}$/.test(raw.account || '') ? raw.account : '',
            lastSuccess, stale: !lastSuccess || Date.now() - Date.parse(lastSuccess) > 180000};
    } catch (error) {if (error.code === 'ENOENT') return {state: 'not_started', account: '', lastSuccess: null, stale: true}; throw error;}
}
async function list(req, res) {
    res.set('Cache-Control', 'no-store, private');
    try {
        const filters = validateFilters(req.query);
        const [result, reader, configured, recorded] = await Promise.all([
            repository.history(filters), readerStatus(), accounts.listAccounts(), repository.accountChoices()
        ]);
        const selected = configured.filter(a=>!filters.bank||a.bank===filters.bank);
        const choices = new Map(selected.map(a => [a.id, {id:a.id,bank:a.bank,label:a.label,account:a.account}]));
        for (const row of recorded) if ((!filters.bank || row.bank===filters.bank) && !choices.has(row.id)) choices.set(row.id, {...row,label:(BANKS[row.bank]||row.bank)+' đã ngừng theo dõi'});
        return res.json({success: true, ...result, reader:scopedReader(reader,filters.bank), accounts: [...choices.values()]});
    } catch (error) {
        if (error.message === 'INVALID_FILTER' || error.status===400) return res.status(400).json({success: false, message: 'Bộ lọc không hợp lệ. Kiểm tra khoảng ngày và từ khóa.'});
        console.error('[Admin ngân hàng] Không đọc được lịch sử:', error.code || error.name);
        return res.status(503).json({success: false, message: 'Chưa đọc được lịch sử ngân hàng. Vui lòng thử lại.'});
    }
}
async function accountList(req, res) {
    res.set('Cache-Control', 'no-store, private');
    try {
        const bank=req.query?.bank ? bankCode(req.query.bank) : '';
        const [all,reader,defaultAccount]=await Promise.all([accounts.listAccounts(),readerStatus(),accounts.getDefault()]);
        const rows=all.filter(a=>!bank||a.bank===bank);
        return res.json({success: true, accounts: rows.map(row => ({...row,isDefault:row.id===defaultAccount?.id,
            state: reader.accounts?.find(a => a.id === row.id)?.state || 'pending',
            lastSuccess: reader.accounts?.find(a => a.id === row.id)?.lastSuccess || null}))});
    } catch (_) {return res.status(503).json({success: false, message: 'Chưa đọc được danh sách tài khoản ngân hàng.'});}
}
function sameOrigin(req) {
    const origin = req.get('origin');
    try {return req.get('X-Requested-With') === 'GB-Admin' && (!origin || new URL(origin).host === req.get('host'));}
    catch (_) {return false;}
}
async function addAccount(req, res) {
    res.set('Cache-Control', 'no-store, private');
    if (!sameOrigin(req)) return res.status(403).json({success: false, message: 'Yêu cầu không hợp lệ.'});
    try {const account = await accounts.addAccount(req.body); return res.status(201).json({success: true, account});}
    catch (error) {return res.status(error.status || 503).json({success: false, message: error.status ? error.message : 'Không lưu được tài khoản ngân hàng.'});}
}
async function deleteAccount(req, res) {
    res.set('Cache-Control', 'no-store, private');
    if (!sameOrigin(req)) return res.status(403).json({success: false, message: 'Yêu cầu không hợp lệ.'});
    try {await accounts.removeAccount(req.params.id); return res.json({success: true});}
    catch (error) {return res.status(error.status || 503).json({success: false, message: error.status ? error.message : 'Không xóa được tài khoản ngân hàng.'});}
}
function scopedReader(reader,bank) {
    if(!bank)return reader;
    const rows=(reader.accounts||[]).filter(a=>a.bank===bank);
    const lastSuccess=rows.map(a=>a.lastSuccess).filter(Boolean).sort().at(-1)||null;
    return {...reader,accounts:rows,account:rows.length===1?reader.account:'',lastSuccess,stale:!lastSuccess||Date.now()-Date.parse(lastSuccess)>180000,
        state:!rows.length?'waiting_for_credentials':rows.every(a=>a.state==='connected')?'connected':rows.some(a=>a.state==='connected')?'partially_connected':rows[0].state};
}
async function authInfo(req,res) {
    res.set('Cache-Control','no-store, private');
    if(!/^[a-f0-9]{24}$/.test(req.params.id||''))return res.status(400).json({success:false,message:'Tài khoản không hợp lệ.'});
    try {
        if(!(await accounts.listAccounts()).some(a=>a.id===req.params.id))return res.status(404).json({success:false,message:'Không tìm thấy tài khoản.'});
        const auth=await require('./bankReader').request('auth-info',req.params.id);
        return res.json({success:true,auth});
    }catch(_){return res.status(503).json({success:false,message:'Bộ đọc đang khởi động. Vui lòng thử lại sau ít giây.'});}
}
async function authAnswer(req,res) {
    res.set('Cache-Control','no-store, private');
    if(!sameOrigin(req))return res.status(403).json({success:false,message:'Yêu cầu không hợp lệ.'});
    if(!/^[a-f0-9]{24}$/.test(req.params.id||'')||typeof req.body?.value!=='string'||req.body.value.length>100)return res.status(400).json({success:false,message:'Thông tin xác thực không hợp lệ.'});
    try {await require('./bankReader').request('auth-answer',req.params.id,{challengeId:req.body.challengeId,value:req.body.value});return res.json({success:true});}
    catch(_){return res.status(409).json({success:false,message:'Phiên xác thực đã đổi. Tải lại phần xác thực để thử tiếp.'});}
}
async function reconnectAccount(req,res) {
    res.set('Cache-Control','no-store, private');
    if(!sameOrigin(req))return res.status(403).json({success:false,message:'Yêu cầu không hợp lệ.'});
    try{await accounts.reconnect(req.params.id,req.body||{});return res.json({success:true});}
    catch(e){return res.status(e.status||503).json({success:false,message:e.status?e.message:'Chưa kết nối lại được tài khoản.'});}
}
async function setDefault(req,res) {
    res.set('Cache-Control','no-store, private');
    if(!sameOrigin(req))return res.status(403).json({success:false,message:'Yêu cầu không hợp lệ.'});
    try{await accounts.setDefault(req.params.id);return res.json({success:true});}
    catch(e){return res.status(e.status||503).json({success:false,message:e.status?e.message:'Chưa đổi được tài khoản nhận QR.'});}
}
module.exports={accountList,addAccount,deleteAccount,list,readerStatus,authInfo,authAnswer,reconnectAccount,setDefault};
