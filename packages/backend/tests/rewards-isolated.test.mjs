// Run directly with Node 24. No environment configuration or external database.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { registerHooks } from 'node:module'
import { migrate, tables } from '../src/db/schema.js'

const hooks=registerHooks({
  resolve(specifier,context,next){
    const stub=new Map([
      ['mysql2/promise','export default {}'],
      ['../config.js','export const config={}'],
      // Test the service contract offline. The API suite exercises real bcryptjs.
      ['bcryptjs',`const values=new Map()
        export default {
          async hash(value,cost){
            if(cost!==10)throw Error('unexpected bcrypt cost')
            const token=crypto.randomUUID()
            values.set(token,value)
            return token
          },
          async compare(value,token){return values.has(token)&&values.get(token)===value}
        }`]
    ]).get(specifier)
    return stub?{shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(stub)}:next(specifier,context)
  }
})
const {saveProduct}=await import('../src/services/catalog.js')
const {syncHealthProducts}=await import('../src/services/catalog-maintenance.js')
const {purchase}=await import('../src/services/accounting.js')
const {setPartner,changeUsername,resetPassword,login}=await import('../src/services/accounts.js')
const {rewardStatus}=await import('../src/services/rewards.js')
const withdrawals=await import('../src/services/withdrawals.js')
const {users,userDetail,incomeRecords,rebates,overview}=await import('../src/services/queries.js')
const {auditAccount}=await import('../src/services/audit.js')
hooks.deregister()

