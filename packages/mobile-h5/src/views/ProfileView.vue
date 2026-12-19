<script setup>
import { reactive, ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { state, rebate, largestMarketId, saveAddress, isDemo, loadLedger, loadTransfers, transfer, income, loadIncome, refreshSession, saveProfile, signOut } from '../../../shared/store.js'
import { money } from '../../../shared/demo.mjs'
import { incomeText, incomeTitle } from '../../../shared/income.js'
import Icon from '../../../shared/Icon.vue'
import Modal from '../components/Modal.vue'
import { api } from '../../../shared/api.js'
const withdrawalForm=reactive({amount:'',account:''}),alipay=ref(''),withdrawals=ref([]),withdrawalKey=ref(''),withdrawalPage=ref({page:1,total:0})
const pendingKey=()=>`zsyy-withdrawal-${state.value.profile.id}`
async function loadWithdrawals(page=1){const data=await api(`/withdrawals?page=${page}`);withdrawals.value=page===1?data.items:[...withdrawals.value,...data.items];withdrawalPage.value=data;if(page===1){const pending=localStorage.getItem(pendingKey());if(pending&&(await api(`/withdrawals/request/${encodeURIComponent(pending)}`)).exists){localStorage.removeItem(pendingKey());withdrawalKey.value='';message.value='上次提现申请已提交，请查看记录'}}}
async function submitWithdrawal(){if(busy.value)return;busy.value=true;error.value='';try{const units=amountUnits(withdrawalForm.amount);withdrawalKey.value=localStorage.getItem(pendingKey())||requestKey();localStorage.setItem(pendingKey(),withdrawalKey.value);await api('/withdrawals',{method:'POST',key:withdrawalKey.value,body:{amountUnits:units,account:withdrawalForm.account.trim()}});localStorage.removeItem(pendingKey());withdrawalKey.value='';withdrawalForm.amount='';await Promise.all([loadWithdrawals(),refreshSession()]);message.value='提现已完成，请线下处理转账'}catch(e){if(e.status>=400&&e.status<500){localStorage.removeItem(pendingKey());withdrawalKey.value=''}error.value=e.message}finally{busy.value=false}}
const incomeBusy=ref(false)
async function moreIncome(category){if(incomeBusy.value)return;incomeBusy.value=true;error.value='';try{await loadIncome(category)}catch(e){error.value=e.message}finally{incomeBusy.value=false}}
const panel = ref(''), error = ref(''), message = ref(''), address = reactive({ recipient: '', phone: '', detail: '' }), transferForm = reactive({ recipientPhone: '', amount: '', note: '' })
const titles = { address: '默认收货地址', team: '我的团队', ledger: '产品券明细', transfer: '转账产品券', transfers: '转账明细', rebate: '收益记录', invite: '邀请好友' }
titles.profile='个人资料'
titles.withdrawal='申请提现'
const router=useRouter(),nickname=ref(''),busy=ref(false)
const inviteLink=()=>`${window.location.origin}${window.location.pathname}#/login?invite=${encodeURIComponent(state.value.profile.inviteCode)}`
async function refresh(){if(isDemo)return;try{await Promise.all([refreshSession(),loadLedger(),loadTransfers(),loadIncome()])}catch(e){error.value=e.message}}
onMounted(refresh)
async function open(name) { error.value = ''; message.value = ''; if (name === 'address') Object.assign(address, state.value.address || { recipient: '', phone: '', detail: '' });if(name==='transfer')Object.assign(transferForm,{recipientPhone:'',amount:'',note:''});if(name==='profile')nickname.value=state.value.profile.nickname; panel.value = name;if(!isDemo){try{if(name==='withdrawal'||name==='profile'){const saved=await api('/me/alipay');alipay.value=saved.account;withdrawalForm.account=saved.account}if(name==='withdrawal')await loadWithdrawals();if(name==='ledger')await loadLedger();if(name==='transfers')await loadTransfers();if(name==='rebate')await loadIncome();if(name==='team')await refreshSession()}catch(e){error.value=e.message}} }
async function save() { if(busy.value)return;busy.value=true;try { await saveAddress({ ...address }); panel.value = ''; message.value = '默认收货地址已保存' } catch (e) { error.value = e.message }finally{busy.value=false} }
async function editProfile(){busy.value=true;try{await api('/me/alipay',{method:'PUT',body:{account:alipay.value.trim()}});await saveProfile(nickname.value);panel.value='';message.value='个人资料已保存'}catch(e){error.value=e.message}finally{busy.value=false}}
async function logout(){try{await signOut();router.replace('/login')}catch(e){error.value=e.message}}
async function more(){try{await loadLedger(state.value.ledgerPage.page+1)}catch(e){error.value=e.message}}
async function moreTransfers(){try{await loadTransfers(state.value.transferPage.page+1)}catch(e){error.value=e.message}}
function requestKey(){return globalThis.crypto?.randomUUID?.()||`${Date.now()}-${Math.random().toString(36).slice(2)}`}
function amountUnits(value){const amount=String(value).trim();if(!/^\d+(?:\.\d{1,2})?$/.test(amount))throw new Error('请输入最多两位小数的转账产品券数量');const units=Math.round(Number(amount)*100);if(!Number.isSafeInteger(units)||units<1)throw new Error('转账数量必须大于 0');return units}
function withdrawalAmounts(value){try{const units=amountUnits(value),fee=Math.floor(units*6/100);return {fee,net:units-fee}}catch{return null}}
async function submitTransfer(){if(busy.value)return;busy.value=true;error.value='';try{await transfer({recipientPhone:transferForm.recipientPhone.trim(),amountUnits:amountUnits(transferForm.amount),note:transferForm.note.trim(),key:requestKey()});panel.value='';message.value='产品券已转账，无法撤销'}catch(e){error.value=e.message}finally{busy.value=false}}
async function copyLink(){try{await navigator.clipboard.writeText(inviteLink());message.value='邀请链接已复制'}catch{error.value='无法复制，请长按下方邀请链接手动复制'}}
async function copy() { try { await navigator.clipboard.writeText(state.value.profile.inviteCode); message.value = '邀请码已复制' } catch { error.value = '暂时无法复制，请长按邀请码手动复制' } }
</script>
<template>
  <section v-if="!state.profile" class="empty-state"><h1>登录后管理我的账户</h1><RouterLink class="primary" to="/login">登录 / 注册</RouterLink></section>
  <template v-else>
  <div class="profile-header">
    <span class="avatar">{{ state.profile.nickname.slice(0,1) }}</span>
    <div>
      <h1>{{ state.profile.nickname }}
        <span class="member-tag" :class="{ 'partner-tag': rebate.qualified }">{{ rebate.qualified ? '联创会员' : '普通用户' }}</span>
      </h1>
      <p>ID {{ state.profile.id }}<span>邀请码 {{ state.profile.inviteCode }}</span></p>
    </div>
  </div>
  <section v-if="rebate.paused" role="alert" class="reward-alert">
    <strong><span class="reset-tag">待重置</span>本轮收益已达 3000 券</strong>
    <p>直推和联创奖励已暂停。本人购买 1 件商品即可重置本轮计数，恢复领奖。历史收益保留，暂停期间的奖励不补发。</p>
    <RouterLink to="/mall">去商城购买</RouterLink>
  </section>
  <section class="wallet-card"><div class="wallet-heading"><span><Icon name="ticket" :size="18" />我的产品券</span><button @click="open('ledger')">收支明细 <Icon name="arrow" :size="14" /></button></div><div class="wallet-amount">{{ money(state.balanceUnits) }}<small>券</small></div><p>可用于商城商品购买</p><div class="wallet-bottom"><span>累计总收益 <strong>{{ money(income.summary.totalUnits) }}</strong> 券</span><Icon name="shield" :size="17" /></div></section>
  <div class="section-title profile-section-title"><h2>我的团队</h2><button class="text-button" @click="open('team')">查看团队 <Icon name="arrow" :size="15" /></button></div>
  <button class="team-summary" @click="open('team')"><div><strong>{{ state.markets.length }}</strong><span>直属下线</span></div><div><strong>{{ state.markets.reduce((n, m) => n + m.members, 0) }}</strong><span>团队人数</span></div><div><strong>{{ money(rebate.total) }}</strong><span>团队累计消费 / 券</span></div></button>
  <p v-if="message && !panel" class="success-note" role="status">{{ message }}</p>
  <div class="menu-group"><button @click="open('address')"><span class="menu-icon blue"><Icon name="pin" :size="20" /></span><span><strong>默认收货地址</strong><small>{{ state.address ? `${state.address.recipient} · ${state.address.detail}` : '填写线下发货的收货信息' }}</small></span><Icon name="arrow" :size="17" /></button><button @click="open('invite')"><span class="menu-icon gold"><Icon name="team" :size="20" /></span><span><strong>邀请好友</strong><small>分享邀请码，加入我的团队</small></span><Icon name="arrow" :size="17" /></button><button @click="open('rebate')"><span class="menu-icon green"><Icon name="chart" :size="20" /></span><span><strong>收益记录</strong><small>每一笔产品券收益，都有记录</small></span><Icon name="arrow" :size="17" /></button><button @click="open('transfer')"><span class="menu-icon gold"><Icon name="ticket" :size="20" /></span><span><strong>转账产品券</strong><small>按手机号向已注册用户转账</small></span><Icon name="arrow" :size="17" /></button><button @click="open('transfers')"><span class="menu-icon blue"><Icon name="clock" :size="20" /></span><span><strong>转账明细</strong><small>查看转入和转出记录</small></span><Icon name="arrow" :size="17" /></button><RouterLink to="/orders"><span class="menu-icon blue"><Icon name="orders" :size="20" /></span><span><strong>我的订单</strong><small>查看全部购买记录</small></span><Icon name="arrow" :size="17" /></RouterLink></div>
  <div v-if="!isDemo" class="menu-group"><button @click="open('withdrawal')"><span class="menu-icon gold"><Icon name="ticket" :size="20" /></span><span><strong>申请提现</strong><small>手续费 6%，支付宝线下转账</small></span><Icon name="arrow" :size="17" /></button></div>
  <div class="rule-note"><Icon name="shield" :size="18" /><p>产品券可用于商城购买或申请提现。提现手续费为 6%。</p></div>
  <div v-if="!isDemo" class="account-actions"><button class="secondary" @click="open('profile')">编辑个人资料</button><button class="secondary" @click="refresh">刷新账户</button><button class="secondary" @click="logout">退出登录</button></div>
  <p v-if="error && !panel" class="error" role="alert">{{ error }}</p>
  <Modal v-if="panel" :title="titles[panel]" @close="panel = ''">
    <template v-if="panel==='withdrawal'"><form class="form-stack" @submit.prevent="submitWithdrawal"><p>可用 {{ money(state.balanceUnits) }} 券，手续费 6%。</p><label>提现产品券<input v-model.trim="withdrawalForm.amount" inputmode="decimal" required placeholder="例如 100.00"></label><p v-if="withdrawalAmounts(withdrawalForm.amount)">手续费 {{ money(withdrawalAmounts(withdrawalForm.amount).fee) }} 券，扣除手续费后 {{ money(withdrawalAmounts(withdrawalForm.amount).net) }} 券</p><label>支付宝账号<input v-model.trim="withdrawalForm.account" maxlength="200" required></label><p>确认提现后立即扣除产品券，支付宝账号将保存到个人资料，线下转账自行处理。</p><button class="primary" :disabled="busy">确认提现</button></form><p v-if="message" class="success-note">{{ message }}</p><h3>提现记录</h3><div v-for="item in withdrawals" :key="item.id" class="ledger-row"><div><strong>{{ {pending:'历史待审核',approved:'历史已审核',paid:'提现完成',rejected:'历史已驳回'}[item.status] }}</strong><p>提现 {{ money(item.amountUnits) }} 券 · 手续费 {{ money(item.feeUnits) }} 券 · 扣除手续费后 {{ money(item.netUnits) }} 券</p><p>支付宝 {{ item.accountMasked }} {{ item.reason || '' }}</p><small>{{ item.createdAt }}</small></div></div><p v-if="!withdrawals.length">暂无提现记录</p><button v-if="withdrawals.length < withdrawalPage.total" class="text-button" @click="loadWithdrawals(withdrawalPage.page+1).catch(e=>error=e.message)">加载更多</button></template>
    <form v-if="panel === 'profile'" class="form-stack" @submit.prevent="editProfile"><label>昵称<input v-model.trim="nickname" required maxlength="60"></label><label>支付宝账号<input v-model.trim="alipay" maxlength="200" placeholder="未设置"></label><p class="muted">用户名和上下线关系不可在此更改。</p><button type="submit" class="primary" :disabled="busy">保存资料</button></form>
    <p v-if="error && !['address','invite'].includes(panel)" class="error" role="alert">{{ error }}</p>
    <div v-if="!isDemo && panel === 'invite'" class="live-invite"><label>我的注册邀请链接<input readonly :value="inviteLink()" aria-label="邀请链接"></label><button class="secondary full" @click="copyLink">复制邀请链接</button></div>
    <button v-if="!isDemo && panel === 'ledger' && state.ledger.length < state.ledgerPage.total" class="text-button" @click="more('ledger')">加载更多流水</button>
    <form v-if="panel === 'address'" class="form-stack" @submit.prevent="save"><label>收件人<input v-model="address.recipient" autocomplete="name" maxlength="40" required placeholder="请输入收件人姓名"></label><label>手机号<input v-model="address.phone" autocomplete="tel" inputmode="tel" type="tel" maxlength="11" required placeholder="请输入 11 位手机号"></label><label>完整收货地址<textarea v-model="address.detail" autocomplete="street-address" rows="3" maxlength="200" required placeholder="省 / 市 / 区 / 街道及门牌号"></textarea></label><p class="muted">修改只影响之后的订单，已购买订单保留原收货信息。</p><p v-if="error" class="error" role="alert">{{ error }}</p><button class="primary full" type="submit">保存默认地址</button></form>
    <form v-if="panel === 'transfer'" class="form-stack" @submit.prevent="submitTransfer"><label>收款方手机号<input v-model.trim="transferForm.recipientPhone" autocomplete="tel" inputmode="tel" type="tel" maxlength="11" required placeholder="请输入已注册的 11 位手机号"></label><label>转账产品券<input v-model.trim="transferForm.amount" inputmode="decimal" required placeholder="例如 100.00"></label><label>备注（可选）<textarea v-model.trim="transferForm.note" rows="2" maxlength="500" placeholder="填写转账说明"></textarea></label><p class="muted">转账即时到账、免手续费且无法撤销；仅转移产品券，不计入消费和收益。</p><p v-if="error" class="error" role="alert">{{ error }}</p><button class="primary full" type="submit" :disabled="busy">确认转账</button></form>
    <template v-if="panel === 'team'"><div class="stat-highlight"><span>团队累计消费</span><strong>{{ money(rebate.total) }}<small>券</small></strong></div><div v-for="market in state.markets" :key="market.id" class="market-row"><span class="mini-avatar">{{ market.name.slice(0, 1) }}</span><div><strong>{{ market.name }} <small v-if="market.id === largestMarketId" class="market-tag">最大市场</small></strong><p>ID {{ market.id }} · 团队 {{ market.members }} 人</p></div><b>{{ money(market.units) }}<small>券</small></b></div><div class="rule-box"><h3>收益规则</h3><p>直属已购 {{ rebate.directBuyers }} 人 · {{ rebate.qualified ? "已获联创资格" : "满 10 人成为联创" }}</p><p>本轮 {{ money(rebate.roundUnits || 0) }} / 3,000 券 · {{ rebate.paused ? "已暂停，购买后开启新轮" : "计奖中" }}</p><p>每件 636 券。直属上级每件获得 200 券，再向上寻找最近两名联创，每人每件 200 券。遇到应获奖但已暂停的上级即停止。</p><p>直推与联创合计满 3000 券暂停，暂停期间不补发。本人每次购买开启新轮，历史收益保留。</p></div></template>
    <template v-if="panel === 'ledger'"><div class="stat-highlight"><span>当前产品券余额</span><strong>{{ money(state.balanceUnits) }}<small>券</small></strong></div><div v-for="item in state.ledger" :key="item.id" class="ledger-row"><span class="menu-icon" :class="item.amountUnits > 0 ? 'green' : 'blue'"><Icon :name="item.type === 'order' ? 'bag' : 'ticket'" :size="20" /></span><div><strong>{{ incomeTitle(item) }}</strong><p>{{ incomeText(item.note) }}</p><small>{{ item.createdAt }}</small></div><b :class="{ 'success-text': item.amountUnits > 0 }">{{ item.amountUnits > 0 ? '+' : '−' }}{{ money(Math.abs(item.amountUnits)) }}</b></div></template>
    <template v-if="panel === 'transfers'"><p class="subtle-note">转账即时到账、不可撤销，不计入消费及收益。</p><div v-for="item in state.transfers" :key="item.id" class="ledger-row"><span class="menu-icon" :class="item.direction === 'in' ? 'green' : 'blue'"><Icon name="ticket" :size="20" /></span><div><strong>{{ item.direction === 'in' ? '转入产品券' : '转出产品券' }}</strong><p>{{ item.direction === 'in' ? `来自 ${item.counterparty.nickname}（${item.counterparty.phone}）` : `转给 ${item.counterparty.nickname}（${item.counterparty.phone}）` }}<template v-if="item.note"> · {{ item.note }}</template></p><small>{{ item.createdAt }}</small></div><b :class="{ 'success-text': item.direction === 'in' }">{{ item.direction === 'in' ? '+' : '−' }}{{ money(item.amountUnits) }}</b></div><p v-if="!state.transfers.length" class="muted">暂无转账记录</p><button v-if="!isDemo && state.transfers.length < state.transferPage.total" class="text-button" @click="moreTransfers">加载更多转账记录</button></template>
    <template v-if="panel === 'rebate'">
      <div class="stat-highlight"><span>累计总收益</span><strong>{{ money(income.summary.totalUnits) }}<small>券</small></strong></div>
      <section v-for="category in [{key:'referral',title:'推荐收益（直推）',label:'推荐收益记录',amount:income.summary.referralUnits},{key:'team',title:'联创奖励及历史团队佣金',label:'团队佣金记录',amount:income.summary.teamUnits}]" :key="category.key" class="income-section" :aria-label="category.label">
        <div class="income-heading"><h3>{{ category.title }}</h3><strong>{{ money(category.amount) }} 券</strong></div>
        <div v-for="item in income[category.key].items" :key="item.id" class="ledger-row"><span class="menu-icon green"><Icon name="chart" /></span><div><strong>{{ category.key==='referral'?'推荐收益到账':item.type==='partner_reward'?'联创奖励到账':'历史团队佣金到账' }}</strong><p>{{ item.createdAt }}</p></div><b class="success-text">+{{ money(item.amountUnits) }}</b></div>
        <p v-if="!income[category.key].items.length" class="muted">暂无收益记录</p>
        <button v-if="!isDemo && income[category.key].items.length < income[category.key].total" class="text-button" :disabled="incomeBusy" @click="moreIncome(category.key)">加载更多{{ category.key==='referral'?'推荐收益':'联创及历史收益' }}</button>
      </section>
      <p class="subtle-note">累计包含历史已到账收益，本轮进度见“我的团队”。</p>
    </template>
    <template v-if="panel === 'invite'"><div class="invite-card"><span class="eyebrow">一起发现美好生活</span><h3>邀请好友，加入团队</h3><p>注册时填写我的邀请码</p><strong class="invite-code">{{ state.profile.inviteCode }}</strong><button class="primary full" @click="copy"><Icon name="copy" :size="17" />复制邀请码</button><p>每人仅绑定一个上线，绑定后不更换。</p></div><p v-if="message" class="success-note" role="status">{{ message }}</p><p v-if="error" class="error" role="alert">{{ error }}</p><p class="subtle-note">此为界面预览，注册及邀请链接将在账号功能接入后提供。</p></template>
  </Modal>
  </template>
</template>
