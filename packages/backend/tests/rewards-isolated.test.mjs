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
      ['./accounts.js','export const getAddress=async()=>({}),me=null,publicUser=null']
    ]).get(specifier)
    return stub?{shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(stub)}:next(specifier,context)
  }
})
const {purchase}=await import('../src/services/accounting.js')
const {rewardStatus}=await import('../src/services/rewards.js')
const {incomeRecords,rebates,overview}=await import('../src/services/queries.js')
const {auditAccount}=await import('../src/services/audit.js')
hooks.deregister()

// Use real service queries and transaction logic. Translate only dialect syntax.
// A single connection queue models the accounting lock, not InnoDB contention.
async function fixture(){
  const sql=new DatabaseSync(':memory:')
  sql.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,parent_id INTEGER,nickname TEXT DEFAULT 'test');
    CREATE TABLE products(id INTEGER PRIMARY KEY,price_units INTEGER,is_active INTEGER,name TEXT);
    INSERT INTO products VALUES(1,39900,1,'test');
    CREATE TABLE wallets(user_id INTEGER PRIMARY KEY,balance_units INTEGER);
    CREATE TABLE rebate_accounts(user_id INTEGER PRIMARY KEY,paid_units INTEGER,has_anomaly INTEGER);
    CREATE TABLE team_market_totals(owner_user_id INTEGER,direct_child_user_id INTEGER,consumption_units INTEGER,PRIMARY KEY(owner_user_id,direct_child_user_id));
    CREATE TABLE orders(id INTEGER PRIMARY KEY,order_no TEXT,user_id INTEGER,product_id INTEGER,product_snapshot TEXT,address_snapshot TEXT,quantity INTEGER,total_units INTEGER,idempotency_key TEXT,request_hash TEXT,created_at TEXT,UNIQUE(user_id,idempotency_key));
    CREATE TABLE wallet_ledger(id INTEGER PRIMARY KEY,user_id INTEGER,type TEXT,title TEXT,note TEXT,amount_units INTEGER,balance_before_units INTEGER,balance_after_units INTEGER,source_key TEXT UNIQUE,admin_id INTEGER,created_at TEXT);
    CREATE TABLE rebate_records(id INTEGER PRIMARY KEY,user_id INTEGER,granted_units INTEGER);
    CREATE TABLE voucher_grants(id INTEGER PRIMARY KEY,user_id INTEGER,amount_units INTEGER);
    CREATE TABLE voucher_transfers(id INTEGER PRIMARY KEY,sender_user_id INTEGER,recipient_user_id INTEGER);
    CREATE TABLE withdrawals(id INTEGER PRIMARY KEY,user_id INTEGER,amount_units INTEGER,fee_units INTEGER,net_units INTEGER,status TEXT);
    CREATE TABLE direct_referral_rewards(id INTEGER PRIMARY KEY,order_id INTEGER,buyer_user_id INTEGER,beneficiary_user_id INTEGER,order_total_units INTEGER,rate_bps INTEGER,reward_units INTEGER);
    CREATE TABLE reconciliation_issues(id INTEGER PRIMARY KEY,user_id INTEGER,type TEXT,expected_value TEXT,actual_value TEXT,status TEXT DEFAULT 'open');
    CREATE TABLE accounting_lock(id INTEGER PRIMARY KEY);
    INSERT INTO orders(user_id,quantity,total_units) VALUES(1000,1,39900);
  `)
  const all=(query,...args)=>sql.prepare(query).all(...args)
  let queue=Promise.resolve()
  const db={
    async execute(query,args=[]){
      if(query.includes('information_schema'))return [query.includes("'orders'")?all("SELECT name FROM pragma_table_info('orders') WHERE name='reward_version'"):[{}]]
      query=query.trim().replace('<=>',' IS ').replace(' FOR UPDATE','').replace(/ON DUPLICATE KEY UPDATE.*/,'ON CONFLICT DO UPDATE SET consumption_units=consumption_units+excluded.consumption_units')
      if(query.startsWith('SELECT'))return [all(query,...args)]
      return [{insertId:sql.prepare(query).run(...args).lastInsertRowid}]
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
    sql.exec(`INSERT INTO wallets VALUES(${id},3000000); INSERT INTO rebate_accounts VALUES(${id},0,0);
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
  const buy=(id,quantity=1,key=String(++serial))=>purchase(db,String(id),{productId:'1',quantity,expectedPriceUnits:63600},key)
  const earned=async id=>(await rewardStatus(db,id)).roundUnits
  return {db,sql,all,user,historical,buy,earned}
}

test('repeat migration preserves old orders and creates a zero round without retroactive awards',async()=>{
  const {db,all,user,historical,buy}=await fixture()
  user(1);historical(1,9);user(2,1)
  await migrate(db)
  assert.equal(all('SELECT price_units FROM products')[0].price_units,63600)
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
  assert.equal(all('SELECT * FROM orders WHERE reward_version=1').length,1)
  assert.equal(all('SELECT balance_units FROM wallets WHERE user_id=2')[0].balance_units,3000000-63600)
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
  await assert.rejects(purchase(db,'1',{productId:'1',quantity:1,expectedPriceUnits:39900},'old'),{code:'PRICE_CHANGED'})
  assert.equal(await earned(1),20000)
})

test('audit flags a changed reward source without compensating or reversing',async()=>{
  const {db,user,buy,sql,all}=await fixture()
  user(1);user(2,1)
  await buy(2)
  sql.exec('UPDATE orders SET total_units=1 WHERE reward_version=1')
  assert.equal(await auditAccount(db,1),false)
  assert.equal(all('SELECT type FROM reconciliation_issues')[0].type,'item_reward_source')
  assert.equal(all('SELECT balance_units FROM wallets WHERE user_id=1')[0].balance_units,3020000)
})