// Use real service queries and transaction logic. Translate only dialect syntax.
// A single connection queue models the accounting lock, not InnoDB contention.
async function fixture(){
  const sql=new DatabaseSync(':memory:')
  sql.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,parent_id INTEGER,username TEXT UNIQUE,password_hash TEXT,nickname TEXT DEFAULT 'test');
    CREATE TABLE user_addresses(user_id INTEGER PRIMARY KEY,recipient TEXT,phone TEXT,detail TEXT);
    CREATE TABLE products(id INTEGER PRIMARY KEY,price_units INTEGER,is_active INTEGER,name TEXT,subtitle TEXT,
      category TEXT,description TEXT,image TEXT,detail_images TEXT,sort_order INTEGER DEFAULT 0);
    INSERT INTO products(id,price_units,is_active,name) VALUES(1,39900,1,'test');
    CREATE TABLE wallets(user_id INTEGER PRIMARY KEY,balance_units INTEGER);
    CREATE TABLE rebate_accounts(user_id INTEGER PRIMARY KEY,paid_units INTEGER,has_anomaly INTEGER);
    CREATE TABLE team_market_totals(owner_user_id INTEGER,direct_child_user_id INTEGER,consumption_units INTEGER,PRIMARY KEY(owner_user_id,direct_child_user_id));
    CREATE TABLE orders(id INTEGER PRIMARY KEY,order_no TEXT,user_id INTEGER,product_id INTEGER,product_snapshot TEXT,address_snapshot TEXT,quantity INTEGER,total_units INTEGER,idempotency_key TEXT,request_hash TEXT,created_at TEXT,UNIQUE(user_id,idempotency_key));
    CREATE TABLE wallet_ledger(id INTEGER PRIMARY KEY,user_id INTEGER,type TEXT,title TEXT,note TEXT,amount_units INTEGER,balance_before_units INTEGER,balance_after_units INTEGER,source_key TEXT UNIQUE,admin_id INTEGER,created_at TEXT);
    CREATE TABLE rebate_records(id INTEGER PRIMARY KEY,user_id INTEGER,granted_units INTEGER);
    CREATE TABLE voucher_grants(id INTEGER PRIMARY KEY,user_id INTEGER,amount_units INTEGER);
    CREATE TABLE voucher_transfers(id INTEGER PRIMARY KEY,sender_user_id INTEGER,recipient_user_id INTEGER);
    CREATE TABLE withdrawals(id INTEGER PRIMARY KEY,user_id INTEGER,amount_units INTEGER,fee_units INTEGER,net_units INTEGER,status TEXT,
      account_name TEXT,account_cipher TEXT,account_last4 TEXT,idempotency_key TEXT,request_hash TEXT,paid_by INTEGER,paid_at TEXT);
    CREATE TABLE user_alipay(user_id INTEGER PRIMARY KEY,account_cipher TEXT);
    CREATE TABLE audit_logs(admin_id INTEGER,action TEXT,target_id INTEGER,summary TEXT);
    CREATE TABLE direct_referral_rewards(id INTEGER PRIMARY KEY,order_id INTEGER,buyer_user_id INTEGER,beneficiary_user_id INTEGER,order_total_units INTEGER,rate_bps INTEGER,reward_units INTEGER);
    CREATE TABLE reconciliation_issues(id INTEGER PRIMARY KEY,user_id INTEGER,type TEXT,expected_value TEXT,actual_value TEXT,status TEXT DEFAULT 'open');
    CREATE TABLE accounting_lock(id INTEGER PRIMARY KEY);
    INSERT INTO orders(user_id,quantity,total_units) VALUES(1000,1,39900);
  `)
  const all=(query,...args)=>sql.prepare(query).all(...args)
  let queue=Promise.resolve()
  const db={
    async execute(query,args=[]){
      args=args.map(v=>typeof v==='boolean'?Number(v):v)
      if(query.includes('information_schema.CHECK_CONSTRAINTS'))return [[{check_name:'reward_items_range',clause:''},{check_name:'reward_item_amount',clause:''}]]
      if(query.includes('information_schema')){
        const [,table,column]=query.match(/TABLE_NAME='(\w+)' AND COLUMN_NAME=(?:'([^']+)'|\?)/)
        const field=column||args[0]
        return [['reward_version','commission_units','partner_override'].includes(field)
          ? all("SELECT name FROM pragma_table_info(?) WHERE name=?",table,field) : [{}]]
      }
      query=query.trim().replace('<=>',' IS ').replace(' FOR UPDATE','').replace(/ON DUPLICATE KEY UPDATE.*/,'ON CONFLICT DO UPDATE SET consumption_units=consumption_units+excluded.consumption_units')
      if(query.startsWith('SELECT'))return [all(query,...args)]
      try{return [{insertId:sql.prepare(query).run(...args).lastInsertRowid}]}
      catch(error){
        if(error.errcode===2067)error.code='ER_DUP_ENTRY'
        throw error
      }
    },
    async query(query){
      if(query.startsWith('CREATE TABLE')&&!query.includes('item_rewards'))return
      sql.exec(query.replace('INSERT IGNORE','INSERT OR IGNORE').replace(' ENGINE=InnoDB','')
        .replace('BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT','INTEGER PRIMARY KEY')
        .replace('INDEX(user_id,round_order_id,order_id),','').replace(' FOR UPDATE',''))
    },
    async getConnection(){
      const previous=queue
      let release
      queue=new Promise(resolve=>{release=resolve})
      await previous
      return {...db,release,beginTransaction:()=>sql.exec('BEGIN'),commit:()=>sql.exec('COMMIT'),rollback:()=>sql.exec('ROLLBACK')}
    }
  }
  await migrate(db)
  function user(id,parent=null){
    sql.prepare('INSERT INTO users(id,parent_id) VALUES(?,?)').run(id,parent)
    sql.exec(`INSERT INTO user_addresses(user_id) VALUES(${id});
      INSERT INTO wallets VALUES(${id},3000000); INSERT INTO rebate_accounts VALUES(${id},0,0);
      INSERT INTO wallet_ledger(user_id,type,amount_units,balance_before_units,balance_after_units,source_key,note)
      VALUES(${id},'manual_adjustment',3000000,0,3000000,'start-${id}','fixture')`)
  }
  let serial=0
  function historical(parent,n=10){
    for(let i=0;i<n;i++){
      const child=100+serial++
      user(child,parent)
      sql.prepare('INSERT INTO orders(user_id,quantity,total_units) VALUES(?,1,39900)').run(child)
    }
  }
  const buy=(id,quantity=1,key=String(++serial))=>purchase(db,String(id),{productId:'1',quantity,expectedPriceUnits:39900},key)
  const earned=async id=>(await rewardStatus(db,id)).roundUnits
  return {db,sql,all,user,historical,buy,earned}
}

test('admin login edits preserve the other field and roll back if auditing fails (mock bcrypt)',async()=>{
  const {db,user,sql,all}=await fixture()
  user(1)
  const before='13800000001',after='13800000002'
  sql.prepare('UPDATE users SET username=? WHERE id=1').run(before)
  await resetPassword(db,'7','1','fixture-old')
  assert.deepEqual(await changeUsername(db,'7','1',after),{id:'1',username:after})
  await assert.rejects(login(db,before,'fixture-old'),{status:401})
  assert.equal((await login(db,after,'fixture-old')).id,'1')
  assert.deepEqual(await resetPassword(db,'7','1','fixture-new'),{id:'1'})
  await assert.rejects(login(db,after,'fixture-old'),{status:401})
  await assert.rejects(resetPassword(db,'7','999','fixture-new'),{status:404})
  assert.deepEqual(all('SELECT admin_id,target_id,summary FROM audit_logs').map(Object.values),[
    [7,1,'重置登录密码'],[7,1,'修改登录手机号'],[7,1,'重置登录密码']
  ])
  sql.exec("CREATE TRIGGER reject_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'audit unavailable'); END")
  await assert.rejects(resetPassword(db,'7','1','fixture-other'),/audit unavailable/)
  const result=await login(db,after,'fixture-new')
  assert.equal(result.id,'1')
  assert.doesNotMatch(JSON.stringify(result),/password/i)
})

test('only one concurrent username change can claim a phone',async()=>{
  const {db,user,all}=await fixture()
  user(1);user(2)
  const results=await Promise.allSettled(['1','2'].map(id=>changeUsername(db,'7',id,'13800000003')))
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  const failure=results.find(r=>r.status==='rejected').reason
  assert.equal(failure.status,409)
  assert.equal(failure.code,'USERNAME_EXISTS')
  assert.equal(all('SELECT * FROM audit_logs').length,1)
})

test('admin list and detail count distinct direct buyers, including historical orders',async()=>{
  const {db,user,historical,buy}=await fixture()
  user(1);historical(1,9);user(2,1);user(3,2)
  await buy(3)
  async function check(count,qualified){
    const list=await users(db,{keyword:'1',pageSize:1})
    const detail=await userDetail(db,'1')
    assert.equal(list.items[0].id,'1')
    for(const status of [list.items[0],detail.team.summary]){
      assert.equal(status.directBuyers,count)
      assert.equal(status.qualified,qualified)
    }
  }
  await check(9,false)
  await buy(2,2);await buy(2)
  await check(10,true)
  historical(1,1)
  await check(11,true)
})

test('admin withdrawal floors 6%, debits once and rolls back insufficient funds',async()=>{
  const {db,user,all}=await fixture()
  user(1)
  const apply=(amountUnits,key)=>withdrawals.apply(db,'1',{amountUnits},key,'fixture','7')
  const result=await apply(5001,'first')
  assert.equal(result.feeUnits,300)
  assert.equal(result.netUnits,4701)
  assert.equal((await apply(5001,'first')).replayed,true)
  await assert.rejects(apply(3000000,'second'),{code:'INSUFFICIENT_BALANCE'})
  assert.equal(all('SELECT balance_units FROM wallets')[0].balance_units,2994999)
  assert.deepEqual(all("SELECT amount_units FROM wallet_ledger WHERE type='withdrawal'").map(r=>r.amount_units),[-5001])
  assert.equal(all("SELECT * FROM withdrawals WHERE status='paid'").length,1)
  assert.equal(all("SELECT * FROM audit_logs WHERE action='withdrawal.create'").length,1)
})

test('repeat migration preserves old orders and creates a zero round without retroactive awards',async()=>{
  const {db,all,user,historical,buy}=await fixture()
  user(1);historical(1,9);user(2,1)
  await migrate(db)
  assert.equal(all('SELECT price_units FROM products')[0].price_units,39900)
  assert.equal(all('SELECT COUNT(*) n FROM orders WHERE reward_version=0 AND total_units=39900')[0].n,10)
  assert.equal((await rewardStatus(db,1)).qualified,false)
  assert.equal(all('SELECT * FROM item_rewards').length,0)
  await buy(2,2);await buy(2)
  await migrate(db)
  const status=await rewardStatus(db,1)
  assert.equal(status.directBuyers,10);assert.equal(status.qualified,true);assert.equal(status.roundUnits,60000)
  assert.match(tables.find(t=>t.includes('EXISTS orders (')), /reward_version TINYINT NOT NULL DEFAULT 0/)
})

test('direct even when qualified, skip nonpartners, stop after nearest two other partners',async()=>{
  const {db,user,historical,buy,all}=await fixture()
  for(let i=1;i<=6;i++)user(i,i===1?null:i-1)
  for(const id of [1,2,3,5])historical(id)
  await buy(6,2)
  assert.deepEqual(all('SELECT * FROM item_rewards ORDER BY id').map(r=>[r.user_id,r.kind,r.amount_units]),[[5,'direct',40000],[3,'partner',40000],[2,'partner',40000]])
  for(const id of [1,2,3,4,5,6])assert.equal(await auditAccount(db,id),true)
  assert.equal((await incomeRecords(db,3,{})).team.items[0].type,'partner_reward')
  assert.equal((await rebates(db)).total,3)
  assert.equal((await overview(db)).rebateUnits,120000)
})

test('shared cap truncates an order per item, paused partner blocks higher awards, reset pays upstream only once',async()=>{
  const {db,user,historical,buy,earned}=await fixture()
  user(1);user(2,1);user(3,2);user(4,3)
  historical(2);historical(1)
  await buy(3,14)
  await buy(1)
  await buy(4,3)
  assert.equal(await earned(3),60000);assert.equal(await earned(2),300000);assert.equal(await earned(1),20000)
  await buy(4)
  assert.equal(await earned(3),80000);assert.equal(await earned(1),20000)
  await buy(2,1,'reset')
  assert.equal(await earned(2),0);assert.equal(await earned(1),40000)
  await buy(4)
  assert.equal((await buy(2,1,'reset')).replayed,true)
  assert.equal(await earned(2),20000)
  assert.equal((await incomeRecords(db,2,{})).summary.totalUnits,320000)
  assert.equal(await auditAccount(db,2),true)
  await buy(2)
  assert.equal(await earned(2),0)
})

test('concurrent retries, conflicting key, last slot, paused direct blocks the whole chain',async()=>{
  const {db,user,historical,buy,earned,all}=await fixture()
  user(1);user(2,1);user(3,2);user(4,2);historical(1)
  const results=await Promise.all([buy(3,14,'same'),buy(3,14,'same')])
  assert.deepEqual(results.map(r=>r.replayed),[false,true])
  await assert.rejects(buy(3,1,'same'),{code:'IDEMPOTENCY_CONFLICT'})
  await buy(1)
  await Promise.all([buy(3),buy(4)])
  await buy(4,2)
  assert.equal(await earned(2),300000);assert.equal(await earned(1),20000)
  assert.equal(all('SELECT * FROM item_rewards WHERE user_id=2').length,2)
  assert.equal(await auditAccount(db,2),true)
})

test('failed debit and failed reward insert roll back all state, root purchase has no beneficiaries',async()=>{
  const {user,buy,sql,all,earned}=await fixture()
  user(1);user(2,1)
  await buy(2)
  await assert.rejects(buy(1,100),{code:'INSUFFICIENT_BALANCE'})
  assert.equal(await earned(1),20000)
  sql.exec("CREATE TRIGGER abort_credit BEFORE INSERT ON wallet_ledger WHEN NEW.type='direct_referral_reward' BEGIN SELECT RAISE(ABORT,'credit error'); END")
  await assert.rejects(buy(2,1,'retry'),/credit error/)
  assert.equal(all('SELECT * FROM orders WHERE reward_version=2').length,1)
  assert.equal(all('SELECT balance_units FROM wallets WHERE user_id=2')[0].balance_units,3000000-39900)
  sql.exec('DROP TRIGGER abort_credit')
  await buy(2,1,'retry');await buy(1)
  assert.equal(await earned(1),0)
  assert.equal(all('SELECT * FROM item_rewards').length,2)
})

test('legacy income stays visible but cannot consume the first round or trigger a replay',async()=>{
  const {db,user,buy,sql,earned}=await fixture()
  user(1);user(2,1)
  user(3,1)
  sql.exec(`
    INSERT INTO orders(user_id,quantity,total_units) VALUES(3,1,250000);
    INSERT INTO direct_referral_rewards VALUES(1,2,3,1,250000,2000,50000);
    INSERT INTO rebate_records VALUES(1,1,300000);
    UPDATE rebate_accounts SET paid_units=300000 WHERE user_id=1;
    INSERT INTO wallet_ledger(user_id,type,amount_units,balance_before_units,balance_after_units,source_key)
      VALUES(1,'team_rebate',300000,3000000,3300000,'rebate:1'),
            (1,'direct_referral_reward',50000,3300000,3350000,'direct-referral:1');
    UPDATE wallets SET balance_units=3350000 WHERE user_id=1;
  `)
  assert.equal(await auditAccount(db,1),true)
  assert.equal(await earned(1),0)
  await buy(2)
  assert.equal(await earned(1),20000)
  assert.equal(await auditAccount(db,1),true)
  assert.deepEqual((await incomeRecords(db,1,{})).summary,{referralUnits:70000,teamUnits:300000,totalUnits:370000})
})

test('a paused nonpartner is skipped outside the direct position',async()=>{
  const {user,buy,earned,historical,db}=await fixture()
  user(1);user(2,1);user(3,2);user(4,3);historical(1)
  await buy(3,15)
  assert.equal((await rewardStatus(db,2)).paused,true)
  assert.equal((await rewardStatus(db,2)).qualified,false)
  await buy(1);await buy(4)
  assert.equal(await earned(1),20000)
  assert.equal(await earned(2),300000)
  assert.equal(await earned(3),20000)
})

test('reset and new award serialize in either order, with no backfill or duplicate reset',async()=>{
  for(const first of [true,false]){
    const {db,user,buy,earned}=await fixture()
    user(1);user(2,1)
    await buy(2,16)
    const reset=()=>buy(1,1,'restart'), award=()=>buy(2)
    await Promise.all(first?[reset(),award()]:[award(),reset()])
    await reset()
    assert.equal(await earned(1),first?20000:0)
    assert.equal((await incomeRecords(db,1,{})).summary.totalUnits,first?320000:300000)
  }
})

test('a stale catalog price cannot debit or open a new round',async()=>{
  const {db,user,buy,earned}=await fixture()
  user(1);user(2,1)
  await buy(2)
  await assert.rejects(purchase(db,'1',{productId:'1',quantity:1,expectedPriceUnits:63600},'old'),{code:'PRICE_CHANGED'})
  assert.equal(await earned(1),20000)
})

test('audit flags a changed reward source without compensating or reversing',async()=>{
  const {db,user,buy,sql,all}=await fixture()
  user(1);user(2,1)
  await buy(2)
  sql.exec('UPDATE orders SET total_units=1 WHERE reward_version=2')
  assert.equal(await auditAccount(db,1),false)
  assert.equal(all('SELECT type FROM reconciliation_issues')[0].type,'item_reward_source')
  assert.equal(all('SELECT balance_units FROM wallets WHERE user_id=1')[0].balance_units,3020000)
})

test('custom prices survive edits, order replay, migration and snapshot-based audit',async()=>{
  const {db,user,earned,all,sql}=await fixture()
  user(1);user(2,1);user(3,2)
  const product={name:'test',priceUnits:12345,image:'/images/test.png',active:1}
  const created=await saveProduct(db,null,product,'7')
  assert.equal(created.priceUnits,12345)
  const order=(price,key,quantity=2)=>purchase(db,'3',{productId:created.id,expectedPriceUnits:price,quantity},key)
  const first=await order(12345,'a')
  assert.equal(first.order.totalUnits,24690)
  assert.equal(first.balanceUnits,3000000-24690)
  assert.equal(await earned(2),40000)
  assert.equal((await saveProduct(db,created.id,{...product,priceUnits:1},'7')).priceUnits,1)
  await migrate(db)
  await assert.rejects(order(12345,'b'),{code:'PRICE_CHANGED'})
  const replay=await order(12345,'a')
  assert.equal(replay.replayed,true)
  assert.equal(replay.order.product.priceUnits,12345)
  const second=await order(1,'c',15)
  assert.equal(second.balanceUnits,first.balanceUnits-15)
  assert.equal(await earned(2),300000)
  assert.equal(all('SELECT consumption_units FROM team_market_totals WHERE owner_user_id=2')[0].consumption_units,24705)
  assert.equal(await auditAccount(db,2),true)
  assert.equal(await auditAccount(db,3),true)
  sql.prepare("UPDATE orders SET product_snapshot='{}' WHERE id=?").run(first.order.id)
  assert.equal(await auditAccount(db,2),false)
  assert.equal(await auditAccount(db,3),false)
})

test('catalog maintenance preserves edited prices and reports actual values',async()=>{
  const {db,sql}=await fixture()
  const [product]=await syncHealthProducts(db)
  sql.prepare('UPDATE products SET price_units=76543,commission_units=0,is_active=0 WHERE id=?').run(product.id)
  await migrate(db)
  const [updated]=await syncHealthProducts(db)
  assert.equal(updated.id,product.id)
  assert.equal(updated.commissionUnits,0)
  assert.equal(updated.priceUnits,76543)
  assert.equal(sql.prepare('SELECT price_units FROM products WHERE id=?').get(product.id).price_units,76543)
})

test('manual yes and no persist across qualification changes, migration and purchases without backpay',async()=>{
  const {db,user,historical,earned,buy,all}=await fixture()
  user(1);user(2,1);user(3,2)
  await buy(3)
  assert.equal((await rewardStatus(db,1)).partnerOverride,null)
  await setPartner(db,'7','1',true)
  await setPartner(db,'7','1',true)
  assert.equal(await earned(1),0)
  await buy(3)
  assert.equal(await earned(1),20000)
  await setPartner(db,'7','1',false)
  historical(1)
  await buy(2)
  await migrate(db)
  await buy(3)
  assert.equal(await earned(1),40000) // still earns direct for buyer 2
  const detail=await userDetail(db,'1')
  const list=await users(db,{keyword:'1'})
  for(const status of [detail.team.summary,list.items[0]]){
    assert.equal(status.partnerOverride,false)
    assert.equal(status.directBuyers,11)
    assert.equal(status.qualified,false)
  }
  await setPartner(db,'7','1',true)
  assert.equal(await earned(1),40000)
  await buy(3)
  assert.equal(await earned(1),60000)
  assert.equal(all("SELECT * FROM audit_logs WHERE action='user.partner.set'").length,3)
  assert.equal(await auditAccount(db,1),true)
  await assert.rejects(setPartner(db,'7','999',true),{status:404})
})

test('mixed product rates pay the crossing item in full and pass only that prefix to higher partners',async()=>{
  const {db,user,buy,earned,all}=await fixture()
  user(1);user(2,1);user(3,2);user(4,3)
  await setPartner(db,'7','1',true)
  await saveProduct(db,'1',{commissionUnits:285000},'7')
  await buy(4)
  await setPartner(db,'7','2',true)
  const second=await saveProduct(db,null,{name:'other',priceUnits:101,commissionUnits:12345,image:'/x',active:true},'7')
  const order=key=>purchase(db,'4',{productId:second.id,quantity:5,expectedPriceUnits:101},key)
  const first=await order('other')
  assert.equal(first.order.totalUnits,505)
  assert.equal(first.order.product.commissionUnits,12345)
  assert.deepEqual(all('SELECT user_id,items,amount_units FROM item_rewards WHERE order_id=? ORDER BY id',first.order.id).map(Object.values),
    [[3,2,24690],[2,2,24690],[1,2,24690]])
  assert.equal(await earned(3),309690)
  assert.equal((await rewardStatus(db,3)).paused,true)
  await order('blocked')
  assert.equal(await earned(2),24690)
  await saveProduct(db,second.id,{commissionUnits:0},'7')
  const replay=await order('other')
  assert.equal(replay.replayed,true)
  assert.equal(replay.order.product.commissionUnits,12345)
  for(const id of [1,2,3,4])assert.equal(await auditAccount(db,id),true)
})

test('a crossing partner truncates only its own and higher payouts, direct keeps the whole order',async()=>{
  const {db,user,buy,earned}=await fixture()
  user(1);user(2,1);user(3,2);user(4,3)
  await setPartner(db,'7','2',true)
  await saveProduct(db,'1',{commissionUnits:299999},'7')
  await buy(3)
  await setPartner(db,'7','1',true)
  await saveProduct(db,'1',{commissionUnits:25001},'7')
  await buy(4,5)
  await buy(4,2)
  assert.equal(await earned(3),175007)
  assert.equal(await earned(2),325000)
  assert.equal(await earned(1),25001)
  for(const id of [1,2,3,4])assert.equal(await auditAccount(db,id),true)
})

test('zero commission still debits, qualifies and resets, small commissions can pay over 15 items',async()=>{
  const {db,user,buy,all,earned}=await fixture()
  user(1);user(2,1);user(3,2)
  await saveProduct(db,'1',{commissionUnits:400001},'7')
  await buy(3,2)
  assert.equal(await earned(2),400001)
  await saveProduct(db,'1',{commissionUnits:0},'7')
  await migrate(db)
  const zero=await buy(2)
  assert.equal(zero.order.product.commissionUnits,0)
  assert.equal(zero.balanceUnits,3000000+400001-39900)
  assert.equal((await rewardStatus(db,1)).directBuyers,1)
  assert.equal(await earned(2),0)
  assert.equal(all('SELECT * FROM item_rewards').length,1)
  assert.equal(all("SELECT * FROM wallet_ledger WHERE amount_units=0").length,0)
  await saveProduct(db,'1',{commissionUnits:1},'7')
  await buy(3,40)
  assert.equal(await earned(2),40)
  assert.equal(await auditAccount(db,2),true)
})

test('v1 boundaries and earnings survive upgrade, v2 audit rejects a changed rate or post-limit item',async()=>{
  const {db,user,sql,buy,earned,all}=await fixture()
  user(1);user(2,1)
  const boundary=await buy(1)
  await buy(2,14)
  sql.exec("UPDATE orders SET reward_version=1,product_snapshot=json_remove(product_snapshot,'$.commissionUnits') WHERE reward_version=2")
  await migrate(db)
  assert.equal((await rewardStatus(db,1)).roundOrderId,boundary.order.id)
  assert.equal(await earned(1),280000)
  await saveProduct(db,'1',{commissionUnits:25000},'7')
  const {order}=await buy(2,3)
  assert.equal(await earned(1),305000)
  assert.equal(await auditAccount(db,1),true)
  assert.equal(await auditAccount(db,2),true)
  sql.prepare("UPDATE orders SET product_snapshot=json_set(product_snapshot,'$.commissionUnits',1) WHERE id=?").run(order.id)
  assert.equal(await auditAccount(db,1),false)
  sql.prepare('UPDATE orders SET product_snapshot=? WHERE id=?').run(JSON.stringify(order.product),order.id)
  sql.exec("DELETE FROM reconciliation_issues")
  sql.prepare('UPDATE item_rewards SET items=2,amount_units=50000 WHERE order_id=?').run(order.id)
  assert.equal(await auditAccount(db,1),false)
  assert.equal(all("SELECT * FROM reconciliation_issues WHERE type='item_reward_source'").length,1)
})

test('concurrent orders, retry and rate edit serialize without duplicate crossing rewards',async()=>{
  const {db,user,all,buy,earned}=await fixture()
  user(1);user(2,1)
  await buy(2,14)
  await saveProduct(db,'1',{commissionUnits:33333},'7')
  const [a,b,,c]=await Promise.all([buy(2,2,'A'),buy(2,2,'A'),saveProduct(db,'1',{commissionUnits:44444},'7'),buy(2,2,'B')])
  assert.equal(a.order.id,b.order.id)
  assert.equal(b.replayed,true)
  assert.equal(c.order.product.commissionUnits,44444)
  assert.equal(await earned(1),313333)
  assert.equal(all('SELECT * FROM item_rewards').length,2)
  assert.equal(await auditAccount(db,1),true)
})

test('migration replaces only legacy item checks using their database names and is repeatable',async()=>{
  const ddl=[]
  const db={
    async query(sql){if(sql.startsWith('ALTER TABLE'))ddl.push(sql)},
    async execute(sql){
      if(sql.includes('CHECK_CONSTRAINTS'))return [ddl.length?[
        {check_name:'reward_items_range',clause:'items between 1 and 999'},
        {check_name:'reward_item_amount',clause:'amount_units=items*commission_units'}
      ]:[
        {check_name:'item_rewards_chk_2',clause:'(`items` between 1 and 15)'},
        {check_name:'custom_rate',clause:'(`amount_units` = (`items` * 20000))'},
        {check_name:'boundary',clause:'round_order_id < order_id'}
      ]]
      if(!ddl.length && sql.includes("TABLE_NAME='item_rewards'"))return [[]]
      return [[{}]]
    }
  }
  await migrate(db);await migrate(db)
  assert.equal(ddl.length,1)
  assert.match(ddl[0],/DROP CHECK `item_rewards_chk_2`, DROP CHECK `custom_rate`/)
  assert.doesNotMatch(ddl[0],/boundary/)
  assert.match(ddl[0],/commission_units BIGINT NOT NULL DEFAULT 20000/)
  assert.match(ddl[0],/items BETWEEN 1 AND 999/)
  assert.match(ddl[0],/amount_units=items\*commission_units/)
})

test('partner edits serialize between purchases and failed audit writes roll back both kinds of edits',async()=>{
  const {db,user,sql,all,buy,earned}=await fixture()
  user(1);user(2,1);user(3,2)
  const [before,,after]=await Promise.all([buy(3,1,'before'),setPartner(db,'7','1',true),buy(3,1,'after')])
  assert.notEqual(before.order.id,after.order.id)
  assert.deepEqual(all('SELECT order_id FROM item_rewards WHERE user_id=1').map(r=>String(r.order_id)),[after.order.id])
  sql.exec("CREATE TRIGGER reject_change BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'audit unavailable'); END")
  await assert.rejects(setPartner(db,'7','1',false),/audit unavailable/)
  await assert.rejects(saveProduct(db,'1',{commissionUnits:0},'7'),/audit unavailable/)
  assert.equal((await rewardStatus(db,1)).partnerOverride,true)
  await buy(3)
  assert.equal(await earned(1),40000)
})

test('mixed rates match per-item settlement through multiple rounds and exact boundaries',async()=>{
  const {db,user,buy,earned}=await fixture()
  user(1);user(2,1)
  const schedule=[[0,2],[10000,30],[25,1],[299999,1],[2,3],[1,1],[300001,4],[12345,3],[23456,5],[99999,3]]
  let expected=0
  for(const [rate,count] of schedule){
    if(expected>=300000){
      await buy(2)
      assert.equal(await earned(1),expected)
      await buy(1)
      expected=0
    }
    await saveProduct(db,'1',{priceUnits:1,commissionUnits:rate},'7')
    await purchase(db,'2',{productId:'1',quantity:count,expectedPriceUnits:1},'rate-'+rate)
    for(let i=0;i<count && expected<300000;i++)expected+=rate
    assert.equal(await earned(1),expected)
    assert.equal((await rewardStatus(db,1)).paused,expected>=300000)
    await saveProduct(db,'1',{priceUnits:39900},'7')
  }
  assert.equal(await auditAccount(db,1),true)
  assert.equal(await auditAccount(db,2),true)
})
