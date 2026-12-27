import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { createDatabase } from '../src/db/database.js'
import { initialize } from '../src/initialize.js'
import { config } from '../src/config.js'
import { reconcile } from '../src/services/reconcile.js'

let db, app, admin, root, invite, productId, teamDPhone
const pass='test-password-2026'
const key=()=>crypto.randomUUID()
let phoneSequence=18800000100
async function register(name, inviteCode=invite) {
  const agent=request.agent(app)
  const r=await agent.post('/api/auth/register').send({username:String(phoneSequence++),password:pass,nickname:name,inviteCode})
  assert.equal(r.status,201,JSON.stringify(r.body)); return {agent,user:r.body.data}
}
async function grant(userId, amountUnits, idempotencyKey=key()) {
  return admin.post(`/api/admin/users/${userId}/voucher-grants`).set('Idempotency-Key',idempotencyKey).send({amountUnits,note:'integration test'})
}
async function address(agent) { assert.equal((await agent.put('/api/me/address').send({recipient:'测试用户',phone:'13800138000',detail:'上海市 测试路1号'})).status,200) }
async function buy(agent, quantity=1, idempotencyKey=key()) {
  const p=await admin.post('/api/admin/products').send({name:`商品${key()}`,subtitle:'测试规格',category:'日常洗护',priceUnits:63600,image:'/images/shampoo.png',description:'测试商品',active:true})
  assert.equal(p.status,201,JSON.stringify(p.body)); productId=p.body.data.id
  return agent.post('/api/orders').set('Idempotency-Key',idempotencyKey).send({productId,quantity,expectedPriceUnits:63600})
}
before(async()=>{
  assert.match(config.testDatabase,/_test$/); assert.notEqual(config.testDatabase,config.database)
  db=createDatabase(config.testDatabase)
  await initialize(db,{reset:true,adminPassword:pass,rootPassword:pass})
  app=createApp(db,{userSecret:'test-user-secret-with-more-than-32-chars',adminSecret:'test-admin-secret-with-more-than-32-chars'})
  admin=request.agent(app); root=request.agent(app)
  assert.equal((await admin.post('/api/admin/auth/login').send({username:'admin',password:pass})).status,200)
  assert.equal((await root.post('/api/auth/login').send({username:'root',password:pass})).status,200)
  invite=(await root.get('/api/me')).body.data.inviteCode
})
after(async()=>{await db?.end()})
test('legacy MySQL reward constraints migrate without changing data and migration is repeatable',async()=>{
  const {migrate}=await import('../src/db/schema.js')
  await db.query('ALTER TABLE item_rewards DROP CHECK reward_items_range, DROP CHECK reward_item_amount, DROP COLUMN commission_units, ADD CONSTRAINT legacy_items CHECK(items BETWEEN 1 AND 15), ADD CONSTRAINT legacy_amount CHECK(amount_units=items*20000)')
  await migrate(db)
  await migrate(db)
  const [checks]=await db.query("SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='item_rewards' AND CONSTRAINT_TYPE='CHECK'")
  const names=checks.map(row=>row.CONSTRAINT_NAME)
  assert.ok(names.includes('reward_items_range'))
  assert.ok(names.includes('reward_item_amount'))
  assert.ok(!names.includes('legacy_items'))
  assert.ok(!names.includes('legacy_amount'))
})
test('user withdrawal completes once, saves Alipay, and charges 6%',async()=>{
  const {agent,user}=await register('withdrawal-member');await grant(user.id,10000)
  assert.equal((await agent.get('/api/me/alipay')).body.data.account,'')
  const requestId=key(),payload={amountUnits:10000,account:'test@example.com'}
  const first=await agent.post('/api/withdrawals').set('Idempotency-Key',requestId).send(payload)
  assert.equal(first.status,201,JSON.stringify(first.body))
  assert.equal(first.body.data.feeUnits,600);assert.equal(first.body.data.netUnits,9400)
  assert.equal((await agent.post('/api/withdrawals').set('Idempotency-Key',requestId).send(payload)).status,200)
  assert.equal((await agent.post('/api/withdrawals').set('Idempotency-Key',requestId).send({...payload,amountUnits:1})).status,409)
  assert.equal((await agent.get(`/api/withdrawals/request/${requestId}`)).body.data.exists,true)
  assert.equal((await agent.get('/api/me/wallet')).body.data.balanceUnits,0)
  assert.equal((await agent.get('/api/me/alipay')).body.data.account,'test@example.com')
  assert.equal((await agent.get('/api/withdrawals')).body.data.items[0].status,'paid')
  assert.equal((await agent.put('/api/me/alipay').send({account:''})).status,200)
  assert.equal((await agent.get('/api/me/alipay')).body.data.account,'')
  assert.equal((await admin.post(`/api/admin/withdrawals/${first.body.data.id}/reject`).send({reason:'信息错误'})).status,404)
})
test('admin withdrawal uses saved account and concurrent retries debit once',async()=>{
  const {agent,user}=await register('withdrawal-paid');await grant(user.id,20000)
  await agent.put('/api/me/alipay').send({account:'saved@example.com'})
  assert.equal((await admin.get(`/api/admin/users/${user.id}/alipay`)).body.data.account,'saved@example.com')
  const idempotencyKey=key(),payload={amountUnits:5001}
  const responses=await Promise.all([admin.post(`/api/admin/users/${user.id}/withdrawals`).set('Idempotency-Key',idempotencyKey).send(payload),admin.post(`/api/admin/users/${user.id}/withdrawals`).set('Idempotency-Key',idempotencyKey).send(payload)])
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,201])
  assert.equal((await agent.get('/api/me/wallet')).body.data.balanceUnits,14999)
  assert.equal((await admin.get(`/api/admin/withdrawals/${responses[0].body.data.id}/account`)).body.data.account,'saved@example.com')
  assert.equal((await agent.post('/api/withdrawals').set('Idempotency-Key',key()).send({amountUnits:20000,account:'changed'})).status,409)
  assert.equal((await agent.get('/api/me/alipay')).body.data.account,'saved@example.com')
  assert.equal((await agent.post(`/api/admin/users/${user.id}/withdrawals`).set('Idempotency-Key',key()).send({amountUnits:1})).status,401)
  const job=await reconcile(db,`withdrawal-test:${key()}`)
  assert.equal(job.status,'succeeded')
})
test('income records aggregate all credited rewards and paginate categories independently',async()=>{
  const {agent,user}=await register('income-owner')
  const other=await register('income-other')
  const entries=[['direct_referral_reward',2000,'直推收益'],['direct_referral_reward',3000,'直推收益'],['team_rebate',8000,'团队返利'],['admin_grant',9000,'后台发放'],['order_spend',-1000,'商品购买']]
  for(const [type,amount,title] of entries)await db.execute('INSERT INTO wallet_ledger(user_id,type,title,note,amount_units,balance_before_units,balance_after_units,source_key) VALUES(?,?,?,?,?,0,0,?)',[user.id,type,title,'旧返利说明',amount,`income-test:${key()}`])
  await db.execute('INSERT INTO wallet_ledger(user_id,type,title,note,amount_units,balance_before_units,balance_after_units,source_key) VALUES(?,?,?,?,?,0,0,?)',[other.user.id,'direct_referral_reward','推荐收益','',99999,`income-test:${key()}`])
  try{
    assert.equal((await request(app).get('/api/me/income')).status,401)
    const result=await agent.get('/api/me/income?referralPage=2&pageSize=1')
    assert.equal(result.status,200)
    const data=result.body.data
    assert.deepEqual(data.summary,{referralUnits:5000,teamUnits:8000,totalUnits:13000})
    assert.equal(data.referral.total,2);assert.equal(data.referral.page,2);assert.equal(data.referral.items.length,1)
    assert.equal(data.referral.items[0].amountUnits,2000)
    assert.equal(data.team.page,1);assert.equal(data.team.total,1)
    assert.equal(data.team.items[0].title,'团队佣金')
    const ledger=await agent.get('/api/me/wallet/ledger')
    assert.ok(!JSON.stringify(ledger.body).includes('返利'))
  }finally{await db.execute('DELETE FROM wallet_ledger WHERE user_id IN (?,?)',[user.id,other.user.id])}
})

