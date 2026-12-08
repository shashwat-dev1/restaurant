const get = id => document.getElementById(id)
export const el = (tag, value) => Object.assign(document.createElement(tag), { textContent:value })
export const currency = amount => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(amount / 100)
const statuses = { placed:'Placed', accepted:'Accepted', preparing:'Preparing', ready:'Ready', served:'Served', paid:'Paid', cancelled:'Cancelled' }
const next = { placed:'accepted', accepted:'preparing', preparing:'ready', ready:'served', served:'paid' }
export async function api(action, body, extra = '') {
  let res
  try {
    res = await fetch('/api?action=' + action + extra, {
      method:body ? 'POST' : 'GET',
      headers:{ 'Content-Type':'application/json' },
      body:body ? JSON.stringify(body) : undefined,
      ...(action === 'login' ? {signal:AbortSignal.timeout(12000)} :
        action === 'staff' ? {signal:AbortSignal.timeout(20000)} : {})
    })
  } catch (error) {
    if (action === 'login') throw new Error(error.name === 'TimeoutError'
      ? 'Sign-in took too long. Try again in a moment.'
      : 'Couldn’t reach the sign-in service. Check your connection and try again.')
    throw error
  }
  const data = await res.json().catch(() => ({error:'The service is temporarily unavailable. Try again in a moment.'}))
  if (!res.ok) throw Object.assign(new Error(data.error),{status:res.status})
  return data
}
export function button(label, handler) {
  const b = el('button',label)
  b.type = 'button'
  b.onclick = handler
  return b
}
function orderCard(order) {
  const card = el('article','')
  card.className = 'order-ticket'
  card.append(el('h2',order.table),el('strong',statuses[order.status]))
  if (portal === 'kitchen') {
    const list = el('ul','')
    for (const item of order.items) {
      const line = el('li',item.quantity + ' × ' + item.name)
      if (item.options?.length || item.note) line.append(el('p',[...(item.options ?? []),item.note].filter(Boolean).join(' · ')))
      const ready = order.itemProgress?.[item.id]
      if (order.status === 'preparing' && !ready) line.append(button('Mark ' + item.name + ' ready', async () => {
        try { await api('markItemReady',{ id:order.id,item:item.id }); await refreshStaff() }
        catch (error) { get('staffMessage').textContent = error.message }
      }))
      else if (ready || order.status === 'ready') line.append(el('span',' · Ready'))
      list.append(line)
    }
    card.append(list)
  } else {
    card.append(el('p',order.items.map(item => item.quantity + ' × ' + item.name).join(', ')),el('p',currency(order.total)))
  }
  if (order.note) card.append(el('p',order.note))
  return card
}
export const portal = location.pathname.split('/')[1] || 'admin'
const portals = { admin:['owner','manager'], kitchen:['owner','manager','kitchen'], cashier:['owner','manager','cashier'], waiter:['owner','manager','waiter'] }
const titles = { admin:'Restaurant admin', kitchen:'Kitchen', cashier:'Cashier', waiter:'Table service' }
const actions = { kitchen:['accepted','preparing','ready','cancelled'], cashier:['paid'], waiter:['served'] }
const loginRoute = '/admin/login'
export const atLogin = location.pathname === loginRoute
document.body.classList.toggle('sign-in',atLogin)
document.body.dataset.portal = portal
const orderTitles = {admin:'Orders',kitchen:'Kitchen tickets',cashier:'Bills and payments',waiter:'Table service'}
get('ordersPanel').querySelector('h2').textContent = orderTitles[portal] ?? 'Orders'
let active = false
let currentRefresh
let followUpRefresh
let audio
let knownTickets
get('kitchenSound').hidden = portal !== 'kitchen'
get('kitchenSound').onclick = async () => {
  audio ??= new AudioContext()
  if (audio.state === 'running') { await audio.suspend(); get('kitchenSound').textContent = 'Enable ticket sound' }
  else { await audio.resume(); get('kitchenSound').textContent = 'Mute ticket sound' }
}
function notifyNewTickets(orders) {
  if (portal !== 'kitchen') return
  const incoming = new Set(orders.filter(order => order.status === 'placed').map(order => order.id))
  if (knownTickets && audio?.state === 'running' && [...incoming].some(id => !knownTickets.has(id))) {
    const tone = audio.createOscillator()
    const volume = audio.createGain()
    tone.frequency.value = 659
    volume.gain.setValueAtTime(0.10,audio.currentTime)
    volume.gain.exponentialRampToValueAtTime(0.01,audio.currentTime + 0.24)
    tone.connect(volume).connect(audio.destination)
    tone.start()
    tone.stop(audio.currentTime + 0.25)
  }
  knownTickets = incoming
}
get('staffForm').hidden = !atLogin
get('portalTitle').textContent = atLogin ? 'Staff sign-in' : titles[portal]

