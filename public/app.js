import photos from './guest-photos.js'
import { initTableScanner } from './table-scanner.js'

const get = id => document.getElementById(id)
const el = (tag, value) => Object.assign(document.createElement(tag), { textContent:value })
const currency = amount => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(amount / 100)
const query = new URLSearchParams(location.search)
const view = location.pathname.startsWith('/order/') ? 'track' : ({'/':'home','/menu':'menu','/cart':'cart','/games':'games'})[location.pathname]
if (query.has('table')) {
  sessionStorage.setItem('dining',JSON.stringify({table:query.get('table'),token:query.get('token') ?? ''}))
  history.replaceState(null,'','/menu')
}
let dining = JSON.parse(sessionStorage.getItem('dining') ?? '{}')
let table = dining.table ?? ''
let diningSession
let cartKey = 'cart:' + table
const cart = new Map(JSON.parse(sessionStorage.getItem(cartKey) ?? '[]'))
let choicesKey = 'choices:' + table
const choices = new Map(JSON.parse(sessionStorage.getItem(choicesKey) ?? '[]'))
let checkoutOpen = false
let selectedDish
let restaurant = { name:'The Tasty Terrace', confirmationMinutes:5 }
api('restaurant').then(settings => {
  restaurant = settings
  document.querySelector('header .brand').textContent = settings.name
  document.querySelector('.home-footer strong').textContent = settings.name
  get('restaurantContact').textContent = [settings.address,settings.phone].filter(Boolean).join(' · ')
}).catch(() => {})