test('health is JSON and user/admin credentials cannot cross authorization boundaries',async()=>{
  const health=await request(app).get('/api/health'); assert.equal(health.status,200); assert.equal(health.body.data.database,'connected')
  assert.equal((await root.get('/api/admin/users')).status,401)
  assert.equal((await admin.get('/api/me')).status,401)
  assert.equal((await request(app).get('/api/orders')).status,401)
  const wrong=await request(app).post('/api/auth/login').send({username:'root',password:'wrong'}); assert.equal(wrong.status,401)
})
test('registration binds one immutable parent, validates invitation and starts with zero balance',async()=>{
  const {agent,user}=await register('member-a'); assert.equal(user.parentId,'1')
  assert.equal((await agent.get('/api/me/wallet')).body.data.balanceUnits,0)
  assert.equal((await agent.patch('/api/me').send({nickname:'新昵称',parentId:'999'})).status,400)
  assert.equal((await request(app).post('/api/auth/register').send({username:'invalid-a',password:pass,inviteCode:'INVALID'})).status,400)
  assert.equal((await request(app).post('/api/auth/register').send({username:user.username,password:pass,nickname:'重复手机号',inviteCode:invite})).status,409)
})
test('registration uses a mainland mobile account, requires a display username, and accepts six-character passwords',async()=>{
  const accepted=await request(app).post('/api/auth/register').send({username:'18800000007',password:'123456',nickname:'星河',inviteCode:invite})
  assert.equal(accepted.status,201,JSON.stringify(accepted.body))
  assert.equal(accepted.body.data.username,'18800000007')
  assert.equal(accepted.body.data.nickname,'星河')
  assert.equal((await request(app).post('/api/auth/register').send({username:'member_name',password:'123456',nickname:'无效账号',inviteCode:invite})).status,400)
  assert.equal((await request(app).post('/api/auth/register').send({username:'18800000002',password:'123456',inviteCode:invite})).status,400)
})
test('grants are persistent and idempotent; same key with different content conflicts',async()=>{
  const {agent,user}=await register('grant-member'); const id=key()
  assert.equal((await grant(user.id,10000,id)).status,201); assert.equal((await grant(user.id,10000,id)).status,200)
  assert.equal((await grant(user.id,20000,id)).status,409)
  assert.equal((await agent.get('/api/me/wallet')).body.data.balanceUnits,10000)
  const ledger=(await agent.get('/api/me/wallet/ledger')).body.data.items; assert.equal(ledger.length,1); assert.equal(ledger[0].amountUnits,10000)
  const parallelKey=key(),parallel=await Promise.all([grant(user.id,123,parallelKey),grant(user.id,123,parallelKey)])
  assert.deepEqual(parallel.map(r=>r.status).sort(),[200,201]);assert.equal((await agent.get('/api/me/wallet')).body.data.balanceUnits,10123)
})
test('purchase rejects missing address, saves snapshots, and retries do not double debit',async()=>{
  const {agent,user}=await register('buyer'); await grant(user.id,100000)
  const r=await buy(agent); assert.equal(r.status,409); assert.equal((await agent.get('/api/me/wallet')).body.data.balanceUnits,100000)
  await address(agent); const p=(await request(app).get('/api/products')).body.data.items[0]
  const id=key(), body={productId:p.id,quantity:1,expectedPriceUnits:p.priceUnits}
  const first=await agent.post('/api/orders').set('Idempotency-Key',id).send(body); assert.equal(first.status,201,JSON.stringify(first.body))
  assert.equal((await agent.post('/api/orders').set('Idempotency-Key',id).send(body)).status,200)
  assert.equal((await agent.post('/api/orders').set('Idempotency-Key',id).send({...body,quantity:2})).status,409)
  await agent.put('/api/me/address').send({recipient:'后来的地址',phone:'13900139000',detail:'另一条路'})
  const record=(await agent.get(`/api/orders/${first.body.data.order.id}`)).body.data; assert.equal(record.address.recipient,'测试用户')
  const updated=await admin.patch(`/api/admin/products/${p.id}`).send({name:'修改后的商品',priceUnits:p.priceUnits+100})
  assert.equal(updated.body.data.priceUnits,p.priceUnits+100)
  const stale=await agent.post('/api/orders').set('Idempotency-Key',key()).send(body)
  assert.equal(stale.status,409)
  assert.equal(stale.body.error.code,'PRICE_CHANGED')
  assert.equal((await agent.get('/api/me/wallet')).body.data.balanceUnits,100000-p.priceUnits)
  assert.equal((await agent.get(`/api/orders/${record.id}`)).body.data.product.name,p.name)
  assert.equal((await agent.get(`/api/orders/${record.id}`)).body.data.product.priceUnits,p.priceUnits)
  const other=await register('other-buyer'); assert.equal((await other.agent.get(`/api/orders/${record.id}`)).status,404)
  assert.equal((await agent.post(`/api/orders/${record.id}/cancel`)).status,404)
})
test('parallel orders cannot overspend and failed transactions leave no order',async()=>{
  const {agent,user}=await register('parallel-buyer'); await grant(user.id,10000); await address(agent)
  const p=await admin.post('/api/admin/products').send({name:'并发商品',priceUnits:8000,category:'居家生活',image:'/images/bodywash.png',active:true})
  const responses=await Promise.all([1,2].map(()=>agent.post('/api/orders').set('Idempotency-Key',key()).send({productId:p.body.data.id,quantity:1,expectedPriceUnits:8000})))
  assert.deepEqual(responses.map(r=>r.status).sort(),[201,409]); assert.equal((await agent.get('/api/me/wallet')).body.data.balanceUnits,2000)
  assert.equal((await agent.get('/api/orders')).body.data.total,1)
})
test('only direct parent earns before qualification and reconciliation never pays',async()=>{
  const a=await register('team-parent'); const b=await register('team-b',a.user.inviteCode), c=await register('team-c',a.user.inviteCode), d=await register('team-d',a.user.inviteCode)
  const e=await register('team-e',b.user.inviteCode); teamDPhone=d.user.username
  for(const member of [b,c,d,e]) {await grant(member.user.id,5000000);await address(member.agent)}
  assert.equal((await buy(e.agent)).status,201)
  const parallel=await Promise.all([buy(c.agent,7),buy(d.agent,7)])
  assert.deepEqual(parallel.map(r=>r.status),[201,201])
  const team=(await a.agent.get('/api/me/team')).body.data
  assert.equal(team.summary.total,15*63600)
  assert.equal(team.summary.roundUnits,280000)
  assert.equal(team.summary.directBuyers,2)
  assert.equal((await b.agent.get('/api/me/team')).body.data.summary.total,63600)
  const overlap=await Promise.all([buy(c.agent),buy(d.agent),admin.post('/api/admin/jobs/reconcile').set('Idempotency-Key',key()).send({})])
  assert.deepEqual(overlap.map(r=>r.status),[201,201,200])
  assert.equal((await reconcile(db,key())).grantedUnits,0)
  assert.equal((await a.agent.get('/api/me/wallet')).body.data.balanceUnits,300000)
  const account=(await a.agent.get('/api/me/rebates')).body.data
  assert.equal(account.items.reduce((sum,r)=>sum+r.amountUnits,0),300000)
  assert.equal(account.summary.paused,true)
})
test('concurrent identical order requests issue one direct award',async()=>{
  const parent=await register('direct-reward-parent')
  const child=await register('direct-reward-child',parent.user.inviteCode)
  await address(child.agent);await grant(child.user.id,200000)
  const p=(await request(app).get('/api/products')).body.data.items[0]
  const id=key(),body={productId:p.id,quantity:2,expectedPriceUnits:p.priceUnits}
  const responses=await Promise.all([1,2].map(()=>child.agent.post('/api/orders').set('Idempotency-Key',id).send(body)))
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,201])
  const [rewards]=await db.execute('SELECT kind,amount_units FROM item_rewards WHERE user_id=?',[parent.user.id])
  assert.deepEqual(rewards.map(r=>[r.kind,Number(r.amount_units)]),[['direct',40000]])
  assert.equal((await parent.agent.get('/api/me/wallet')).body.data.balanceUnits,40000)
})
test('voucher transfer moves product vouchers once without creating consumption or rewards',async()=>{
  const sender=await register('transfer-sender'),recipient=await register('transfer-recipient'),outsider=await register('transfer-outsider')
  await grant(sender.user.id,20010)
  const transferKey=key(),payload={recipientPhone:recipient.user.username,amountUnits:10005,note:'transfer integration test'}
  const beforeOrders=(await db.execute('SELECT COUNT(*) AS total FROM orders'))[0][0].total
  const beforeRewards=(await db.execute('SELECT COUNT(*) AS total FROM item_rewards'))[0][0].total
  const first=await sender.agent.post('/api/transfers').set('Idempotency-Key',transferKey).send(payload)
  assert.equal(first.status,201,JSON.stringify(first.body))
  const replay=await sender.agent.post('/api/transfers').set('Idempotency-Key',transferKey).send(payload)
  assert.equal(replay.status,200);assert.equal(replay.body.data.replayed,true)
  assert.equal((await sender.agent.get('/api/me/wallet')).body.data.balanceUnits,10005)
  assert.equal((await recipient.agent.get('/api/me/wallet')).body.data.balanceUnits,10005)
  const senderTransfers=(await sender.agent.get('/api/transfers')).body.data,recipientTransfers=(await recipient.agent.get('/api/transfers')).body.data,outsiderTransfers=(await outsider.agent.get('/api/transfers')).body.data
  assert.equal(senderTransfers.total,1);assert.equal(senderTransfers.items[0].direction,'out');assert.equal(senderTransfers.items[0].counterparty.phone,recipient.user.username)
  assert.equal(recipientTransfers.total,1);assert.equal(recipientTransfers.items[0].direction,'in');assert.equal(recipientTransfers.items[0].counterparty.phone,sender.user.username)
  assert.equal(outsiderTransfers.total,0)
  const [ledger]=await db.execute("SELECT type,amount_units FROM wallet_ledger WHERE source_key LIKE 'transfer:%' ORDER BY id")
  assert.deepEqual(ledger.map(row=>[row.type,Number(row.amount_units)]),[['transfer_out',-10005],['transfer_in',10005]])
  assert.equal((await db.execute('SELECT COUNT(*) AS total FROM orders'))[0][0].total,beforeOrders)
  assert.equal((await db.execute('SELECT COUNT(*) AS total FROM item_rewards'))[0][0].total,beforeRewards)
  assert.equal((await sender.agent.post('/api/transfers').set('Idempotency-Key',key()).send({...payload,amountUnits:10006})).status,409)
  assert.equal((await sender.agent.post('/api/transfers').set('Idempotency-Key',key()).send({...payload,recipientPhone:sender.user.username,amountUnits:1})).status,409)
  assert.equal((await sender.agent.post('/api/transfers').set('Idempotency-Key',key()).send({...payload,recipientPhone:'13123456789',amountUnits:1})).status,404)
})
test('product and user filters, company images and actual task records are available to admin',async()=>{
  const users=await admin.get('/api/admin/users?keyword=team-parent&pageSize=2'); assert.equal(users.body.data.total,1)
  const id=users.body.data.items[0].id; assert.equal((await admin.get(`/api/admin/users/${id}`)).status,200)
  assert.equal((await admin.get(`/api/admin/users/${id}/wallet/ledger`)).status,200)
  assert.equal((await admin.get('/api/admin/job-runs')).body.data.total>=1,true)
  assert.equal((await admin.put('/api/admin/company').send({name:'测试商城',tagline:'测试品牌',intro:'公司简介',body:'公司正文',images:['/images/shampoo.png']})).status,200)
  assert.deepEqual((await request(app).get('/api/company')).body.data.images,['/images/shampoo.png'])
})
test('product detail images and sorting are saved for admin and public catalog views',async()=>{
  const created=await admin.post('/api/admin/products').send({name:'详情图排序商品',subtitle:'测试规格',category:'营养健康',description:'详情图测试商品',image:'/images/shampoo.png',detailImages:['/images/natto-fresh-long.jpg','/images/acid-light-long.jpg'],priceUnits:12800,sortOrder:9,active:true})
  assert.equal(created.status,201,JSON.stringify(created.body))
  assert.deepEqual(created.body.data.detailImages,['/images/natto-fresh-long.jpg','/images/acid-light-long.jpg'])
  assert.equal(created.body.data.priceUnits,12800)
  const path='/api/admin/products/'+created.body.data.id
  for(const priceUnits of [0,-1,1.5,1000000000001]){
    assert.equal((await admin.post('/api/admin/products').send({name:'无效价格',image:'/images/shampoo.png',priceUnits})).status,400)
    assert.equal((await admin.patch(path).send({priceUnits})).status,400)
  }
  const updated=await admin.patch(path).send({priceUnits:12345})
  assert.equal(updated.body.data.priceUnits,12345)
  assert.equal((await admin.patch(path).send({active:true})).body.data.priceUnits,12345)
  assert.equal(created.body.data.sortOrder,9)
  const catalog=(await request(app).get('/api/products?keyword=详情图排序商品')).body.data
  assert.equal(catalog.items[0].id,created.body.data.id)
  assert.equal(catalog.items[0].priceUnits,12345)
  assert.deepEqual(catalog.items[0].detailImages,['/images/natto-fresh-long.jpg','/images/acid-light-long.jpg'])
  assert.equal(catalog.items[0].sortOrder,9)
  assert.equal((await admin.post('/api/admin/products').send({name:'非法详情图',image:'/images/shampoo.png',priceUnits:1,detailImages:['invalid-url'],sortOrder:-1,active:true})).status,400)
})
test('product image upload stores an allowed image at a stable path',async()=>{
  const previousUmask=process.umask(0o027)
  let uploaded
  try{uploaded=await admin.post('/api/admin/product-images').attach('image',Buffer.from('fake-png'),{filename:'cover.png',contentType:'image/png'})}finally{process.umask(previousUmask)}
  assert.equal(uploaded.status,201,JSON.stringify(uploaded.body))
  assert.match(uploaded.body.data.url,/^\/images\/uploads\/[a-f0-9-]+\.png$/)
  const mode=(await stat(path.join(config.productImageDir,path.basename(uploaded.body.data.url)))).mode&0o777
  if(process.platform==='win32')assert.ok(mode&0o004)
  else assert.equal(mode,0o644)
  assert.equal((await request(app).get(uploaded.body.data.url)).status,200)
  assert.equal((await admin.post('/api/admin/product-images').attach('image',Buffer.from('not-an-image'),{filename:'bad.txt',contentType:'text/plain'})).status,400)
  assert.equal((await request(app).post('/api/admin/product-images').attach('image',Buffer.from('fake-png'),{filename:'cover.png',contentType:'image/png'})).status,401)
})
test('initialization repairs interrupted account setup without resetting existing account money',async()=>{
  const member=await register('repair-member');await grant(member.user.id,77700)
  await db.execute('DELETE FROM wallets WHERE user_id=?',[member.user.id]);await db.execute('DELETE FROM rebate_accounts WHERE user_id=?',[member.user.id])
  await initialize(db,{adminPassword:pass,rootPassword:pass})
  assert.equal((await member.agent.get('/api/me/wallet')).body.data.balanceUnits,77700)
  assert.equal((await member.agent.get('/api/me/team')).status,200)
})
test('reconciliation resumes a persisted cursor in small batches',async()=>{
  const [[max]]=await db.query('SELECT MAX(id) AS id,COUNT(*) AS total FROM users')
  await db.execute("INSERT INTO job_runs(run_key,business_date,status,phase,cursor_id,max_user_id,scanned) VALUES('resume-test',CURRENT_DATE,'failed','verify',1,?,1)",[max.id])
  const result=await reconcile(db,'resume-test',{batchSize:2});assert.equal(result.status,'succeeded')
  const [[record]]=await db.query("SELECT * FROM job_runs WHERE run_key='resume-test'")
  assert.equal(Number(record.scanned),Number(max.total));assert.equal(record.phase,'complete')
})
test('a detected paid-total mismatch quarantines the beneficiary before another purchase can pay again',async()=>{
  const [[a]]=await db.execute("SELECT id FROM users WHERE nickname='team-parent'")
  const [[before]]=await db.execute('SELECT balance_units FROM wallets WHERE user_id=?',[a.id])
  await db.execute('UPDATE rebate_accounts SET paid_units=1 WHERE user_id=?',[a.id])
  const job=await admin.post('/api/admin/jobs/reconcile').set('Idempotency-Key',key()).send({});assert.equal(job.status,200);assert.equal(job.body.data.status,'anomalies')
  const [[account]]=await db.execute('SELECT has_anomaly FROM rebate_accounts WHERE user_id=?',[a.id]);assert.equal(account.has_anomaly,1)
  const buyer=request.agent(app);await buyer.post('/api/auth/login').send({username:teamDPhone,password:pass})
  assert.equal((await buy(buyer)).status,201)
  const [[after]]=await db.execute('SELECT balance_units FROM wallets WHERE user_id=?',[a.id]);assert.equal(after.balance_units,before.balance_units)
})
test('an orphan grant ledger is detected even when its balance chain and wallet are consistent',async()=>{
  const member=await register('orphan-member')
  await db.execute("INSERT INTO wallet_ledger(user_id,type,title,note,amount_units,balance_before_units,balance_after_units,source_key) VALUES(?,'admin_grant','bad','bad',100,0,100,'grant:missing')",[member.user.id])
  await db.execute('UPDATE wallets SET balance_units=100 WHERE user_id=?',[member.user.id])
  await admin.post('/api/admin/jobs/reconcile').set('Idempotency-Key',key()).send({})
  const [[issue]]=await db.execute("SELECT COUNT(*) AS total FROM reconciliation_issues WHERE user_id=? AND type='orphan_ledger'",[member.user.id]);assert.equal(Number(issue.total),1)
})
test('an inconsistent wallet is refused and its anomaly remains recorded after the refusal',async()=>{
  const member=await register('guard-member');await address(member.agent)
  await db.execute('UPDATE wallets SET balance_units=10000 WHERE user_id=?',[member.user.id])
  const result=await buy(member.agent);assert.equal(result.status,409)
  const [[account]]=await db.execute('SELECT has_anomaly FROM rebate_accounts WHERE user_id=?',[member.user.id]);assert.equal(account.has_anomaly,1)
  const [[issue]]=await db.execute("SELECT COUNT(*) AS total FROM reconciliation_issues WHERE user_id=? AND type='wallet_balance'",[member.user.id]);assert.equal(Number(issue.total),1)
  assert.equal((await member.agent.get('/api/orders')).body.data.total,0)
})
test('approved six-person phone test team has fixed parents and is idempotent',async()=>{
  const {seedApprovedTestTeam}=await import('../src/services/test-team.js')
  const first=await seedApprovedTestTeam(db)
  const second=await seedApprovedTestTeam(db)
  assert.equal(first.length,6);assert.equal(second.length,6)
  const [members]=await db.execute("SELECT u.username,u.nickname,p.username AS parent_phone FROM users u LEFT JOIN users p ON p.id=u.parent_id WHERE u.username BETWEEN '18800000001' AND '18800000006' ORDER BY u.username")
  assert.deepEqual(members.map(member=>[member.username,member.nickname,member.parent_phone]),[
    ['18800000001','星河','root'],['18800000002','晨曦','18800000001'],['18800000003','远山','18800000001'],['18800000004','清风','18800000002'],['18800000005','沐阳','18800000002'],['18800000006','知夏','18800000003']
  ])
  for(const member of members)assert.equal((await request(app).post('/api/auth/login').send({username:member.username,password:'123456'})).status,200)
})
test('health catalog sync preserves custom prices and does not alter past orders',async()=>{
  const {syncHealthProducts}=await import('../src/services/catalog-maintenance.js')
  const beforeOrders=Number((await db.execute('SELECT COUNT(*) AS total FROM orders'))[0][0].total)
  const first=await syncHealthProducts(db)
  await admin.patch(`/api/admin/products/${first[0].id}`).send({priceUnits:76543})
  const second=await syncHealthProducts(db)
  assert.equal(second[0].priceUnits,76543)
  assert.deepEqual(first.map(product=>[product.name,product.priceUnits,product.active]),[
    ['百年华汉纳豆鲜醇压片糖果',63600,true],
    ['百年华汉酸清轻压片糖果',63600,true]
  ])
  assert.deepEqual(second.map(product=>product.id),first.map(product=>product.id))
  const [active]=await db.execute('SELECT name,price_units,category,image FROM products WHERE is_active=1 ORDER BY name')
  assert.deepEqual(active.map(product=>[product.name,Number(product.price_units),product.category,product.image]),[
    ['百年华汉纳豆鲜醇压片糖果',76543,'','/images/natto-fresh.png'],
    ['百年华汉酸清轻压片糖果',63600,'','/images/acid-light.png']
  ])
  assert.equal(Number((await db.execute('SELECT COUNT(*) AS total FROM orders'))[0][0].total),beforeOrders)
})