let lastDesk
const revisions = new Map()
function updateTicketClocks() {
  const now = Date.now()
  for (const clock of get('orders').querySelectorAll('[data-placed-at]')) {
    clock.textContent = Math.max(0,Math.floor((now - Number(clock.dataset.placedAt)) / 60000)) + ' min since order'
  }
  for (const clock of get('orders').querySelectorAll('[data-ready-at]')) {
    const minutes = Math.ceil((Number(clock.dataset.readyAt) - now) / 60000)
    clock.textContent = minutes > 0 ? minutes + ' min to estimated ready time' : 'Past estimate'
    clock.classList.toggle('low',minutes <= 0)
  }
}
function showSync(available) {
  const status = get('syncStatus')
  status.dataset.offline = String(!available)
  status.textContent = available ? 'Checked ' + new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}) : 'Updates paused · retrying'
}
export function refreshStaff(scope, conditional = false) {
  if (atLogin) return
  if (currentRefresh) {
    if (conditional) return currentRefresh
    followUpRefresh ??= currentRefresh.then(() => {
      followUpRefresh = undefined
      return refreshStaff()
    })
    return followUpRefresh
  }
  currentRefresh = loadStaff(scope, conditional).finally(() => { currentRefresh = undefined })
  return currentRefresh
}
async function loadStaff(scope, conditional) {
  try {
    const partial = lastDesk && ['orders','tables'].includes(scope)
    const key = partial ? scope : 'full'
    const since = conditional && revisions.has(key) ? '&since=' + encodeURIComponent(revisions.get(key)) : ''
    const update = await api('staff',null,'&portal=' + portal + (partial ? '&scope=' + scope : '') + since)
    showSync(true)
    if (update.unchanged) {
      if (scope === 'tables') renderTables(lastDesk.tables)
      return
    }
    const changed = lastDesk && lastDesk.revision !== update.revision
    const db = partial ? {...lastDesk,staff:update.staff,revision:update.revision,[scope]:update[scope]} : update
    revisions.set(key,update.revision)
    if (!partial) {
      revisions.set('orders',update.revision)
      revisions.set('tables',update.revision)
    }
    if (!portals[portal]?.includes(db.staff.role)) throw new Error('You do not have access to this portal.')
    active = true
    lastDesk = db
    document.dispatchEvent(new CustomEvent('staff-data',{detail:{...db,scope:key}}))
    if (changed) document.dispatchEvent(new Event('operations-change'))
    if (scope !== 'orders' || !partial) renderTables(db.tables)
    if (!partial) updateCatalog(db.catalog)
    get('staffMessage').textContent = ''
    get('desk').hidden = false
    if (!partial || scope === 'orders') {
      notifyNewTickets(db.orders)
      get('orders').replaceChildren(...db.orders.map(order => {
        const card = orderCard(order)
        if (portal === 'kitchen') {
          const elapsed = el('p','')
          elapsed.dataset.placedAt = order.createdAt
          card.append(elapsed)
          if (order.readyEstimate && order.status !== 'ready') {
            const estimate = el('p','')
            estimate.dataset.readyAt = order.readyEstimate
            card.append(estimate)
          }
          if (order.status !== 'ready') card.append(button('Set preparation estimate',async () => {
            const value = prompt('Minutes until the order is ready')
            if (!value) return
            try { await api('updateEstimate',{id:order.id,minutes:Number(value)}); await refreshStaff() }
            catch (error) { get('staffMessage').textContent = error.message }
          }))
        }
        if (order.name) card.append(el('p',order.name))
        card.dataset.status = order.status
        if (portal === 'kitchen') card.prepend(el('p','KOT ' + order.id.slice(-8).toUpperCase()))
        if (order.payment) card.append(el('p','Recorded by staff · ' + order.payment.method.toUpperCase()))
        const change = target => button(target === 'paid' ? 'Record payment' : statuses[target], async () => {
          const details = {}
          if (target === 'cancelled') {
            details.reason = prompt('Reason for cancellation')
            if (!details.reason) return
          }
          if (target === 'paid') {
            openPayment(order)
            return
          }
          try { await api('advance',{ id:order.id, from:order.status, to:target, ...details }); await refreshStaff() }
          catch (error) { get('staffMessage').textContent = error.message }
        })
        if (next[order.status] && (!actions[portal] || actions[portal].includes(next[order.status]))) card.append(change(next[order.status]))
        if ((portal === 'admin' || portal === 'kitchen' && order.status !== 'ready') && ['placed','accepted','preparing','ready'].includes(order.status)) card.append(change('cancelled'))
        if (portal === 'waiter' || portal === 'admin') {
          const requests = el('div','')
          requests.className = 'ticket-requests'
          for (const kind of ['waiter','water','cutlery']) if (order.requests?.[kind]?.open) {
            requests.append(button('Resolve ' + kind + ' request',async () => {
              try { await api('acknowledgeService',{ id:order.id, kind }); await refreshStaff() }
              catch (error) { get('staffMessage').textContent = error.message }
            }))
          }
          if (requests.children.length) card.append(requests)
        }
        if (order.requests?.bill?.open && order.status === 'served') card.append(Object.assign(el('p','Bill requested'),{className:'request-banner'}))
        if (portal === 'cashier') card.append(button(order.payment ? 'Print receipt' : 'Print bill',() => printBill(order)))
        return card
      }))
      if (portal === 'kitchen') {
        updateTicketClocks()
        const cards = [...get('orders').children]
        get('orders').classList.add('kitchen-board')
        get('orders').replaceChildren(...['placed','accepted','preparing','ready'].map(status => {
          const column = el('section','')
          column.className = 'kitchen-lane'
          const tickets = cards.filter(card => card.dataset.status === status).reverse()
          column.append(el('h3',statuses[status] + ' · ' + tickets.length),...tickets)
          if (!tickets.length) column.append(el('p','No tickets'))
          return column
        }))
      }
      if (portal === 'waiter' || portal === 'cashier') {
        const cards = [...get('orders').children]
        const lanes = portal === 'waiter'
          ? [['Service requests', card => !!card.querySelector('.ticket-requests')],
            ['Ready to serve', card => card.dataset.status === 'ready'],
            ['Served', () => true]]
          : [['Bills requested', card => !!card.querySelector('.request-banner')],
            ['Awaiting payment', card => card.dataset.status === 'served'],
            ['Recent receipts', () => true]]
        const assigned = new Set()
        get('orders').classList.add('service-board')
        get('orders').replaceChildren(...lanes.map(([title, matches]) => {
          const lane = el('section','')
          lane.className = 'service-lane'
          const tickets = cards.filter(card => !assigned.has(card) && matches(card))
          tickets.forEach(card => assigned.add(card))
          lane.append(el('h3',title),...tickets)
          if (!tickets.length) lane.append(el('p','None'))
          return lane
        }))
      }
      if (portal === 'admin' && !db.orders.length) get('orders').append(el('p','No orders yet.'))
    }
    if (partial) return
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
      const level = el('strong',(item.quantity - (item.reserved ?? 0)) + ' ' + item.unit + ' available · ' + (item.reserved ?? 0) + ' reserved' + (item.quantity - (item.reserved ?? 0) <= item.low ? ' · Low stock' : ''))
      if (item.quantity - (item.reserved ?? 0) <= item.low) level.className = 'low'
      card.append(el('h2',item.name),level,form)
      return card
    }))
    get('movements').replaceChildren(...db.movements.map(move => el('li',new Date(move.at).toLocaleString() + ' · ' + move.sku + ' · ' + (move.delta > 0 ? '+' : '') + move.delta + ' · ' + move.reason)))
  } catch (error) {
    showSync(false)
    if (error.status === 401) {
      sessionStorage.setItem('staffDestination',location.pathname)
      location.replace(loginRoute)
    } else if (!active) get('desk').hidden = true
    get('staffMessage').textContent = error.message
  }
}

