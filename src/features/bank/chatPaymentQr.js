'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const axios=require('axios'),sharp=require('sharp');
const {qrUrl}=require('./chatPaymentCore');
const DIR=path.join(os.homedir(),'.local/state/gb-payment-qr');
async function render(row) {
 if(!/^[0-9a-f-]{36}$/.test(row.id))throw Error('INVALID_PAYMENT_ID');
 await fs.mkdir(DIR,{recursive:true,mode:0o700});
 const file=path.join(DIR,row.id+'.png');
 try {await fs.access(file);} catch(error) {
  if(error.code!=='ENOENT')throw error;
  const response=await axios.get(qrUrl(Number(row.amount),row.code,row.bank,row.account_number),{responseType:'arraybuffer',timeout:15000,maxContentLength:2*1024*1024,maxRedirects:0});
  const data=await sharp(Buffer.from(response.data),{limitInputPixels:16000000}).resize(720,720,{fit:'contain',background:'white'})
   .flatten({background:'white'}).extend({top:32,bottom:32,left:32,right:32,background:'white'}).png().toBuffer();
  const temp=file+'.'+require('crypto').randomUUID()+'.tmp';
  await fs.writeFile(temp,data,{mode:0o600,flag:'wx'});
  await fs.rename(temp,file);
 }
 return {path:file,mimetype:'image/png',originalname:'QR-'+row.code+'.png'};
}
module.exports={render};