test('only admins may change login identifiers and reset passwords independently',async()=>{
  const {agent,user}=await register('login-edit')
  const base=`/api/admin/users/${user.id}`
  const username=String(phoneSequence++),password=' abc1 '
  const login=(username,password)=>request(app).post('/api/auth/login').send({username,password})
  for(const [field,input] of [['username',{username}],['password',{password}]]){
    for(const client of [request(app),agent]){
      assert.equal((await client.put(`${base}/${field}`).send(input)).status,401)
    }
    assert.equal((await admin.put(`${base}/${field}`).send({username,password})).status,400)
    assert.equal((await admin.put(`/api/admin/users/0/${field}`).send(input)).status,404)
  }
  for(const invalid of ['12345678901','1880000000','abc']){
    assert.equal((await admin.put(base+'/username').send({username:invalid})).status,400)
  }
  for(const invalid of ['12345','x'.repeat(73)]){
    assert.equal((await admin.put(base+'/password').send({password:invalid})).status,400)
  }
  const renamed=await admin.put(base+'/username').send({username:` ${username} `})
  assert.equal(renamed.status,200)
  assert.deepEqual(renamed.body,{data:{id:user.id,username}})
  assert.equal((await login(user.username,pass)).status,401)
  assert.equal((await login(username,pass)).status,200)
  const reset=await admin.put(base+'/password').send({password})
  assert.equal(reset.status,200)
  assert.deepEqual(reset.body,{data:{id:user.id}})
  assert.equal((await login(username,pass)).status,401)
  const signedIn=await login(username,password)
  assert.equal(signedIn.status,200)
  assert.deepEqual(signedIn.body.data,{...user,username})
  for(const url of [base,`/api/admin/users?keyword=${username}`]){
    const result=await admin.get(url)
    assert.equal(result.status,200)
    assert.doesNotMatch(result.text,/password|\$2[aby]\$/i)
  }
  const [logs]=await db.execute("SELECT admin_id,action,summary FROM audit_logs WHERE target_id=? AND action IN ('user.username.change','user.password.reset') ORDER BY id",[user.id])
  const operator=(await admin.get('/api/admin/me')).body.data.id
  assert.deepEqual(logs.map(row=>[String(row.admin_id),row.action,row.summary]),[
    [operator,'user.username.change','修改登录手机号'],[operator,'user.password.reset','重置登录密码']
  ])
})