function qrDownload(id, png) {
  const link = el('a','Download QR · Table ' + id)
  link.href = png
  link.download = 'tasty-terrace-table-' + id + '.png'
  return link
}
function tableQrPreview(table) {
  const section = el('div','')
  section.className = 'table-qr'
  const message = el('p','')
  message.setAttribute('role','status')
  const show = button('View table QR',async () => {
    show.disabled = true
    message.textContent = 'Loading QR…'
    try {
      const {png} = await api('staffTableQr',null,'&table=' + encodeURIComponent(table.id))
      const image = el('img','')
      image.src = png
      image.alt = 'Ordering QR for ' + table.name
      const card = el('div','')
      card.className = 'tent-card'
      const mark = el('span','T')
      mark.className = 'tent-mark'
      mark.setAttribute('aria-hidden','true')
      const name = el('strong','The Tasty Terrace')
      name.className = 'tent-name'
      const number = el('span',table.name)
      number.className = 'tent-number'
      card.append(mark,name,el('small','Wood-fired & tandoor'),image,number,el('p','Scan to browse and order'))
      const controls = el('div','')
      controls.className = 'tent-actions'
      controls.append(button('Print / Save PDF',() => {
        const printed = card.cloneNode(true)
        printed.id = 'printed-tent'
        document.body.append(printed)
        window.addEventListener('afterprint',() => printed.remove(),{once:true})
        window.print()
      }),qrDownload(table.id,png))
      section.replaceChildren(card,controls)
    } catch (error) {
      message.textContent = error.message
      show.disabled = false
    }
  })
  section.append(show,message)
  return section
}
async function tableAction(id, operation) {
  try {
    const result = await api('changeTable',{id,operation})
    if (result.png) {
      const download = qrDownload(id,result.png)
      get('qrOutput').replaceChildren(download)
      download.click()
    }
    await refreshStaff()
  } catch (error) { get('staffMessage').textContent = error.message }
}

