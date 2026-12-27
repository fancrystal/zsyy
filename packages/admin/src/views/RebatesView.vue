<script setup>
import {onMounted,ref} from 'vue'
import {ElTable,ElTableColumn,ElTag} from 'element-plus'
import {api,queryString} from '../../../shared/api.js'
import {money} from '../../../shared/demo.mjs'
import {useTask} from '../../../shared/use-task.js'
import Pager from '../components/Pager.vue'
import Feedback from '../components/Feedback.vue'
const {busy,error,run}=useTask(),userId=ref(''),list=ref({items:[],page:1,total:0}),team=ref(null)
async function load(page=1){list.value=await api(`/admin/rebates${queryString({userId:userId.value,page})}`);team.value=userId.value?await api(`/admin/users/${userId.value}/team`):null}
onMounted(()=>run(()=>load()))
</script>
<template><section class="panel"><Feedback :error="error"/><form class="filter-bar" @submit.prevent="run(()=>load())"><input v-model.trim="userId" inputmode="numeric" placeholder="用户 ID（留空查询全部收益）" aria-label="收益用户ID"><button class="secondary" :disabled="busy">查询收益</button></form><template v-if="team"><div class="stats-grid three"><div v-for="s in [{label:'团队累计消费',value:team.summary.total},{label:'本轮奖励',value:team.summary.roundUnits},{label:'累计已发收益',value:team.incomeSummary.totalUnits}]" :key="s.label" class="stat-card"><span>{{ s.label }}</span><strong>{{ money(s.value) }}<small>券</small></strong></div></div><p v-if="team.hasAnomaly" class="error">该账户存在账务异常，已暂停自动发奖，请先处理对账问题。</p><ElTable :data="team.markets" empty-text="暂无直属市场"><ElTableColumn prop="id" label="直属用户 ID"/><ElTableColumn prop="name" label="昵称"/><ElTableColumn prop="members" label="团队人数"/><ElTableColumn label="累计消费"><template #default="{row}">{{ money(row.units) }} 券</template></ElTableColumn></ElTable><p class="state-note panel-note">直属已购 {{ team.summary.directBuyers }} 人 · {{ team.summary.qualified ? "联创" : "普通用户" }}（{{ team.summary.partnerOverride==null?"自动":"手动" }}） · {{ team.summary.paused ? "本轮已暂停" : "本轮计奖中" }}</p></template><h2 class="section-gap">收益发放明细</h2><ElTable :data="list.items" empty-text="暂无收益发放"><ElTableColumn prop="userId" label="用户 ID" width="90"/><ElTableColumn prop="nickname" label="昵称" min-width="130"/><ElTableColumn label="本次发放" min-width="130"><template #default="{row}">{{ money(row.amountUnits) }} 券</template></ElTableColumn><ElTableColumn prop="note" label="说明" min-width="180"/><ElTableColumn prop="triggerType" label="来源" width="100"/><ElTableColumn prop="createdAt" label="发放时间" min-width="170"/></ElTable><Pager :page="list.page" :total="list.total" :disabled="busy" @change="page=>run(()=>load(page))"/></section></template>
