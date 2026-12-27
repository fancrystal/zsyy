export const tables=[
  `CREATE TABLE IF NOT EXISTS accounting_lock (id INT PRIMARY KEY) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS users (id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,username VARCHAR(50) NOT NULL UNIQUE,password_hash VARCHAR(255) NOT NULL,nickname VARCHAR(60) NOT NULL,invite_code VARCHAR(32) NOT NULL UNIQUE,parent_id BIGINT UNSIGNED NULL,partner_override BOOLEAN NULL,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(parent_id) REFERENCES users(id),INDEX(parent_id)) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS admin_users (id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,username VARCHAR(50) NOT NULL UNIQUE,password_hash VARCHAR(255) NOT NULL,enabled BOOLEAN NOT NULL DEFAULT TRUE) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS user_addresses (user_id BIGINT UNSIGNED PRIMARY KEY,recipient VARCHAR(60) NOT NULL,phone VARCHAR(20) NOT NULL,detail VARCHAR(500) NOT NULL,FOREIGN KEY(user_id) REFERENCES users(id)) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS user_alipay (user_id BIGINT UNSIGNED PRIMARY KEY,account_cipher TEXT NOT NULL,FOREIGN KEY(user_id) REFERENCES users(id)) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS company_profile (id INT PRIMARY KEY,content JSON NOT NULL) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS products (id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,name VARCHAR(100) NOT NULL,subtitle VARCHAR(100) NOT NULL DEFAULT '',category VARCHAR(60) NOT NULL DEFAULT '',description TEXT NOT NULL,image VARCHAR(1000) NOT NULL,detail_images JSON NOT NULL DEFAULT (JSON_ARRAY()),price_units BIGINT NOT NULL,commission_units BIGINT NOT NULL DEFAULT 20000 CHECK(commission_units BETWEEN 0 AND 1000000000000),sort_order INT NOT NULL DEFAULT 0,is_active BOOLEAN NOT NULL DEFAULT TRUE,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,INDEX(is_active,sort_order,id),CHECK(price_units>0),CHECK(sort_order>=0)) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS wallets (user_id BIGINT UNSIGNED PRIMARY KEY,balance_units BIGINT NOT NULL DEFAULT 0,FOREIGN KEY(user_id) REFERENCES users(id),CHECK(balance_units>=0)) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS withdrawals (id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,user_id BIGINT UNSIGNED NOT NULL,amount_units BIGINT NOT NULL,fee_units BIGINT NOT NULL,net_units BIGINT NOT NULL,account_name VARCHAR(60) NOT NULL,account_cipher TEXT NOT NULL,account_last4 VARCHAR(4) NOT NULL,idempotency_key VARCHAR(80) NOT NULL,request_hash VARCHAR(64) NOT NULL,status VARCHAR(20) NOT NULL DEFAULT 'pending',reason VARCHAR(500) NULL,reviewed_by BIGINT UNSIGNED NULL,reviewed_at TIMESTAMP NULL,paid_by BIGINT UNSIGNED NULL,paid_at TIMESTAMP NULL,transfer_note VARCHAR(500) NULL,proof LONGBLOB NULL,proof_type VARCHAR(30) NULL,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(user_id,idempotency_key),INDEX(status,id),FOREIGN KEY(user_id) REFERENCES users(id)) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS wallet_ledger (id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,user_id BIGINT UNSIGNED NOT NULL,type VARCHAR(30) NOT NULL,title VARCHAR(100) NOT NULL,note VARCHAR(500) NOT NULL,amount_units BIGINT NOT NULL,balance_before_units BIGINT NOT NULL,balance_after_units BIGINT NOT NULL,source_key VARCHAR(191) NOT NULL UNIQUE,admin_id BIGINT UNSIGNED NULL,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(user_id) REFERENCES users(id),INDEX(user_id,id)) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS voucher_grants (id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,user_id BIGINT UNSIGNED NOT NULL,admin_id BIGINT UNSIGNED NOT NULL,amount_units BIGINT NOT NULL,note VARCHAR(500) NOT NULL,idempotency_key VARCHAR(80) NOT NULL,request_hash VARCHAR(64) NOT NULL,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(admin_id,idempotency_key),FOREIGN KEY(user_id) REFERENCES users(id)) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS orders (id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,reward_version TINYINT NOT NULL DEFAULT 0,order_no VARCHAR(64) NOT NULL UNIQUE,user_id BIGINT UNSIGNED NOT NULL,product_id BIGINT UNSIGNED NOT NULL,product_snapshot JSON NOT NULL,address_snapshot JSON NOT NULL,quantity INT NOT NULL,total_units BIGINT NOT NULL,idempotency_key VARCHAR(80) NOT NULL,request_hash VARCHAR(64) NOT NULL,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(user_id,idempotency_key),FOREIGN KEY(user_id) REFERENCES users(id),FOREIGN KEY(product_id) REFERENCES products(id),INDEX(user_id,id),INDEX(created_at,id)) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS team_market_totals (owner_user_id BIGINT UNSIGNED NOT NULL,direct_child_user_id BIGINT UNSIGNED NOT NULL,consumption_units BIGINT NOT NULL DEFAULT 0,PRIMARY KEY(owner_user_id,direct_child_user_id),FOREIGN KEY(owner_user_id) REFERENCES users(id),FOREIGN KEY(direct_child_user_id) REFERENCES users(id),CHECK(consumption_units>=0)) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS rebate_accounts (user_id BIGINT UNSIGNED PRIMARY KEY,paid_units BIGINT NOT NULL DEFAULT 0,entitled_units BIGINT NOT NULL DEFAULT 0,has_anomaly BOOLEAN NOT NULL DEFAULT FALSE,FOREIGN KEY(user_id) REFERENCES users(id)) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS rebate_records (id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,user_id BIGINT UNSIGNED NOT NULL,trigger_type VARCHAR(30) NOT NULL,trigger_ref VARCHAR(100) NOT NULL,total_units BIGINT NOT NULL,largest_units BIGINT NOT NULL,largest_child_id BIGINT UNSIGNED NULL,eligible_units BIGINT NOT NULL,entitled_units BIGINT NOT NULL,paid_before_units BIGINT NOT NULL,granted_units BIGINT NOT NULL,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(user_id,entitled_units),FOREIGN KEY(user_id) REFERENCES users(id),INDEX(user_id,id)) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS direct_referral_rewards (id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,order_id BIGINT UNSIGNED NOT NULL UNIQUE,beneficiary_user_id BIGINT UNSIGNED NOT NULL,buyer_user_id BIGINT UNSIGNED NOT NULL,order_total_units BIGINT NOT NULL,rate_bps INT NOT NULL,reward_units BIGINT NOT NULL,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(order_id) REFERENCES orders(id),FOREIGN KEY(beneficiary_user_id) REFERENCES users(id),FOREIGN KEY(buyer_user_id) REFERENCES users(id),INDEX(beneficiary_user_id,id),CHECK(order_total_units>0),CHECK(rate_bps=2000),CHECK(reward_units>=0)) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS item_rewards (
    id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
    order_id BIGINT UNSIGNED NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,
    round_order_id BIGINT UNSIGNED NOT NULL,
    kind VARCHAR(16) NOT NULL,
    items INT NOT NULL,
    commission_units BIGINT NOT NULL DEFAULT 20000,
    amount_units BIGINT NOT NULL,
    UNIQUE(order_id,user_id), INDEX(user_id,round_order_id,order_id),
    FOREIGN KEY(order_id) REFERENCES orders(id), FOREIGN KEY(user_id) REFERENCES users(id),
    CHECK(kind IN ('direct','partner')), CONSTRAINT reward_items_range CHECK(items BETWEEN 1 AND 999),
    CONSTRAINT reward_item_amount CHECK(commission_units BETWEEN 1 AND 1000000000000 AND amount_units=items*commission_units), CHECK(round_order_id<order_id)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS voucher_transfers (id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,transfer_no VARCHAR(64) NOT NULL UNIQUE,sender_user_id BIGINT UNSIGNED NOT NULL,recipient_user_id BIGINT UNSIGNED NOT NULL,amount_units BIGINT NOT NULL,note VARCHAR(500) NOT NULL DEFAULT '',idempotency_key VARCHAR(80) NOT NULL,request_hash VARCHAR(64) NOT NULL,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(sender_user_id,idempotency_key),FOREIGN KEY(sender_user_id) REFERENCES users(id),FOREIGN KEY(recipient_user_id) REFERENCES users(id),INDEX(sender_user_id,id),INDEX(recipient_user_id,id),CHECK(amount_units>0),CHECK(sender_user_id<>recipient_user_id)) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS audit_logs (id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,admin_id BIGINT UNSIGNED NULL,action VARCHAR(80) NOT NULL,target_id VARCHAR(80) NOT NULL,summary VARCHAR(500) NOT NULL,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS job_runs (id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,run_key VARCHAR(100) NOT NULL UNIQUE,business_date DATE NOT NULL,status VARCHAR(30) NOT NULL,scanned INT NOT NULL DEFAULT 0,granted_units BIGINT NOT NULL DEFAULT 0,error_message VARCHAR(500) NULL,started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,finished_at TIMESTAMP NULL) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS reconciliation_issues (id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,user_id BIGINT UNSIGNED NULL,type VARCHAR(60) NOT NULL,expected_value VARCHAR(100) NOT NULL,actual_value VARCHAR(100) NOT NULL,status VARCHAR(20) NOT NULL DEFAULT 'open',created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,INDEX(user_id,status)) ENGINE=InnoDB`
]
// Old MySQL installations assigned their own names to both fixed-rate checks.
// Replace only those checks and add the historical unit rate in one ALTER.
async function migrateRewards(db){
  const [columns]=await db.execute("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='item_rewards' AND COLUMN_NAME='commission_units'")
  const [checks]=await db.execute(`SELECT t.CONSTRAINT_NAME AS check_name,c.CHECK_CLAUSE AS clause
    FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c
      ON c.CONSTRAINT_SCHEMA=t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME=t.CONSTRAINT_NAME
    WHERE t.TABLE_SCHEMA=DATABASE() AND t.TABLE_NAME='item_rewards' AND t.CONSTRAINT_TYPE='CHECK'`)
  const changes=[]
  for(const {check_name,clause} of checks){
    const expression=clause.toLowerCase().replace(/[`\s()]/g,'')
    if(expression==='itemsbetween1and15'||expression==='amount_units=items*20000'){
      changes.push('DROP CHECK `'+check_name.replaceAll('`','``')+'`')
    }
  }
  if(!columns.length)changes.push('ADD COLUMN commission_units BIGINT NOT NULL DEFAULT 20000')
  if(!checks.some(c=>c.check_name==='reward_items_range'))
    changes.push('ADD CONSTRAINT reward_items_range CHECK(items BETWEEN 1 AND 999)')
  if(!checks.some(c=>c.check_name==='reward_item_amount'))
    changes.push('ADD CONSTRAINT reward_item_amount CHECK(commission_units BETWEEN 1 AND 1000000000000 AND amount_units=items*commission_units)')
  if(changes.length)await db.query('ALTER TABLE item_rewards '+changes.join(', '))
}

export async function migrate(db){
  for(const sql of tables)await db.query(sql)
  await db.query('INSERT IGNORE INTO accounting_lock(id) VALUES(1)')
  const [version]=await db.execute("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='orders' AND COLUMN_NAME='reward_version'")
  if(!version.length)await db.query('ALTER TABLE orders ADD COLUMN reward_version TINYINT NOT NULL DEFAULT 0')
  const columns={phase:"VARCHAR(20) NOT NULL DEFAULT 'verify'",cursor_id:'BIGINT UNSIGNED NOT NULL DEFAULT 0',max_user_id:'BIGINT UNSIGNED NOT NULL DEFAULT 0',source_issues:'INT NOT NULL DEFAULT 0',lease_until:'DATETIME NULL',owner_token:'VARCHAR(36) NULL',attempts:'INT NOT NULL DEFAULT 0'}
  for(const [name,type] of Object.entries(columns)){
    const [found]=await db.execute('SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=\'job_runs\' AND COLUMN_NAME=?',[name])
    if(!found.length)await db.query(`ALTER TABLE job_runs ADD COLUMN ${name} ${type}`)
  }
  const [partner]=await db.execute("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='users' AND COLUMN_NAME='partner_override'")
  if(!partner.length)await db.query('ALTER TABLE users ADD COLUMN partner_override BOOLEAN NULL')
  await migrateRewards(db)
  const productColumns={commission_units:'BIGINT NOT NULL DEFAULT 20000 CHECK(commission_units BETWEEN 0 AND 1000000000000)',detail_images:'JSON NOT NULL DEFAULT (JSON_ARRAY())',sort_order:'INT NOT NULL DEFAULT 0'}
  for(const [name,type] of Object.entries(productColumns)){
    const [found]=await db.execute('SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=\'products\' AND COLUMN_NAME=?',[name])
    if(!found.length)await db.query(`ALTER TABLE products ADD COLUMN ${name} ${type}`)
  }
}