let pendingTransfer
function tableTransferForm(table,tables,dialog) {
  const destinations = tables.filter(target => target.id !== table.id && target.active && !(target.sessionUntil > Date.now()) && !target.orders?.length)
  if (!destinations.length) return el('p','No available tables to transfer this session to.')
  const form = el('form','')
  const label = el('label','Transfer this dining session to')
  const select = document.createElement('select')
  select.required = true
  select.append(new Option('Choose an available table',''),...destinations.map(target => new Option(target.name,target.id)))
  label.append(select)
  const submit = el('button','Transfer session')
  const message = el('p','')
  message.setAttribute('role','status')
  form.append(label,el('p','Guests should scan the destination table’s QR to add another order.'),submit,message)
  form.onsubmit = async event => {
    event.preventDefault()
    const params = {from:table.id,to:select.value,sessionId:table.sessionId}
    const signature = JSON.stringify(params)
    if (pendingTransfer?.signature !== signature) pendingTransfer = {signature,id:crypto.randomUUID()}
    submit.disabled = true
    try {
      const result = await api('transferTable',{...params,request:pendingTransfer.id})
      pendingTransfer = null
      dialog.close()
      await refreshStaff()
      get('staffMessage').textContent = 'Moved session to ' + result.table + '.'
    } catch (error) { message.textContent = error.message }
    finally { submit.disabled = false }
  }
  return form
}
function renderTables(tables) {
  get('tables').replaceChildren(...tables.sort((a,b) => Number(a.id) - Number(b.id)).map(table => {
    const active = table.sessionUntil > Date.now()
    const orders = table.orders ?? []
    const state = !table.active ? 'Unavailable' : orders.some(order => order.requests?.bill?.open) ? 'Bill requested'
      : orders.some(order => order.status === 'ready') ? 'Ready to serve' : orders.some(order => order.status === 'preparing') ? 'Preparing'
      : orders.some(order => ['placed','accepted'].includes(order.status)) ? 'Order pending' : active ? 'Occupied' : 'Available'
    const tile = button('',() => {
      const dialog = get('tableDialog')
      get('tableDialogTitle').textContent = table.name
      const content = get('tableDialogContent')
      content.replaceChildren(el('p',state),...orders.map(order => {
        const entry = el('div','')
        entry.className = 'ledger-row'
        entry.append(el('span',statuses[order.status] + ' · ' + order.items.map(item => item.quantity + ' × ' + item.name).join(', ')),el('strong',currency(order.total)))
        return entry
      }))
      const action = (label,operation,confirmText) => button(label,async () => {
        if (confirmText && !confirm(confirmText)) return
        dialog.close()
        await tableAction(table.id,operation)
      })
      if (table.active) content.append(tableQrPreview(table))
      if (table.active) content.append(action(active ? 'Close session' : 'Open session',active ? 'close' : 'open'))
      if (active) content.append(button('Show guest code',async () => {
        let text = content.querySelector('[data-guest-code]')
        if (!text) {
          text = el('p','')
          text.dataset.guestCode = ''
          text.setAttribute('role','status')
          content.append(text)
        }
        try {
          const {code} = await api('staffTableCode',null,'&table=' + encodeURIComponent(table.id))
          text.textContent = 'Guest code · ' + code
        } catch (error) { text.textContent = error.message }
      }))
      if (portal === 'admin') {
        content.append(action('Regenerate QR','rotate','Replace the printed QR for this table?'))
        if (table.active) content.append(action('Deactivate','deactivate','Deactivate this table?'))
        if (active && table.sessionId) content.append(tableTransferForm(table,tables,dialog))
      }
      dialog.showModal()
    })
    tile.className = 'table-tile'
    tile.dataset.state = state
    tile.append(el('strong',table.name),el('span',state),
      el('small',orders.length ? orders.length + ' open · ' + currency(orders.reduce((sum,order) => sum + order.total,0)) : ''))
    return tile
  }))
}
get('closeTableDialog').onclick = () => get('tableDialog').close()
get('staffForm').onsubmit = async event => {
  event.preventDefault()
  const form = event.currentTarget
  const submit = form.querySelector('[type=submit]')
  if (submit.disabled) return
  const message = get('staffMessage')
  const username = get('username').value
  const password = get('key').value
  submit.disabled = true
  submit.textContent = 'Signing in…'
  message.textContent = ''
  try {
    const user = await api('login',{username,password})
    if (!user.demo && get('saveStaffLogin').checked && window.PasswordCredential && navigator.credentials?.store) {
      try { void navigator.credentials.store(new PasswordCredential({id:user.username,password})).catch(() => {}) } catch {}
    }
    const requested = sessionStorage.getItem('staffDestination')
    const rolePortal = { owner:'/admin', manager:'/admin', kitchen:'/kitchen', cashier:'/cashier', waiter:'/waiter' }
    location.replace(portals[requested?.slice(1)]?.includes(user.role) ? requested : rolePortal[user.role])
  } catch (error) {
    message.textContent = error.message
    message.scrollIntoView({block:'nearest'})
  } finally {
    submit.disabled = false
    submit.textContent = 'Sign in'
  }
}
if (atLogin) api('demoAccounts').then(accounts => {
  if (!accounts.length) return
  const requested = sessionStorage.getItem('staffDestination')?.slice(1) || 'admin'
  const ordered = [...accounts].sort((a,b) => Number(b.username === requested) - Number(a.username === requested))
  get('demoChoices').replaceChildren(...ordered.map(account => {
    const name = account.username[0].toUpperCase() + account.username.slice(1)
    const entry = el('div','')
    const details = el('div','')
    details.append(el('strong',name),el('code',account.username + ' / ' + account.password))
    const fill = button('Quick fill ' + name,() => {
      get('username').value = account.username
      get('key').value = account.password
      get('staffMessage').textContent = name + ' demo filled. Select Sign in.'
      get('staffForm').querySelector('[type=submit]').focus()
    })
    entry.append(details,fill)
    return entry
  }))
  get('demoLogins').hidden = false
}).catch(() => {})
get('quickFillStaff').onclick = async () => {
  const username = get('username')
  const message = get('staffMessage')
  try {
    const credential = window.PasswordCredential && await navigator.credentials?.get({password:true,mediation:'optional'})
    if (credential?.type === 'password') {
      username.value = credential.id
      get('key').value = credential.password
      message.textContent = 'Saved login filled. Select Sign in to continue.'
      return
    }
  } catch {}
  const destination = sessionStorage.getItem('staffDestination')?.slice(1)
  if (!username.value && ['admin','kitchen','cashier','waiter'].includes(destination)) username.value = destination
  get('key').focus()
  message.textContent = 'Choose a saved password in your browser, or enter it and select Save this login.'
}
get('logout').onclick = async () => {
  try { await api('logout',{}); location.replace(loginRoute) }
  catch (error) { get('staffMessage').textContent = error.message }
}
get('createTable').hidden = portal !== 'admin'
get('createTable').onsubmit = event => {
  event.preventDefault()
  tableAction(get('tableNumber').value,'create')
}
get('refresh').onclick = () => refreshStaff()
if (!atLogin) {
  refreshStaff()
  function updateVisibleDesk() {
    if (document.hidden || document.querySelector('dialog[open]')) return
    if (!get('tablesPanel').hidden) refreshStaff('tables',true)
    else if (!get('ordersPanel').hidden || !get('overviewPanel').hidden || !get('posPanel').hidden) {
      refreshStaff('orders',true)
    }
  }
  if (portal === 'kitchen') setInterval(updateTicketClocks,15000)
  setInterval(updateVisibleDesk,{admin:20000,kitchen:12000,cashier:15000,waiter:15000}[portal] ?? 20000)
  // POS table eligibility changes when the session expires, even without a write.
  setInterval(() => {
    if (!document.hidden && !get('posPanel').hidden) document.dispatchEvent(new Event('operations-change'))
  },60000)
  document.addEventListener('visibilitychange',updateVisibleDesk)
  window.addEventListener('online',updateVisibleDesk)
}

