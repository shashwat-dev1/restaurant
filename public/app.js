const get = id => document.getElementById(id)
const el = (tag, value) => Object.assign(document.createElement(tag), { textContent:value })
const currency = amount => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(amount / 100)
const table = new URLSearchParams(location.search).get('table') ?? ''
const cart = new Map()
let menu = [], staffKey = '', lookupGeneration = 0, pending = false
let request = JSON.parse(sessionStorage.getItem('checkout:' + table) ?? 'null')
const tracked = new Set(JSON.parse(localStorage.getItem('orders:' + table) ?? '[]'))
const statuses = { placed:'Placed', accepted:'Accepted', preparing:'Preparing', ready:'Ready', served:'Served', paid:'Paid', cancelled:'Cancelled' }
const next = { placed:'accepted', accepted:'preparing', preparing:'ready', ready:'served', served:'paid' }
async function api(action, body, extra = '') {
  const res = await fetch('/api?action=' + action + extra, {
    method:body ? 'POST' : 'GET',
    headers:{ 'Content-Type':'application/json', ...(staffKey && ['staff','advance','adjust'].includes(action) ? { Authorization:'Bearer ' + staffKey } : {}) },
    body:body ? JSON.stringify(body) : undefined
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error)
  return data
}
function button(label, handler) {
  const b = el('button',label)
  b.type = 'button'
  b.onclick = handler
  return b
}
function show(view) {
  for (const name of ['menu','cart','games','staff']) get(name).hidden = view !== name
  if (view === 'cart') refreshTracking()
  scrollTo(0,0)
}
document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => show(b.dataset.view))
function renderMenu() {
  const category = get('category').value
  get('cards').replaceChildren(...menu.filter(d => !category || category === d.category).map(dish => {
    const card = el('article','')
    card.className = 'card'
    if (dish.image) {
      const img = document.createElement('img')
      img.src = dish.image
      img.alt = dish.name
      img.loading = 'lazy'
      card.append(img)
    }
    const add = button(dish.available ? 'Add' : 'Sold out', () => {
      cart.set(dish.id,Math.min(20,(cart.get(dish.id) ?? 0) + 1))
      renderCart()
    })
    add.disabled = !dish.available
    const row = el('div','')
    row.className = 'row'
    row.append(el('strong',currency(dish.price)), add)
    card.append(el('h2',dish.name),el('p',dish.description),row)
    return card
  }))
}
function renderCart() {
  let total = 0, count = 0
  get('basket').replaceChildren(...Array.from(cart, ([id, qty]) => {
    const dish = menu.find(item => item.id === id)
    count += qty
    total += qty * dish.price
    const row = el('div','')
    row.className = 'row'
    row.append(el('span', qty + ' × ' + dish.name), button('Remove one', () => {
      if (qty === 1) cart.delete(id)
      else cart.set(id,qty - 1)
      renderCart()
    }))
    return row
  }))
  get('count').textContent = count || ''
  get('total').textContent = count ? currency(total) : 'Your cart is empty.'
  get('checkout').hidden = !count
}
get('category').onchange = renderMenu
async function loadMenu() {
  try {
    const data = await api('menu')
    menu = data.menu
    get('category').replaceChildren(...['All dishes',...new Set(menu.map(d => d.category))].map((label,index) => new Option(label,index ? label : '')))
    renderMenu()
    for (const [id,label] of Object.entries({INSTAGRAM:'Instagram', FACEBOOK:'Facebook', YOUTUBE:'YouTube', GOOGLE_REVIEW:'Review us on Google'})) {
      if (!data.links[id]?.startsWith('https://')) continue
      get('social').append(Object.assign(el('a',label),{href:data.links[id],target:'_blank',rel:'noopener noreferrer'}))
    }
    get('menuMessage').textContent = menu.length ? '' : 'The menu is being prepared.'
  } catch (error) { get('menuMessage').textContent = error.message }
}
get('phone').oninput = async () => {
  const generation = ++lookupGeneration
  get('details').hidden = true
  get('checkoutMessage').textContent = ''
  const phone = get('phone').value
  if (!/^[6-9][0-9]{9}$/.test(phone)) return
  get('checkoutMessage').textContent = 'Looking up your name…'
  try {
    const { name } = await api('lookup',{ phone, table })
    if (generation !== lookupGeneration) return
    get('customer').value = name ?? ''
    get('customer').readOnly = !!name
    get('details').hidden = false
    get('checkoutMessage').textContent = ''
    if (!name) get('customer').focus()
  } catch (error) {
    if (generation === lookupGeneration) get('checkoutMessage').textContent = error.message
  }
}
get('checkout').onsubmit = async event => {
  event.preventDefault()
  if (pending || get('details').hidden || !cart.size) return
  const payload = { table, phone:get('phone').value, name:get('customer').value.trim(), note:get('note').value.trim(), lines:Object.fromEntries([...cart].sort()) }
  payload.total = [...cart].reduce((sum, [id, qty]) => sum + menu.find(dish => dish.id === id).price * qty, 0)
  const signature = JSON.stringify(payload)
  if (request?.signature !== signature) {
    request = { signature, id:crypto.randomUUID() }
    sessionStorage.setItem('checkout:' + table, JSON.stringify(request))
  }
  pending = true
  const submit = get('checkout').querySelector('button')
  submit.disabled = true
  get('checkoutMessage').textContent = 'Sending your order…'
  try {
    const { id } = await api('place',{...payload, request:request.id})
    tracked.add(id)
    localStorage.setItem('orders:' + table,JSON.stringify([...tracked]))
    sessionStorage.removeItem('checkout:' + table)
    request = null
    for (const [dish, qty] of Object.entries(payload.lines)) {
      const remaining = (cart.get(dish) ?? 0) - qty
      if (remaining > 0) cart.set(dish, remaining)
      else cart.delete(dish)
    }
    get('checkoutMessage').textContent = 'Order sent to the kitchen.'
    renderCart()
    await refreshTracking()
  } catch (error) { get('checkoutMessage').textContent = error.message }
  finally { pending = false; submit.disabled = false }
}
function orderCard(order) {
  const card = el('article','')
  card.append(el('h2',order.table),el('strong',statuses[order.status]),el('p',order.items.map(item => item.quantity + ' × ' + item.name).join(', ')),el('p',currency(order.total)))
  if (order.note) card.append(el('p',order.note))
  return card
}
let tracking = false
async function refreshTracking() {
  if (tracking || !tracked.size) return
  tracking = true
  try {
    const rows = await Promise.all([...tracked].reverse().map(id => api('track',null,'&id=' + encodeURIComponent(id))))
    get('tracking').replaceChildren(...rows.map(orderCard))
  } catch (error) { get('tracking').textContent = error.message }
  finally { tracking = false }
}
async function refreshStaff() {
  try {
    const db = await api('staff')
    get('staffMessage').textContent = ''
    get('desk').hidden = false
    get('orders').replaceChildren(...db.orders.map(order => {
      const card = orderCard(order)
      card.append(el('p',order.name))
      const change = target => button(target === 'paid' ? 'Record payment' : statuses[target], async () => {
        try { await api('advance',{ id:order.id, from:order.status, to:target }); await refreshStaff() }
        catch (error) { get('staffMessage').textContent = error.message }
      })
      if (next[order.status]) card.append(change(next[order.status]))
      if (['placed','accepted','preparing','ready'].includes(order.status)) card.append(change('cancelled'))
      return card
    }))
    get('stock').replaceChildren(...db.inventory.map(item => {
      const card = el('article','')
      const form = el('form','')
      const delta = Object.assign(el('input',''),{ type:'number',step:'1',required:true,placeholder:'Quantity change' })
      const reason = Object.assign(el('input',''),{ required:true,maxLength:100,placeholder:'Reason' })
      delta.setAttribute('aria-label','Quantity change')
      reason.setAttribute('aria-label','Reason')
      const submit = el('button','Adjust stock')
      let last
      form.append(delta,reason,submit)
      form.onsubmit = async event => {
        event.preventDefault()
        const data = { id:item.id,delta:Number(delta.value),reason:reason.value }
        const signature = JSON.stringify(data)
        if (last?.signature !== signature) last = { signature,id:crypto.randomUUID() }
        submit.disabled = true
        try { await api('adjust',{...data,request:last.id}); await refreshStaff() }
        catch (error) { get('staffMessage').textContent = error.message }
        finally { submit.disabled = false }
      }
      const level = el('strong',item.quantity + ' ' + item.unit + (item.quantity <= item.low ? ' · Low stock' : ''))
      if (item.quantity <= item.low) level.className = 'low'
      card.append(el('h2',item.name),level,form)
      return card
    }))
    get('movements').replaceChildren(...db.movements.map(move => el('li',new Date(move.at).toLocaleString() + ' · ' + move.sku + ' · ' + (move.delta > 0 ? '+' : '') + move.delta + ' · ' + move.reason)))
  } catch (error) {
    get('desk').hidden = true
    get('staffMessage').textContent = error.message
  }
}
get('staffForm').onsubmit = event => { event.preventDefault(); staffKey = get('key').value; get('key').value = ''; refreshStaff() }
get('refresh').onclick = refreshStaff
setInterval(() => { if (!get('cart').hidden) refreshTracking() },5000)

