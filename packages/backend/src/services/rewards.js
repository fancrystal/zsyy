import { one, rows } from '../db/database.js'
import { safeNumber } from '../errors.js'

export const ITEM_REWARD = 20000
export const ROUND_LIMIT = 300000

export const directBuyerCountSql = parent => `(SELECT COUNT(*) FROM users child WHERE child.parent_id=${parent}
  AND EXISTS (SELECT 1 FROM orders o WHERE o.user_id=child.id))`

export function partnerStatus(count,override=null) {
  const directBuyers = safeNumber(count)
  const partnerOverride = override == null ? null : Number(override) === 1
  return {directBuyers, partnerOverride, qualified:partnerOverride ?? (directBuyers >= 10)}
}

// The latest successful purchase is the round boundary. Zero is the initial
// round. Legacy orders establish qualification but never open or earn a round.
export async function rewardStatus(conn, userId) {
  const row = await one(conn, `
    SELECT boundary.round_id,
      (SELECT partner_override FROM users WHERE id=?) AS partner_override,
      ${directBuyerCountSql("?")} AS buyers,
      (SELECT COALESCE(SUM(amount_units),0) FROM item_rewards
        WHERE user_id=? AND round_order_id=boundary.round_id) AS earned
    FROM (SELECT COALESCE(MAX(id),0) AS round_id FROM orders
          WHERE user_id=? AND reward_version IN (1,2)) boundary`, [userId,userId,userId,userId])
  const roundUnits = safeNumber(row.earned)
  return { roundOrderId:String(row.round_id), ...partnerStatus(row.buyers,row.partner_override),
    roundUnits, paused:roundUnits>=ROUND_LIMIT }
}

// Each upstream recipient can earn only on the prefix of items that passed
// every lower recipient. The item reaching the limit still travels upwards.
export async function distribute(conn, orderId, quantity, commission, chain, integrity, credit) {
  if (commission === 0) return
  let remaining = quantity, partners = 0
  for (const [index, {owner}] of chain.entries()) {
    const status = await rewardStatus(conn,owner)
    if (index && !status.qualified) continue
    if (status.paused || !await integrity(conn,owner)) break
    remaining = Math.min(remaining, Math.ceil((ROUND_LIMIT-status.roundUnits)/commission))
    const amount = remaining*commission
    const kind = index ? 'partner' : 'direct'
    const result = await rows(conn,`INSERT INTO item_rewards
      (order_id,user_id,round_order_id,kind,items,commission_units,amount_units) VALUES(?,?,?,?,?,?,?)`,
      [orderId,owner,status.roundOrderId,kind,remaining,commission,amount])
    await credit(conn,owner,amount,{
      type:index?'partner_reward':'direct_referral_reward',
      title:index?'联创奖励':'推荐收益', note:`订单 ${orderId} · ${remaining} 件 × ${(commission/100).toFixed(2)} 券`,
      sourceKey:`item-reward:${result.insertId}`
    })
    if (index && ++partners===2) break
  }
}