let catalog = []
function updateCatalog(items) {
  catalog = items
  const picker = get('dishPicker')
  const selected = picker.value
  picker.replaceChildren(new Option('New dish',''),...catalog.map(item => new Option(item.name,item.id)))
  picker.value = selected
}
get('dishPicker').onchange = () => {
  const form = get('menuEditor')
  const dish = catalog.find(item => item.id === get('dishPicker').value)
  for (const key of ['id','name','category','description','price','image','prepMinutes','dietary']) form.elements.namedItem(key).value = dish?.[key] ?? ''
  for (const field of ['variants','addons']) {
    form.elements.namedItem(field).value = (dish?.[field] ?? []).map(option =>
      [option.id,option.name,(option.priceDelta / 100).toFixed(2),Object.entries(option.recipe).map(([sku,qty]) => sku + '=' + qty).join(', ')].join(' | ')
    ).join('\n')
  }
  form.elements.namedItem('popular').checked = dish?.popular ?? false
  form.elements.namedItem('available').checked = dish?.available ?? true
  form.elements.namedItem('recipe').value = Object.entries(dish?.recipe ?? {}).map(([sku,quantity]) => sku + '=' + quantity).join('\n')
}
async function saveCatalog(form, data) {
  const submit = form.querySelector('button')
  submit.disabled = true
  try {
    await api('saveCatalog',data)
    await refreshStaff()
    get('staffMessage').textContent = 'Saved.'
  } catch (error) { get('staffMessage').textContent = error.message }
  finally { submit.disabled = false }
}
get('stockEditor').onsubmit = event => {
  event.preventDefault()
  const data = Object.fromEntries(new FormData(event.currentTarget))
  saveCatalog(event.currentTarget,{ ...data, collection:'inventory', low:Number(data.low) })
}
get('menuEditor').onsubmit = event => {
  event.preventDefault()
  const data = Object.fromEntries(new FormData(event.currentTarget))
  const recipe = Object.fromEntries(data.recipe.split('\n').filter(line => line.trim()).map(line => {
    const [sku, amount] = line.split('=')
    return [sku.trim(),Number(amount)]
  }))
  const details = { ...data, collection:'menu', price:Number(data.price), available:data.available === 'on', popular:data.popular === 'on', recipe }
  for (const field of ['variants','addons']) {
    details[field] = data[field].split('\n').filter(line => line.trim()).map(line => {
      const [id='',name='',price='',ingredients=''] = line.split('|').map(value => value.trim())
      return { id,name,priceDelta:Math.round(Number(price) * 100),recipe:Object.fromEntries(ingredients.split(',').filter(value => value.trim()).map(component => {
        const [sku,quantity] = component.trim().split('=')
        return [sku.trim(),Number(quantity)]
      })) }
    })
  }
  if (data.prepMinutes) details.prepMinutes = Number(data.prepMinutes)
  else delete details.prepMinutes
  if (!data.dietary) delete details.dietary
  saveCatalog(event.currentTarget,details)
}

