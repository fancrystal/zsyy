import { directBuyerCountSql, partnerStatus } from './rewards.js'
import { rows, one } from '../db/database.js'
import { safeNumber } from '../errors.js'
import { publicUser, me, getAddress } from './accounts.js'
import { paginate } from './catalog.js'
import { marketSummary, dateView, wallet, ledgerView } from './accounting.js'
import { transferView } from './accounting.js'
import { pagination } from './catalog.js'
export async function incomeSummary(db,userId){
  const sums=await one(db,"SELECT COALESCE(SUM(CASE WHEN type='direct_referral_reward' THEN amount_units ELSE 0 END),0) AS referral,COALESCE(SUM(CASE WHEN type IN ('team_rebate','partner_reward') THEN amount_units ELSE 0 END),0) AS team FROM wallet_ledger WHERE user_id=? AND type IN ('direct_referral_reward','team_rebate','partner_reward')",[userId])
  return {referralUnits:safeNumber(sums.referral),teamUnits:safeNumber(sums.team),totalUnits:safeNumber(BigInt(sums.referral)+BigInt(sums.team))}
}
export async function incomeRecords(db,userId,query={}){
  const category=(type,page)=>{
    const filter=type==='team_rebate'?"type IN ('team_rebate','partner_reward')":"type='direct_referral_reward'"
    return paginate(db,`SELECT * FROM wallet_ledger WHERE user_id=? AND ${filter} ORDER BY id DESC`,`SELECT COUNT(*) AS total FROM wallet_ledger WHERE user_id=? AND ${filter}`,[userId],{page,pageSize:query.pageSize},ledgerView)
  }
  const [summary,referral,team]=await Promise.all([incomeSummary(db,userId),category('direct_referral_reward',query.referralPage),category('team_rebate',query.teamPage)])
  return {summary,referral,team}
}
export async function transfers(db,userId,query={}){
  const {page,pageSize,offset}=pagination(query)
  const total=safeNumber((await one(db,'SELECT COUNT(*) AS total FROM voucher_transfers WHERE sender_user_id=? OR recipient_user_id=?',[userId,userId])).total)
  const data=await rows(db,`SELECT t.*,CASE WHEN t.sender_user_id=? THEN 'out' ELSE 'in' END AS direction,CASE WHEN t.sender_user_id=? THEN r.id ELSE s.id END AS counterparty_id,CASE WHEN t.sender_user_id=? THEN r.username ELSE s.username END AS counterparty_phone,CASE WHEN t.sender_user_id=? THEN r.nickname ELSE s.nickname END AS counterparty_nickname FROM voucher_transfers t JOIN users s ON s.id=t.sender_user_id JOIN users r ON r.id=t.recipient_user_id WHERE t.sender_user_id=? OR t.recipient_user_id=? ORDER BY t.id DESC LIMIT ${pageSize} OFFSET ${offset}`,[userId,userId,userId,userId,userId,userId])
  return {items:data.map(transferView),page,pageSize,total}
}
export async function teamInfo(db,id){
  const info=await marketSummary(db,id),users=await rows(db,'SELECT id,parent_id FROM users')
  const children=new Map()
  for(const u of users){const parent=String(u.parent_id);if(!children.has(parent))children.set(parent,[]);children.get(parent).push(String(u.id))}
  for(const market of info.markets){const stack=[market.id],seen=new Set();while(stack.length){const next=stack.pop();if(seen.has(next))continue;seen.add(next);stack.push(...(children.get(next)||[]))}market.members=seen.size}
  return {...info,incomeSummary:await incomeSummary(db,id)}
}
export async function users(db,query={}){
  const args=[],filter=query.keyword?' WHERE (u.username LIKE ? OR u.nickname LIKE ? OR CAST(u.id AS CHAR)=?)':''
  if(query.keyword)args.push(`%${String(query.keyword).slice(0,60)}%`,`%${String(query.keyword).slice(0,60)}%`,String(query.keyword))
  return paginate(db,`SELECT u.*,w.balance_units,${directBuyerCountSql("u.id")} AS buyers FROM users u JOIN wallets w ON w.user_id=u.id${filter} ORDER BY u.id DESC`,`SELECT COUNT(*) AS total FROM users u${filter}`,args,query,u=>({...publicUser(u),...partnerStatus(u.buyers,u.partner_override),balanceUnits:safeNumber(u.balance_units)}))
}
export async function userDetail(db,id){return {...await me(db,id),...await wallet(db,id),address:await getAddress(db,id),team:await teamInfo(db,id)}}
export async function rebates(db,query={},userId=null){
  const target=userId||query.userId,args=target?[target]:[]
  const income="l.type IN ('direct_referral_reward','team_rebate','partner_reward')"+(target?' AND l.user_id=?':'')
  const page=await paginate(db,`SELECT l.*,u.nickname FROM wallet_ledger l JOIN users u ON u.id=l.user_id WHERE ${income} ORDER BY l.id DESC`,
    `SELECT COUNT(*) AS total FROM wallet_ledger l WHERE ${income}`,args,query,
    l=>({...ledgerView(l),userId:String(l.user_id),nickname:l.nickname,triggerType:ledgerView(l).title}))
  if(userId)return {...page,...await marketSummary(db,userId)}
  return page
}
export async function overview(db){
  const result=await one(db,`SELECT (SELECT COUNT(*) FROM users) AS users,(SELECT COUNT(*) FROM orders) AS orders,(SELECT COALESCE(SUM(total_units),0) FROM orders) AS spent,(SELECT COALESCE(SUM(amount_units),0) FROM wallet_ledger WHERE type IN ('direct_referral_reward','team_rebate','partner_reward')) AS rebates,(SELECT COUNT(*) FROM products WHERE is_active=1) AS products`)
  return {users:safeNumber(result.users),orders:safeNumber(result.orders),spentUnits:safeNumber(result.spent),rebateUnits:safeNumber(result.rebates),products:safeNumber(result.products)}
}
export async function jobRuns(db,query){return paginate(db,'SELECT * FROM job_runs ORDER BY id DESC','SELECT COUNT(*) AS total FROM job_runs',[],query,r=>({id:String(r.id),runKey:r.run_key,businessDate:r.business_date,status:r.status,phase:r.phase,cursorId:String(r.cursor_id),attempts:r.attempts,scanned:r.scanned,grantedUnits:safeNumber(r.granted_units),error:r.error_message,startedAt:dateView(r.started_at),finishedAt:dateView(r.finished_at)}))}
export async function issues(db,query){return paginate(db,'SELECT * FROM reconciliation_issues ORDER BY id DESC','SELECT COUNT(*) AS total FROM reconciliation_issues',[],query,r=>({id:String(r.id),userId:r.user_id===null?null:String(r.user_id),type:r.type,expected:r.expected_value,actual:r.actual_value,status:r.status,createdAt:dateView(r.created_at)}))}
