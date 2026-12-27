export const maxPriceUnits = 1_000_000_000_000

export function parseProductPrice(value) {
  return parseUnits(value, false)
}

export function parseCommission(value) {
  return parseUnits(value, true)
}

function parseUnits(value, commission) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim())
  if (!match) throw new Error(commission ? '请输入非负佣金，最多保留两位小数' : '请输入正数价格，最多保留两位小数')
  const units = Number(match[1] + (match[2] || '').padEnd(2, '0'))
  if (units > maxPriceUnits) throw new Error('单价和佣金均不能超过 100 亿券')
  if (!commission && units < 1) throw new Error('商品价格须大于 0')
  return units
}
