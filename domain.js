export const validPhone = value => typeof value === 'string' && /^[6-9][0-9]{9}$/.test(value)
export const validKey = value => typeof value === 'string' && /^[\w-]{1,90}$/.test(value)
export const nextStatus = { placed:'accepted', accepted:'preparing', preparing:'ready', ready:'served', served:'paid' }
export function fail(message, status = 400) { throw Object.assign(new Error(message), { status }) }
export function makeOrder(lines, dishes, selections = {}) {
  const items = []
  const ingredients = Object.create(null)
  let total = 0
  for (const [id, quantity] of Object.entries(lines)) {
    const dish = dishes[id]
    if (!dish?.available) fail('A dish is no longer available. Refresh the menu.', 409)
    const selection = Object.hasOwn(selections,id) ? selections[id] : {}
    const variant = selection.variant ? dish.variants?.find(option => option.id === selection.variant) : null
    const addons = (selection.addons ?? []).map(id => dish.addons?.find(option => option.id === id))
    if (selection.variant && !variant || addons.some(option => !option)) fail('A selected option is unavailable. Review the dish.',409)
    const options = [...(variant ? [variant] : []),...addons]
    const price = dish.price + options.reduce((sum,option) => sum + option.priceDelta,0)
    items.push({ id, quantity, name:dish.name, price, ...(options.length ? { options:options.map(option => option.name) } : {}),
      ...(selection.note ? { note:selection.note } : {}) })
    total += price * quantity
    for (const [sku, amount] of [dish.recipe,...options.map(option => option.recipe)].flatMap(Object.entries)) {
      ingredients[sku] = (ingredients[sku] ?? 0) + quantity * amount
    }
  }
  return { items, ingredients, total }
}