let menu = [], pending = false
let menuCategories = []
let offer = JSON.parse(sessionStorage.getItem('terraceCoupon') ?? 'null')
let request = JSON.parse(sessionStorage.getItem('checkout:' + table) ?? 'null')
const tracked = JSON.parse(sessionStorage.getItem('orderAccess') ?? '{}')
const statuses = { placed:'Placed', accepted:'Accepted', preparing:'Preparing', ready:'Ready', served:'Served', paid:'Paid', cancelled:'Cancelled' }
async function api(action, body, extra = '', access) {
  const res = await fetch('/api?action=' + action + extra, {
    method:body ? 'POST' : 'GET',
    headers:{ 'Content-Type':'application/json', ...(access ? { Authorization:'Bearer ' + access } : {}) },
    body:body ? JSON.stringify(body) : undefined,
    ...(action === 'track' ? {signal:AbortSignal.timeout(12000)} : {})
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
const tableReady = () => !!table && diningSession !== undefined
get('tableGate').textContent = table ? 'Checking your table…' : 'Scan the QR code on your table to order.'
initTableScanner(api, state => {
  const browsingCart = !table
  const changingSession = state.table !== table || state.session !== diningSession
  dining = {table:state.table,token:state.token}
  table = state.table
  diningSession = state.session
  cartKey = 'cart:' + table
  choicesKey = 'choices:' + table
  request = changingSession ? null : request
  if (changingSession) sessionStorage.removeItem('checkout:' + table)
  sessionStorage.setItem('dining',JSON.stringify(dining))
  sessionStorage.setItem('session:' + table,state.session ?? 'legacy')
  showTable(state)
  renderCart()
  if (browsingCart) {
    sessionStorage.removeItem('cart:')
    sessionStorage.removeItem('choices:')
  }
  get('continueCheckout').focus()
})
const photoFor = dish => dish.image || (photos[dish.id] ? '/terrace-food-hero.png' : '')
function applyPhoto(image,dish) {
  image.alt = dish.name
  image.style.setProperty('--photo-crop', photoFor(dish) === '/terrace-food-hero.png' ? photos[dish.id] ?? 'none' : 'none')
  image.onerror = () => {
    image.onerror = null
    if (dish.image && image.getAttribute('src') !== dish.image) image.src = dish.image
    else image.hidden = true
  }
  image.onload = () => { image.hidden = false }
  const source = photoFor(dish)
  image.hidden = !source
  if (source) image.src = source
  else image.removeAttribute('src')
}
function renderHome() {
  const featured = ['paneer-tikka','dal-makhani','garlic-naan'].map(id => menu.find(item => item.id === id)).filter(Boolean)
  get('signatures').hidden = !featured.length
  get('featuredDishes').replaceChildren(...featured.map(dish => {
    const link = el('a','')
    link.href = '/menu?dish=' + encodeURIComponent(dish.name)
    const image = document.createElement('img')
    image.loading = 'lazy'
    applyPhoto(image,dish)
    link.append(image,el('h3',dish.name),el('p',dish.description),el('strong',currency(dish.price)))
    return link
  }))
  get('homeCategories').hidden = !menuCategories.length
  get('homeCategoryList').replaceChildren(...menuCategories.map(category => {
    const link = el('a',category)
    link.href = '/menu?category=' + encodeURIComponent(category)
    return link
  }))
}
get('search').value = query.get('dish') ?? ''
get(query.has('table') ? 'menu' : view ?? 'home').hidden = false
function renderMenu() {
  const category = get('category').value
  const matches = menu.filter(d => (!category || category === d.category) && (d.name + ' ' + d.description).toLowerCase().includes(get('search').value.toLowerCase().trim()))
  get('menuCount').textContent = matches.length === 0 && menu.length ? 'No dishes match your search.' : matches.length ? matches.length + ' dishes' : ''
  for (const control of get('categoryNav').children) control.setAttribute('aria-pressed',String(control.dataset.category === category))
  const cards = matches.map(dish => {
    const card = el('article','')
    card.className = 'card'
    card.dataset.category = dish.category
    if (photoFor(dish)) {
      const img = document.createElement('img')
      applyPhoto(img,dish)
      img.loading = 'lazy'
      card.append(img)
    }
    const add = button(dish.available ? (cart.has(dish.id) ? 'Edit' : 'Add') : 'Sold out', () => openDish(dish))
    add.disabled = !dish.available
    const row = el('div','')
    row.className = 'row'
    row.append(el('strong',currency(dish.price)), add)
    const copy = el('div','')
    copy.className = 'dish-copy'
    const heading = el('h2','')
    const detailsControl = button(dish.name,() => openDish(dish))
    detailsControl.className = 'dish-name'
    heading.append(detailsControl)
    copy.append(heading,el('p',dish.description))
    const details = [dish.popular ? 'Popular' : '',dish.dietary, dish.prepMinutes ? dish.prepMinutes + ' min' : ''].filter(Boolean)
    if (details.length) copy.append(el('p',details.join(' · ')))
    card.append(copy,row)
    return card
  })
  const list = get('cards')
  if (category || get('search').value.trim()) {
    list.replaceChildren(...cards)
  } else {
    list.replaceChildren(...menuCategories.flatMap(group => {
      const dishes = cards.filter(card => card.dataset.category === group)
      if (!dishes.length) return []
      const title = el('h2',group)
      title.className = 'menu-section-title'
      return [title,...dishes]
    }))
  }
}
function linePrice(dish,selection = choices.get(dish.id)) {
  const portion = dish.variants?.find(option => option.id === selection?.variant)
  const addons = (dish.addons ?? []).filter(option => selection?.addons?.includes(option.id))
  return dish.price + (portion?.priceDelta ?? 0) + addons.reduce((sum,option) => sum + option.priceDelta,0)
}
function openDish(dish) {
  selectedDish = dish
  const form = get('dishForm')
  const selection = choices.get(dish.id)
  get('dishTitle').textContent = dish.name
  get('dishDescription').textContent = dish.description
  const image = get('dishImage')
  applyPhoto(image,dish)
  get('portionLabel').hidden = !dish.variants?.length
  get('dishVariant').replaceChildren(new Option('Regular',''),...(dish.variants ?? []).map(option => new Option(option.name + ' · +' + currency(option.priceDelta),option.id)))
  get('dishVariant').value = selection?.variant ?? ''
  get('addonField').hidden = !dish.addons?.length
  get('dishAddons').replaceChildren(...(dish.addons ?? []).map(option => {
    const label = el('label',option.name + ' · +' + currency(option.priceDelta))
    const control = Object.assign(document.createElement('input'),{ type:'checkbox',name:'addon',value:option.id,checked:selection?.addons?.includes(option.id) ?? false })
    label.prepend(control)
    return label
  }))
  form.elements.note.value = selection?.note ?? ''
  form.elements.quantity.value = cart.get(dish.id) ?? 1
  updateDishTotal()
  get('dishDialog').showModal()
}
function dishSelection() {
  const data = new FormData(get('dishForm'))
  return { variant:data.get('variant'), addons:data.getAll('addon'), note:data.get('note').trim() }
}
function updateDishTotal() {
  const quantity = Number(get('dishForm').elements.quantity.value)
  const label = cart.has(selectedDish.id) ? 'Update item' : 'Add to order'
  get('confirmDish').textContent = selectedDish.available ? label + ' · ' + currency(linePrice(selectedDish,dishSelection()) * quantity) : 'Sold out'
  get('confirmDish').disabled = !selectedDish.available
}
get('closeDish').onclick = () => get('dishDialog').close()
get('dishForm').oninput = updateDishTotal
for (const [id,delta] of [['dishMinus',-1],['dishPlus',1]]) {
  get(id).onclick = () => {
    const quantity = get('dishQuantity')
    quantity.value = Math.max(1,Math.min(20,(Number(quantity.value) || 1) + delta))
    updateDishTotal()
  }
}
get('dishForm').onsubmit = event => {
  event.preventDefault()
  if (!selectedDish.available) return
  cart.set(selectedDish.id,Number(get('dishForm').elements.quantity.value))
  choices.set(selectedDish.id,dishSelection())
  renderCart()
  renderMenu()
  get('dishDialog').close()
}
get('continueCheckout').onclick = () => {
  if (!tableReady()) return
  checkoutOpen = true
  renderCart()
  get('phone').focus()
}
get('backToCart').onclick = () => { checkoutOpen = false; renderCart() }
function renderCart() {
  sessionStorage.setItem(cartKey,JSON.stringify([...cart]))
  sessionStorage.setItem(choicesKey,JSON.stringify([...choices]))
  let total = 0, count = 0
  get('basket').replaceChildren(...Array.from(cart, ([id, qty]) => {
    const dish = menu.find(item => item.id === id)
    count += qty
    total += qty * linePrice(dish)
    const row = el('div','')
    row.className = 'row'
    const details = el('div','')
    const selection = choices.get(id)
    const options = [...(dish.variants ?? []),...(dish.addons ?? [])].filter(option => option.id === selection?.variant || selection?.addons?.includes(option.id))
    details.append(el('strong',dish.name),el('p',currency(qty * linePrice(dish))))
    if (options.length || selection?.note) details.append(el('p',[...options.map(option => option.name),selection?.note].filter(Boolean).join(' · ')))
    const actions = el('div','')
    actions.className = 'basket-actions'
    const step = el('div','')
    step.className = 'stepper'
    const minus = button('−',() => {
      if (qty === 1) { cart.delete(id); choices.delete(id) }
      else cart.set(id,qty - 1)
      renderCart()
    })
    minus.setAttribute('aria-label','Remove one ' + dish.name)
    const plus = button('+',() => { cart.set(id,qty + 1); renderCart() })
    plus.setAttribute('aria-label','Add one ' + dish.name)
    plus.disabled = qty >= 20
    step.append(minus,el('span',qty),plus)
    actions.append(step,button('Edit',() => openDish(dish)))
    if (photoFor(dish)) {
      const image = document.createElement('img')
      applyPhoto(image,dish)
      row.append(image)
    }
    row.append(details,actions)
    return row
  }))
  get('count').textContent = count || ''
  get('basketCount').textContent = count ? count + (count === 1 ? ' item in cart' : ' items in cart') : ''
  const eligible = count && diningSession && offer && offer.expiresAt > Date.now() && offer.session !== diningSession && total >= offer.minimum
  get('offerLabel').hidden = !eligible
  if (!eligible) get('useOffer').checked = false
  else get('offerCopy').textContent = 'Apply your ' + currency(offer.amount) + ' next-visit offer'
  get('total').textContent = count ? currency(eligible && get('useOffer').checked ? Math.max(0,total - offer.amount) : total) : 'Your cart is empty.'
  get('checkoutTotal').textContent = count ? get('total').textContent : ''
  get('continueCheckout').hidden = !count || checkoutOpen
  get('continueCheckout').disabled = !tableReady()
  get('tableGate').hidden = tableReady() || !count
  get('chooseTable').hidden = tableReady() || !count
  get('cartSummary').hidden = checkoutOpen && count > 0
  get('checkoutPanel').hidden = !count || !checkoutOpen
  get('checkout').hidden = !count || !checkoutOpen
  get('cartDock').hidden = !count || !(view === 'menu' || query.has('table'))
  get('cartDock').textContent = count + (count === 1 ? ' item · ' : ' items · ') + currency(total) + ' · View order'
}
get('useOffer').onchange = renderCart
get('category').onchange = renderMenu
get('search').oninput = renderMenu
async function loadMenu() {
  try {
    const data = await api('menu')
    menu = data.menu
    menuCategories = [...new Set([...(data.categories ?? []),...menu.map(dish => dish.category)])]
    menu.sort((a,b) => menuCategories.indexOf(a.category) - menuCategories.indexOf(b.category) ||
      Number(Boolean(b.popular)) - Number(Boolean(a.popular)) || a.name.localeCompare(b.name))
    const category = get('category').options.length ? get('category').value : query.get('category')
    get('category').replaceChildren(...['All dishes',...menuCategories].map((label,index) => new Option(label,index ? label : '')))
    get('categoryNav').replaceChildren(...[...get('category').options].map(option => {
      const control = button(option.text,() => { get('category').value = option.value; renderMenu() })
      control.dataset.category = option.value
      return control
    }))
    if ([...get('category').options].some(option => option.value === category)) get('category').value = category
    for (const id of cart.keys()) if (!menu.some(dish => dish.id === id)) cart.delete(id)
    renderMenu()
    renderCart()
    if (view === 'home') renderHome()
    get('social').replaceChildren()
    get('homeSocial').replaceChildren()
    for (const [id,label] of Object.entries({INSTAGRAM:'Instagram', FACEBOOK:'Facebook', YOUTUBE:'YouTube', GOOGLE_REVIEW:'Review us on Google'})) {
      if (!data.links[id]?.startsWith('https://')) continue
      const link = Object.assign(el('a',label),{href:data.links[id],target:'_blank',rel:'noopener noreferrer'})
      get('social').append(link)
      get('homeSocial').append(link.cloneNode(true))
    }
    get('menuMessage').textContent = menu.length ? '' : 'The menu is being prepared.'
  } catch (error) { get('menuMessage').textContent = error.message }
}
function showTable(state) {
  get('tableWelcome').textContent = 'Dine in · ' + state.name
  get('cartTable').textContent = state.name
  get('cartTable').hidden = false
  get('checkoutTable').textContent = 'Ordering for ' + state.name
  get('checkoutMessage').textContent = ''
}
async function validateTable() {
  if (!table) return
  try {
    const state = await api('table',null,'&' + new URLSearchParams(dining))
    const sessionKey = 'session:' + table
    const previous = sessionStorage.getItem(sessionKey)
    if (previous && previous !== (state.session ?? 'legacy')) {
      cart.clear()
      choices.clear()
      request = null
      sessionStorage.removeItem('checkout:' + table)
      sessionStorage.removeItem('guest:' + previous)
      if (menu.length) renderCart()
    }
    sessionStorage.setItem(sessionKey,state.session ?? 'legacy')
    diningSession = state.session
    showTable(state)
    if (menu.length) renderCart()
    if (state.session) {
      const guest = JSON.parse(sessionStorage.getItem('guest:' + state.session) ?? 'null')
      if (guest && !get('phone').value) {
        get('phone').value = guest.phone
        get('customer').value = guest.name
        get('details').hidden = false
      }
    }
  } catch (error) {
    get('tableWelcome').textContent = error.message
    get('checkoutMessage').textContent = error.message
    get('tableGate').textContent = error.message
  }
}
get('phone').oninput = () => {
  get('details').hidden = !/^[6-9][0-9]{9}$/.test(get('phone').value)
}
get('checkout').onsubmit = async event => {
  event.preventDefault()
  if (pending || get('details').hidden || !cart.size) return
  if (!table || diningSession === undefined) { get('checkoutMessage').textContent = 'Scan an open table QR to order.'; return }
  const payload = { table, token:dining.token ?? '', session:diningSession, phone:get('phone').value, name:get('customer').value.trim(), note:get('note').value.trim(), lines:Object.fromEntries([...cart].sort()) }
  payload.total = [...cart].reduce((sum,[id,qty]) => sum + linePrice(menu.find(dish => dish.id === id)) * qty,0)
  payload.selections = Object.fromEntries([...choices].filter(([id]) => cart.has(id)))
  if (get('useOffer').checked && offer && !get('offerLabel').hidden) {
    payload.coupon = { id:offer.id, access:offer.access }
    payload.payable = Math.max(0,payload.total - offer.amount)
  }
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
    const { id, access } = await api('place',{...payload, request:request.id})
    if (diningSession) sessionStorage.setItem('guest:' + diningSession,JSON.stringify({ phone:payload.phone, name:payload.name }))
    if (payload.coupon) {
      offer = null
      sessionStorage.removeItem('terraceCoupon')
    }
    if (diningSession) sessionStorage.setItem('orderSession:' + id,diningSession)
    tracked[id] = access
    sessionStorage.setItem('orderAccess',JSON.stringify(tracked))
    sessionStorage.setItem('lastOrder',id)
    sessionStorage.removeItem('checkout:' + table)
    request = null
    for (const [dish, qty] of Object.entries(payload.lines)) {
      const remaining = (cart.get(dish) ?? 0) - qty
      if (remaining > 0) cart.set(dish, remaining)
      else { cart.delete(dish); choices.delete(dish) }
    }
    get('checkoutMessage').textContent = 'Order sent to the kitchen.'
    renderCart()
    location.assign('/order/' + encodeURIComponent(id))
  } catch (error) { get('checkoutMessage').textContent = error.message }
  finally { pending = false; submit.disabled = false }
}
function orderCard(order) {
  const card = el('article','')
  card.className = 'guest-ticket'
  const header = el('header','')
  header.append(el('h2',order.table),el('strong',statuses[order.status]))
  const items = el('ul','')
  items.className = 'guest-ticket-items'
  for (const item of order.items) {
    const line = el('li',item.quantity + ' × ' + item.name)
    if (item.options?.length) line.append(el('small',item.options.join(' · ')))
    items.append(line)
  }
  const total = el('div','')
  total.className = 'guest-ticket-total'
  total.append(el('span','Order total'),el('strong',currency(order.total)))
  card.append(header,items,total)
  if (order.readyEstimate && ['placed','accepted','preparing'].includes(order.status)) {
    const remaining = Math.ceil((order.readyEstimate - Date.now()) / 60000)
    card.append(el('p',remaining > 0 ? 'Kitchen estimate · ' + remaining + ' min' : 'The kitchen is taking a little longer.'))
  }
  if (order.discount) card.append(el('p','Offer applied · ' + currency(order.discount)))
  if (order.reward) card.append(el('p',order.reward.points + ' loyalty points earned'))
  if (order.note) card.append(el('p',order.note))
  return card
}
let tracking = false
let trackingAgain = false
let terminalOrder = false
async function refreshTracking(afterAction = false) {
  const id = view === 'track' ? location.pathname.split('/').pop() : sessionStorage.getItem('lastOrder')
  if (!id || !['track','games'].includes(view)) return
  if (tracking) {
    trackingAgain ||= afterAction
    return
  }
  tracking = true
  try {
    const order = await api('track',null,'&id=' + encodeURIComponent(id),tracked[id])
    terminalOrder = ['paid','cancelled'].includes(order.status)
    const ticket = orderCard(order)
    const heading = get('track').querySelector('h1')
    heading.textContent = order.status === 'placed' ? 'Order received' : order.status === 'paid' ? 'Thank you for dining with us' : 'Track your order'
    ticket.append(el('p','Order ' + order.id.slice(0,8).toUpperCase()))
    if (order.status === 'placed') ticket.append(el('p','Kitchen confirmation usually takes about ' + restaurant.confirmationMinutes + ' min.'))
    const stages = ['placed','accepted','preparing','ready','served']
    const current = stages.indexOf(order.status)
    const flow = el('ol','')
    flow.className = 'order-steps'
    stages.forEach((status,index) => {
      const step = el('li',statuses[status])
      if (index <= current || order.status === 'paid') step.dataset.reached = 'true'
      if (index === current) step.setAttribute('aria-current','step')
      flow.append(step)
    })
    ticket.querySelector('header').after(flow)
    const timeline = el('ol','')
    timeline.className = 'timeline'
    for (const event of order.events) timeline.append(el('li',statuses[event.status] + ' · ' + new Date(event.at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})))
    const activity = el('details','')
    activity.open = !!get('tracking').querySelector('details[open]')
    activity.append(el('summary','Order activity'),timeline)
    ticket.append(activity)
    if (tracked[id] && !['paid','cancelled'].includes(order.status)) {
      const services = el('div','')
      services.className = 'guest-ticket-services'
      services.append(el('h3','Need something?'))
      for (const [kind,label] of Object.entries({waiter:'Call waiter',water:'Request water',cutlery:'Request cutlery',bill:'Request bill'})) {
        if (kind === 'bill' && order.status !== 'served') continue
        const control = button(order.requests?.[kind]?.open ? label + ' · Sent' : label,async () => {
          control.disabled = true
          try { await api('requestService',{ id,kind },'',tracked[id]); await refreshTracking(true) }
          catch (error) { get('serviceMessage').textContent = error.message; control.disabled = false }
        })
        control.disabled = !!order.requests?.[kind]?.open
        services.append(control)
      }
      ticket.append(services)
    }
    if (order.reward?.coupon && tracked[id]) {
      const claim = button(offer?.id === id ? 'Offer saved for a future visit' : 'Save next-visit offer',async () => {
        claim.disabled = true
        try {
          const result = await api('claimCoupon',{ id },'',tracked[id])
          offer = { ...result, session:sessionStorage.getItem('orderSession:' + id) }
          sessionStorage.setItem('terraceCoupon',JSON.stringify(offer))
          get('serviceMessage').textContent = currency(offer.amount) + ' saved for a future visit. Minimum order ' + currency(offer.minimum) + '.'
          await refreshTracking(true)
        } catch (error) { get('serviceMessage').textContent = error.message; claim.disabled = false }
      })
      claim.disabled = offer?.id === id
      ticket.append(claim)
    }
    get('tracking').replaceChildren(ticket)
    if (get('trackingStatus')) get('trackingStatus').textContent = ''
    get('feedback').hidden = !(tracked[id] && ['served','paid'].includes(order.status) && !order.feedbackReceived)
    if (order.feedbackReceived && view === 'track') get('feedbackMessage').textContent = 'Thank you for your feedback.'
    const link = el('a', order.table + ' · ' + statuses[order.status])
    link.href = '/order/' + encodeURIComponent(id)
    get('gameStatus').replaceChildren(link)
  } catch (error) {
    if (get('tracking').children.length) get('trackingStatus').textContent = 'Order updates are temporarily unavailable. Retrying…'
    else get('tracking').textContent = error.message
  } finally {
    tracking = false
    if (trackingAgain) {
      trackingAgain = false
      refreshTracking()
    }
  }
}
function pollTracking() {
  if (!document.hidden && !terminalOrder) refreshTracking()
}
setInterval(pollTracking,5000)
document.addEventListener('visibilitychange',pollTracking)
window.addEventListener('online',pollTracking)
refreshTracking()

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
validateTable()
if (['home','menu','cart'].includes(view) || query.has('table')) loadMenu()
if (view === 'menu') setInterval(() => { if (!document.hidden) loadMenu() },300000)

const moves = ['Rock','Paper','Scissors']
let wins = 0
let losses = 0
get('rps').replaceChildren(...moves.map((move,index) => button(move,() => {
  const other = Math.floor(Math.random() * moves.length)
  const outcome = (index - other + moves.length) % moves.length
  if (outcome === 1) wins++
  if (outcome === 2) losses++
  get('round').textContent = 'Table played ' + moves[other] + '. ' + ['Draw.','You win.','Table wins.'][outcome] + ' Score ' + wins + '–' + losses
})))
const quiz = [
  ['Which cheese is traditionally made by curdling milk with lemon juice in Indian kitchens?','Paneer','Cheddar','Brie'],
  ['Which spice gives many dals their golden colour?','Turmeric','Clove','Cumin'],
  ['Which grain is used to make a risotto?','Rice','Wheat','Rye'],
  ['What is the main fruit in an aam panna?','Raw mango','Orange','Pineapple']
]
let question = 0
function showQuestion() {
  const [prompt,correct,...choices] = quiz[question]
  const options = [...choices]
  options.splice(question % 3,0,correct)
  get('question').textContent = prompt
  get('quizResult').textContent = ''
  get('answers').replaceChildren(...options.map(option => button(option,() => {
    get('quizResult').textContent = option === correct ? 'Correct!' : 'Answer: ' + correct
    for (const control of get('answers').children) control.disabled = true
  })))
}
get('nextQuestion').onclick = () => { question = (question + 1) % quiz.length; showQuestion() }
showQuestion()
const words = [['PENEAR','paneer'],['MOSASA','samosa'],['RAYBINI','biryani'],['MNUCI','cumin']]
let word = 0
function showWord() {
  get('scramble').textContent = words[word][0]
  get('guess').value = ''
  get('wordResult').textContent = ''
}
get('nextWord').onclick = () => { word = (word + 1) % words.length; showWord() }
get('wordForm').onsubmit = event => {
  event.preventDefault()
  get('wordResult').textContent = get('guess').value.trim().toLowerCase() === words[word][1] ? 'Correct!' : 'Try again.'
}
showWord()

get('feedback').onsubmit = async event => {
  event.preventDefault()
  const form = event.currentTarget
  const id = location.pathname.split('/').pop()
  const fields = Object.fromEntries(new FormData(form))
  const submit = form.querySelector('button')
  submit.disabled = true
  try {
    await api('feedback',{ ...fields,id,food:Number(fields.food),service:Number(fields.service),overall:Number(fields.overall) },'',tracked[id])
    form.hidden = true
    get('feedbackMessage').textContent = 'Thank you for your feedback.'
  } catch (error) { get('feedbackMessage').textContent = error.message }
  finally { submit.disabled = false }
}