function tic() {
  const board = Array(9).fill('')
  let player = 'X', done = false
  const wins = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]]
  get('turn').textContent = 'X to play'
  const cells = board.map((_,i) => {
    const cell = button('·', () => {
      if (done || board[i]) return
      board[i] = player
      cell.textContent = player
      cell.setAttribute('aria-label','Square ' + (i + 1) + ': ' + player)
      const won = wins.some(line => line.every(index => board[index] === player))
      done = won || board.every(Boolean)
      if (done) cells.forEach(b => b.disabled = true)
      player = player === 'X' ? 'O' : 'X'
      get('turn').textContent = won ? board[i] + ' wins!' : done ? 'Draw!' : player + ' to play'
    })
    cell.setAttribute('aria-label','Square ' + (i + 1))
    return cell
  })
  get('tic').replaceChildren(...cells)
}
let memoryTimer
function memory() {
  clearTimeout(memoryTimer)
  const icons = ['🍉','🍓','🍋','🍒','🥝','🍇']
  const deck = [...icons,...icons]
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[deck[i],deck[j]] = [deck[j],deck[i]]
  }
  let first = null, locked = false, moves = 0, pairs = 0
  get('moves').textContent = '0 moves'
  get('memory').replaceChildren(...deck.map((icon,i) => {
    const card = button('?',() => {
      if (locked || card === first?.card) return
      card.textContent = icon
      card.setAttribute('aria-label',icon)
      if (!first) { first = { card, icon }; return }
      moves++
      if (first.icon === icon) {
        first.card.disabled = card.disabled = true
        pairs++
        first = null
      } else {
        locked = true
        memoryTimer = setTimeout(() => {
          for (const target of [first.card,card]) {
            target.textContent = '?'
            target.setAttribute('aria-label',target.dataset.label)
          }
          first = null
          locked = false
        },650)
      }
      get('moves').textContent = (pairs === icons.length ? 'All matched! ' : '') + moves + (moves === 1 ? ' move' : ' moves')
    })
    card.dataset.label = 'Card ' + (i + 1)
    card.setAttribute('aria-label',card.dataset.label)
    return card
  }))
}
get('newTic').onclick = tic
get('newMemory').onclick = memory
tic()
memory()
renderCart()
loadMenu()
