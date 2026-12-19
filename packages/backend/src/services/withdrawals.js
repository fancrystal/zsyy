import { createCipheriv,createDecipheriv,createHash,randomBytes } from 'node:crypto'
import { one,rows,transaction } from '../db/database.js'
import { fail,safeNumber } from '../errors.js'
import { changeBalance,hash,dateView,accountIntegrity } from './accounting.js'
import { paginate } from './catalog.js'

const keyFor=secret=>createHash('sha256').update(secret).digest()
function encrypt(value,secret){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',keyFor(secret),iv),data=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);return [iv,cipher.getAuthTag(),data].map(x=>x.toString('base64')).join('.')}
function decrypt(value,secret){const [iv,tag,data]=value.split('.').map(x=>Buffer.from(x,'base64')),cipher=createDecipheriv('aes-256-gcm',keyFor(secret),iv);cipher.setAuthTag(tag);return Buffer.concat([cipher.update(data),cipher.final()]).toString('utf8')}
const view=w=>({id:String(w.id),userId:String(w.user_id),username:w.username,amountUnits:safeNumber(w.amount_units),feeUnits:safeNumber(w.fee_units),netUnits:safeNumber(w.net_units),accountName:w.account_name,accountMasked:`****${w.account_last4}`,status:w.status,reason:w.reason,transferNote:w.transfer_note,hasProof:Number(w.has_proof)===1,createdAt:dateView(w.created_at)})
export async function getAlipay(db,userId,secret){const row=await one(db,'SELECT account_cipher FROM user_alipay WHERE user_id=?',[userId]);return {account:row?decrypt(row.account_cipher,secret):''}}
export async function saveAlipay(db,userId,account,secret){await rows(db,'INSERT INTO user_alipay(user_id,account_cipher) VALUES(?,?) ON DUPLICATE KEY UPDATE account_cipher=VALUES(account_cipher)',[userId,encrypt(account,secret)]);return {account}}
export async function apply(db,userId,input,idempotencyKey,secret,adminId=null){
  return transaction(db,async conn=>{
    const fingerprint=hash([input.amountUnits,input.account??null,adminId]),existing=await one(conn,'SELECT * FROM withdrawals WHERE user_id=? AND idempotency_key=?',[userId,idempotencyKey])
    if(existing){if(existing.request_hash!==fingerprint)fail(409,'IDEMPOTENCY_CONFLICT','相同请求编号的内容不一致');return {...view(existing),replayed:true}}
    if(!await accountIntegrity(conn,userId))fail(409,'ACCOUNT_UNDER_REVIEW','账户存在账务异常，请联系管理员')
    const account=adminId?(await getAlipay(conn,userId,secret)).account:input.account
    if(!adminId)await saveAlipay(conn,userId,account,secret)
    const fee=safeNumber(BigInt(input.amountUnits)*6n/100n),net=input.amountUnits-fee
    const result=await rows(conn,"INSERT INTO withdrawals(user_id,amount_units,fee_units,net_units,account_name,account_cipher,account_last4,idempotency_key,request_hash,status,paid_by,paid_at) VALUES(?,?,?,?,?,?,?,?,?,'paid',?,CURRENT_TIMESTAMP)",[userId,input.amountUnits,fee,net,'',encrypt(account,secret),account.slice(-4),idempotencyKey,fingerprint,adminId])
    const id=String(result.insertId),balanceUnits=await changeBalance(conn,userId,-input.amountUnits,{type:'withdrawal',title:'提现',note:`提现 #${id}`,sourceKey:`withdrawal:${id}`,adminId})
    if(adminId)await rows(conn,'INSERT INTO audit_logs(admin_id,action,target_id,summary) VALUES(?,?,?,?)',[adminId,'withdrawal.create',id,`用户 ${userId} 提现 ${input.amountUnits} 最小单位`])
    return {id,feeUnits:fee,netUnits:net,balanceUnits,replayed:false}
  })
}
export async function list(db,query,userId=null){const filter=userId?' WHERE w.user_id=?':'',args=userId?[userId]:[];return paginate(db,`SELECT w.id,w.user_id,w.amount_units,w.fee_units,w.net_units,w.account_name,w.account_last4,w.status,w.reason,w.transfer_note,w.created_at,u.username,(w.proof IS NOT NULL) has_proof FROM withdrawals w JOIN users u ON u.id=w.user_id${filter} ORDER BY w.id DESC`,`SELECT COUNT(*) AS total FROM withdrawals w${filter}`,args,query,view)}
export async function byRequest(db,userId,key){const w=await one(db,'SELECT id FROM withdrawals WHERE user_id=? AND idempotency_key=?',[userId,key]);return {exists:!!w}}
export async function account(db,id,secret){const w=await one(db,'SELECT account_name,account_cipher FROM withdrawals WHERE id=?',[id]);if(!w)fail(404,'NOT_FOUND','提现申请不存在');return {accountName:w.account_name,account:decrypt(w.account_cipher,secret)}}