test('concurrent attempts to claim one login phone produce one success and one conflict',async()=>{
  const first=await register('phone-first'),second=await register('phone-second')
  const users=[first.user,second.user],username=String(phoneSequence++)
  const update=(user,username)=>admin.put(`/api/admin/users/${user.id}/username`).send({username})
  assert.equal((await update(first.user,second.user.username)).status,409)
  const results=await Promise.all(users.map(user=>update(user,username)))
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409])
  const loser=results.findIndex(r=>r.status===409)
  assert.equal(results[loser].body.error.code,'USERNAME_EXISTS')
  assert.equal((await admin.get(`/api/admin/users/${users[loser].id}`)).body.data.username,users[loser].username)
  const [logs]=await db.execute("SELECT target_id FROM audit_logs WHERE action='user.username.change' AND target_id IN (?,?)",users.map(u=>u.id))
  assert.deepEqual(logs.map(row=>row.target_id),[users[1-loser].id])
})

test('partner override and product commissions are admin-only and never reprice a replay',async()=>{
  const partner=await register('override-owner')
  const parent=await register('commission-parent',partner.user.inviteCode)
  const buyer=await register('commission-buyer',parent.user.inviteCode)
  await address(buyer.agent)
  await grant(buyer.user.id,100000)
  const userPath='/api/admin/users/'+partner.user.id
  const path=userPath+'/partner'
  for(const caller of [request(app),buyer.agent])assert.equal((await caller.put(path).send({qualified:true})).status,401)
  for(const body of [{qualified:1},{qualified:null},{qualified:true,username:'other'}]){
    assert.equal((await admin.put(path).send(body)).status,400)
  }
  assert.equal((await admin.put(path).send({qualified:true})).status,200)
  assert.equal((await partner.agent.get('/api/me/team')).body.data.summary.partnerOverride,true)
  const created=await admin.post('/api/admin/products').send({name:'commission',image:'/images/shampoo.png',priceUnits:101})
  assert.equal(created.body.data.commissionUnits,20000)
  const productId=created.body.data.id,productPath='/api/admin/products/'+productId
  assert.equal((await buyer.agent.patch(productPath).send({commissionUnits:0})).status,401)
  for(const commissionUnits of [-1,0.1,null,1000000000001]){
    assert.equal((await admin.patch(productPath).send({commissionUnits})).status,400)
  }
  await admin.patch(productPath).send({commissionUnits:160001})
  const order=id=>buyer.agent.post('/api/orders').set('Idempotency-Key',id).send({productId,quantity:3,expectedPriceUnits:101})
  const id=key()
  const responses=await Promise.all([order(id),order(id)])
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,201])
  for(const member of [parent,partner]){
    const summary=(await member.agent.get('/api/me/team')).body.data.summary
    assert.equal(summary.roundUnits,320002)
    assert.equal(summary.paused,true)
  }
  await admin.put(path).send({qualified:false})
  assert.equal((await admin.get(userPath)).body.data.team.summary.qualified,false)
  await admin.patch(productPath).send({commissionUnits:0})
  assert.equal((await admin.patch(productPath).send({active:true})).body.data.commissionUnits,0)
  assert.equal((await order(id)).body.data.order.product.commissionUnits,160001)
  assert.equal((await order(key())).body.data.order.product.commissionUnits,0)
  assert.equal((await buyer.agent.get('/api/me/wallet')).body.data.balanceUnits,100000-606)
})
