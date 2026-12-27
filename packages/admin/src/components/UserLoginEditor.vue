<script setup>
import { ref } from 'vue'
import { api } from '../../../shared/api.js'
import { useTask } from '../../../shared/use-task.js'
import Feedback from './Feedback.vue'

const props=defineProps({user:{type:Object,required:true}})
const emit=defineEmits(['renamed'])
const {busy,error,notice,run}=useTask()
const mode=ref(''),phone=ref(''),password=ref(''),repeat=ref('')

function edit(next){
  mode.value=next
  phone.value=password.value=repeat.value=error.value=notice.value=''
}

async function save(){
  if(busy.value || !mode.value)return
  const {id,username,nickname}=props.user
  const rename=mode.value==='username'
  error.value=''
  if(rename){
    if(!/^1[3-9]\d{9}$/.test(phone.value))return error.value='请输入 11 位中国大陆手机号'
    if(phone.value===username)return error.value='新手机号与当前手机号相同'
  }else{
    if(password.value.length<6 || password.value.length>72)return error.value='密码长度须为 6–72 位'
    if(password.value!==repeat.value)return error.value='两次输入的密码不一致'
  }
  const action=rename ? `将登录手机号改为 ${phone.value}，密码保持不变` : '重置登录密码，手机号保持不变'
  if(!confirm(`用户 ${nickname}（ID ${id}，当前账号 ${username}）\n确认${action}？`))return
  await run(async()=>{
    const body=rename ? {username:phone.value} : {password:password.value}
    const result=await api(`/admin/users/${id}/${mode.value}`,{method:'PUT',body})
    if(rename)emit('renamed',result)
    edit('')
  },rename?'登录用户名已修改，请使用新手机号登录':'密码已重置，请使用新密码登录')
}
</script>

<template>
  <section class="login-editor" aria-label="登录账号管理">
    <div v-if="!mode" class="actions">
      <button type="button" class="secondary" @click="edit('username')">修改手机号</button>
      <button type="button" class="secondary" @click="edit('password')">重置密码</button>
    </div>
    <form v-else class="form-stack" @submit.prevent="save">
      <label v-if="mode==='username'">新登录用户名（中国大陆手机号）
        <input v-model.trim="phone" type="tel" inputmode="numeric" autocomplete="off" required maxlength="11" :disabled="busy">
      </label>
      <template v-else>
        <label>新密码（6–72 位）
          <input v-model="password" type="password" autocomplete="new-password" required minlength="6" maxlength="72" :disabled="busy">
        </label>
        <label>再次输入新密码
          <input v-model="repeat" type="password" autocomplete="new-password" required minlength="6" maxlength="72" :disabled="busy">
        </label>
      </template>
      <div class="actions">
        <button class="primary" :disabled="busy">{{ busy?'正在保存…':mode==='username'?'确认修改用户名':'确认重置密码' }}</button>
        <button type="button" class="secondary" :disabled="busy" @click="edit('')">取消</button>
      </div>
    </form>
    <Feedback :error="error" :notice="notice"/>
  </section>
</template>

<style scoped>
.login-editor{margin:16px 0}
.actions{display:flex;flex-wrap:wrap;gap:8px}
</style>
