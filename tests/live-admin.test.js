import { readFileSync } from 'node:fs'
import { test, expect, vi, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import Console from '../packages/admin/src/Console.vue'
import UsersView from '../packages/admin/src/views/UsersView.vue'
let wrapper
afterEach(()=>{wrapper?.unmount();document.body.innerHTML='';vi.unstubAllGlobals()})
const click=async text=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text);expect(b).toBeTruthy();b.click();await flushPromises()}
test('admin confirms each login change separately and can correct conflicts or mismatched passwords',async()=>{
  const user={id:'9',nickname:'示例',username:'13800000001',balanceUnits:0,directBuyers:0,qualified:false}
  const username='13800000002',password=' abc1 ',updates=[]
  const confirm=vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  vi.stubGlobal('confirm',confirm)
  vi.stubGlobal('fetch',async(url,options)=>{
    let data={items:[user],total:1,page:1}
    if(options.method==='PUT'){
      updates.push([url,JSON.parse(options.body)])
      if(updates.length===1)return new Response(JSON.stringify({error:{message:'该手机号已被其他用户使用'}}),{status:409})
      data=url.endsWith('/username')?{id:user.id,username}:{id:user.id}
    }else if(url.endsWith('/9'))data={...user,team:{summary:user,markets:[]}}
    else if(url.endsWith('/ledger'))data.items=[]
    return new Response(JSON.stringify({data}))
  })
  wrapper=mount(UsersView,{attachTo:document.body})
  await flushPromises()
  await click('用户详情')
  const dialog=document.querySelector('dialog')
  const input=async(field,value)=>{
    field.value=value
    field.dispatchEvent(new Event('input',{bubbles:true}))
    await flushPromises()
  }
  await click('修改手机号')
  const phone=dialog.querySelector('input[type="tel"]')
  await input(phone,'123')
  await click('确认修改用户名')
  expect(dialog.textContent).toContain('中国大陆手机号')
  await input(phone,'13800000003')
  await click('确认修改用户名')
  expect(updates).toHaveLength(0)
  await click('确认修改用户名')
  expect(dialog.textContent).toContain('该手机号已被其他用户使用')
  await input(phone,username)
  await click('确认修改用户名')
  expect(updates[1]).toEqual(['/api/admin/users/9/username',{username}])
  expect(wrapper.text()).toContain(username)
  expect(dialog.textContent).toContain(username)
  await click('重置密码')
  const [first,second]=dialog.querySelectorAll('input[type="password"]')
  await input(first,password)
  await input(second,'different')
  await click('确认重置密码')
  expect(dialog.textContent).toContain('两次输入的密码不一致')
  expect(updates).toHaveLength(2)
  await input(second,password)
  await click('确认重置密码')
  expect(updates[2]).toEqual(['/api/admin/users/9/password',{password}])
  expect(confirm.mock.calls.at(-1)[0]).not.toContain(password)
  expect(dialog.querySelector('input[type="password"]')).toBeNull()
  expect(dialog.textContent).toContain('密码已重置')
})
test('administrator signs in, creates a real product through API, and can sign out',async()=>{
  const products=[]
  vi.stubGlobal('fetch',async(url,options={})=>{
    if(url==='/api/admin/me')return new Response(JSON.stringify({error:{message:'请登录'}}),{status:401})
    let data={}
    if(url==='/api/admin/auth/login')data={id:'1',username:'admin'}
    else if(url.startsWith('/api/admin/products')){
      if(options.method==='POST'){const p=JSON.parse(options.body);products.push({...p,id:'9'});data=products[0]}else if(options.method==='PATCH'){Object.assign(products[0],JSON.parse(options.body));data=products[0]}else data={items:products,page:1,pageSize:20,total:products.length}
    }else if(url.startsWith('/api/admin/orders'))data={items:[],total:0}
    else if(url==='/api/admin/overview')data={users:0,orders:0,products:0,spentUnits:0,rebateUnits:0}
    return new Response(JSON.stringify({data}),{status:200})
  })
  wrapper=mount(Console,{attachTo:document.body});await flushPromises()
  await wrapper.get('input[autocomplete="username"]').setValue('admin');await wrapper.get('input[type="password"]').setValue('valid-password-2026');await wrapper.get('form').trigger('submit');await flushPromises()
  expect(document.querySelector('nav[aria-label="后台菜单"]')).not.toBeNull()
  await click('商品管理');await click('新增商品')
  expect(document.querySelector('input[name="sortOrder"]')).not.toBeNull()
  expect(document.querySelector('input[name="commission"]').value).toBe('200.00')
  expect(document.querySelector('dialog').textContent).toContain('详情图片')
  for(const [name,value] of [['name','新建测试商品'],['price','123.45'],['commission','17.35'],['image','/images/shampoo.png']]){const input=document.querySelector(`dialog input[name="${name}"]`);expect(input).not.toBeNull();input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}))}
  document.querySelector('dialog form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));await flushPromises()
  expect(document.body.textContent).toContain('新建测试商品');expect(document.querySelector('dialog')).toBeNull();expect(products[0].priceUnits).toBe(12345);expect(products[0].sortOrder).toBe(0);expect(products[0].detailImages).toEqual([])
  await click('编辑')
  const price=document.querySelector('dialog input[name="price"]')
  expect(price.value).toBe('123.45')
  expect(price.readOnly).toBe(false)
  const commission=document.querySelector('dialog input[name="commission"]')
  expect(commission.value).toBe('17.35')
  expect(products[0].commissionUnits).toBe(1735)
  commission.value='0';commission.dispatchEvent(new Event('input',{bubbles:true}))
  price.value='0';price.dispatchEvent(new Event('input',{bubbles:true}))
  await click('保存商品')
  expect(document.querySelector('dialog .error')).not.toBeNull()
  expect(products[0].priceUnits).toBe(12345)
  price.value='0.29';price.dispatchEvent(new Event('input',{bubbles:true}))
  await click('保存商品')
  expect(products[0].priceUnits).toBe(29)
  expect(products[0].commissionUnits).toBe(0)
  await click('退出登录');expect(document.querySelector('input[type="password"]')).not.toBeNull()
})

