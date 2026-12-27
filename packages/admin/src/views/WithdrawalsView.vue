<script setup>
import {ref,onMounted} from 'vue'
import {api,queryString} from '../../../shared/api.js'
import {money} from '../../../shared/demo.mjs'
import {createRequestId} from '../../../shared/request-id.mjs'
import Feedback from '../components/Feedback.vue'
import Pager from '../components/Pager.vue'
const props=defineProps({selectedUser:Object})
const data=ref({items:[],page:1,total:0}),users=ref([]),keyword=ref(''),selected=ref(null),account=ref(''),amount=ref(''),error=ref(''),notice=ref(''),busy=ref(false),requestKey=ref('')
async function run(fn){if(busy.value)return;busy.value=true;error.value='';try{await fn()}catch(e){error.value=e.message}finally{busy.value=false}}
async function load(page=1){data.value=await api(`/admin/withdrawals?page=${page}`)}
async function search(){const result=await api(`/admin/users${queryString({keyword:keyword.value})}`);users.value=result.items}
async function select(user){
  selected.value=null
  account.value=amount.value=requestKey.value=notice.value=''
  const result=await api(`/admin/users/${user.id}/alipay`)
  account.value=result.account
  selected.value=user
}
function units(value){if(!/^\d+(?:\.\d{1,2})?$/.test(value))throw Error('请输入最多两位小数的提现金额');const n=Math.round(Number(value)*100);if(!Number.isSafeInteger(n)||n<1)throw Error('提现金额必须大于零');return n}
function amounts(value){try{const n=units(value),fee=Math.floor(n*6/100);return {fee,net:n-fee}}catch{return null}}
async function submit(){const n=units(amount.value);if(!confirm(`确认从 ${selected.value.nickname}（ID ${selected.value.id}）的账户扣除 ${money(n)} 券提现吗？`))return;requestKey.value ||= createRequestId();await api(`/admin/users/${selected.value.id}/withdrawals`,{method:'POST',key:requestKey.value,body:{amountUnits:n}});requestKey.value='';selected.value=null;amount.value='';users.value=[];notice.value='提现已完成，线下转账自行处理';await load()}
onMounted(()=>run(async()=>{
  if(props.selectedUser)await select(props.selectedUser)
  await load()
}))
</script>
<template><section class="panel"><Feedback :error="error" :notice="notice"/><h2>为用户提现</h2><p>按输入金额扣除产品券，手续费 6%，转账需线下完成。</p><form class="filter-bar" @submit.prevent="run(search)"><input v-model.trim="keyword" placeholder="手机号、昵称或用户 ID" aria-label="搜索用户"><button :disabled="busy">查询用户</button></form><div v-for="user in users" :key="user.id"><button class="table-button" @click="run(()=>select(user))">{{ user.nickname }} · {{ user.username }} · 余额 {{ money(user.balanceUnits) }} 券</button></div><form v-if="selected" class="form-stack" @submit.prevent="run(submit)"><p>用户 {{ selected.nickname }}（ID {{ selected.id }}）· 余额 {{ money(selected.balanceUnits) }} 券 · 支付宝 {{ account || '未设置，请核实线下收款方式' }}</p><label>提现产品券<input v-model.trim="amount" inputmode="decimal" required></label><p v-if="amounts(amount)">手续费 {{ money(amounts(amount).fee) }} 券，扣除手续费后 {{ money(amounts(amount).net) }} 券</p><button class="primary" :disabled="busy">确认提现</button></form><h2>提现记录</h2><div v-for="item in data.items" :key="item.id" class="panel"><p><strong>{{ item.username }} · #{{ item.id }}</strong> · {{ {pending:'历史待审核',approved:'历史已审核',paid:'提现完成',rejected:'历史已驳回'}[item.status] }}</p><p>提现 {{ money(item.amountUnits) }} 券 · 手续费 {{ money(item.feeUnits) }} 券 · 扣除手续费后 {{ money(item.netUnits) }} 券</p><p>支付宝 {{ item.accountMasked }} · {{ item.createdAt }}</p></div><p v-if="!data.items.length">暂无提现记录</p><Pager :page="data.page" :total="data.total" :disabled="busy" @change="page=>run(()=>load(page))"/></section></template>