get('reportForm').onsubmit = async event => {
  event.preventDefault()
  const query = new URLSearchParams(new FormData(event.currentTarget))
  const output = get('reportSummary')
  get('reportExport').replaceChildren()
  try {
    const result = await api('salesReport',null,'&' + query)
    output.textContent = currency(result.revenue) + ' across ' + result.orders.length + ' recorded payments.'
    if (!result.orders.length) return
    get('reportExport').append(button('Download CSV',() => {
      const quote = value => '"' + String(value).replaceAll('"','""') + '"'
      const lines = [['Order','Table','Total (INR)','Method','Payment time (UTC)'],...result.orders.map(row => [
        row.id,row.table,(row.total / 100).toFixed(2),row.method,new Date(row.at).toISOString()
      ])]
      const url = URL.createObjectURL(new Blob([lines.map(line => line.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}))
      const link = Object.assign(document.createElement('a'),{ href:url, download:'tasty-terrace-sales.csv' })
      link.click()
      setTimeout(() => URL.revokeObjectURL(url),1000)
    }))
  } catch (error) { output.textContent = error.message }
}

let paymentDialog
function openPayment(order) {
  paymentDialog?.remove()
  const dialog = el('dialog','')
  dialog.className = 'billing-dialog'
  paymentDialog = dialog
  const total = el('p','Amount due · ' + currency(order.total))
  const form = el('form','')
  const inputs = new Map()
  for (const method of ['cash','upi','card']) {
    const label = el('label',method === 'upi' ? 'UPI (₹)' : method[0].toUpperCase() + method.slice(1) + ' (₹)')
    const input = Object.assign(document.createElement('input'),{type:'number',min:'0',step:'0.01',value:method === 'cash' ? (order.total / 100).toFixed(2) : '0'})
    label.append(input)
    inputs.set(method,input)
    form.append(label)
  }
  const balance = el('p','')
  balance.setAttribute('role','status')
  const message = el('p','')
  message.setAttribute('role','alert')
  const submit = el('button','Confirm recorded payment')
  submit.className = 'primary'
  let prior
  function read() {
    const tenders = [...inputs].map(([method,input]) => ({method,amount:Math.round(Number(input.value) * 100)})).filter(row => row.amount !== 0)
    return order.total === 0 && !tenders.length ? [{method:'cash',amount:0}] : tenders
  }
  function updateBalance() {
    const remaining = order.total - read().reduce((sum,row) => sum + row.amount,0)
    balance.textContent = remaining === 0 ? 'Payment amounts match the bill.' : remaining > 0 ? 'Still due · ' + currency(remaining) : 'Overpaid · ' + currency(-remaining)
    submit.disabled = remaining !== 0
  }
  form.oninput = updateBalance
  form.onsubmit = async event => {
    event.preventDefault()
    const tenders = read()
    const signature = JSON.stringify(tenders)
    if (prior?.signature !== signature) prior = {signature,id:crypto.randomUUID()}
    submit.disabled = true
    try {
      await api('advance',{id:order.id,from:order.status,to:'paid',tenders,request:prior.id})
      dialog.close()
      await refreshStaff()
    } catch (error) {
      message.textContent = error.message
      updateBalance()
    }
  }
  form.append(balance,message,submit,button('Cancel',() => dialog.close()))
  dialog.append(el('h2','Record payment · ' + order.table),total,el('p','Enter amounts the guest has already paid.'),form)
  document.body.append(dialog)
  updateBalance()
  dialog.showModal()
}

async function printBill(order) {
  let restaurant
  try { restaurant = await api('restaurant') }
  catch (error) { get('staffMessage').textContent = error.message; return }
  const bill = el('section','')
  bill.id = 'printed-bill'
  bill.append(el('h1',restaurant.name),el('p',[restaurant.address,restaurant.phone].filter(Boolean).join(' · ')),
    el('h2',order.payment ? 'Payment receipt' : 'Guest bill'),el('p',order.table + ' · Order ' + order.id),
    el('p',new Date(order.createdAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})))
  for (const item of order.items) bill.append(el('p',item.quantity + ' × ' + item.name + ' · ' + currency(item.price * item.quantity)))
  if (order.discount) bill.append(el('p','Discount · ' + currency(order.discount)))
  bill.append(el('strong','Total · ' + currency(order.total)))
  if (order.payment) {
    for (const part of order.payment.tenders ?? [order.payment]) bill.append(el('p',part.method.toUpperCase() + ' · ' + currency(part.amount)))
  } else bill.append(el('p','Payment due'))
  document.body.append(bill)
  try { print() }
  finally { bill.remove() }
}