test('admin sees partner status and can withdraw for the selected user from list or detail',async()=>{
  const user={id:'42',nickname:'示例用户',username:'example',balanceUnits:10000,directBuyers:10,qualified:true}
  const page={items:[],page:1,total:0}
  const posts=[]
  vi.stubGlobal('confirm',()=>true)
  vi.stubGlobal('fetch',async(url,options)=>{
    let data=page
    if(url==='/api/admin/me')data={username:'admin'}
    if(url==='/api/admin/overview')data={users:2,orders:0,spentUnits:0,rebateUnits:0}
    if(url==='/api/admin/users?page=1')data={...page,total:2,items:[user,{...user,id:'43',directBuyers:9,qualified:false}]}
    if(url==='/api/admin/users/42')data={...user,team:{summary:{directBuyers:10,qualified:true},markets:[]}}
    if(url==='/api/admin/users/42/partner'){
      expect(options.method).toBe('PUT')
      const {qualified}=JSON.parse(options.body)
      data={id:'42',qualified,partnerOverride:qualified}
    }
    if(url==='/api/admin/users/42/alipay')data={account:'example@test.invalid'}
    if(options.method==='POST')posts.push([url,JSON.parse(options.body),options.headers['Idempotency-Key']])
    return new Response(JSON.stringify({data}))
  })
  wrapper=mount(Console,{attachTo:document.body});await flushPromises()
  await click('为用户提现')
  expect(wrapper.find('input[inputmode="decimal"]').exists()).toBe(false)
  await click('用户管理')
  expect(wrapper.text()).toContain('直属已购 10 人')
  expect(wrapper.text()).toContain('直属已购 9 人')
  expect(wrapper.text()).toContain('未达标')
  await click('用户详情')
  expect(document.querySelector('dialog').textContent).toContain('联创 · 直属已购 10 人')
  await click('设为普通用户')
  expect(wrapper.text()).toContain('手动 · 普通用户')
  expect(document.querySelector('dialog').textContent).toContain('后台手动设置')
  await click('设为联创')
  expect(wrapper.text()).toContain('手动 · 联创')
  await click('为该用户提现')
  expect(wrapper.text()).toContain('example@test.invalid')
  await click('用户管理')
  await click('为用户提现')
  expect(wrapper.text()).toContain('example@test.invalid')
  await wrapper.get('input[inputmode="decimal"]').setValue('50.01')
  expect(wrapper.text()).toContain('手续费 3.00 券，扣除手续费后 47.01 券')
  await wrapper.get('form.form-stack').trigger('submit');await flushPromises()
  expect(posts).toEqual([['/api/admin/users/42/withdrawals',{amountUnits:5001},expect.any(String)]])
  expect(wrapper.text()).toContain('提现已完成')
})

test('all nine admin menu buttons switch pages, including withdrawals at the start of row two',async()=>{
  const titles=['运营概览','商品管理','订单管理','用户管理','产品券发放','提现管理','团队与收益','公司介绍','结算与对账']
  vi.stubGlobal('fetch',async url=>{
    const data=url==='/api/admin/me'?{username:'admin'}:
      url==='/api/admin/overview'?{users:0,orders:0,spentUnits:0,rebateUnits:0}:
      {items:[],page:1,total:0}
    return new Response(JSON.stringify({data}))
  })
  wrapper=mount(Console,{attachTo:document.body})
  await flushPromises()
  const nav=wrapper.get('nav[aria-label="后台菜单"]')
  const buttons=nav.findAll('button')
  expect(buttons.map(button=>button.text())).toEqual(titles)
  for(const [i,button] of buttons.entries()){
    expect(button.isVisible()).toBe(true)
    await button.trigger('click')
    await flushPromises()
    expect(wrapper.get('main h1').text()).toBe(titles[i])
    expect(nav.get('[aria-current="page"]').text()).toBe(titles[i])
    if(titles[i]==='提现管理')expect(wrapper.get('main h2').text()).toBe('为用户提现')
  }
})

test('mobile navigation keeps five columns in normal flow with local horizontal scrolling',()=>{
  const mobile=readFileSync('packages/admin/src/style.css','utf8').split('@media(max-width:760px)')[1]
  expect(mobile).toContain('.sidebar{position:static')
  expect(mobile).toMatch(/\.sidebar nav\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*repeat\(5,[^}]*overflow-x:\s*auto/s)
  expect(mobile).toMatch(/\.sidebar nav button\s*\{[^}]*min-height:\s*48px/s)
})
