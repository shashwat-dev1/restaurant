const get = id => document.getElementById(id)
const el = (tag, value) => Object.assign(document.createElement(tag), { textContent:value })
const currency = amount => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(amount / 100)
const statuses = { placed:'Placed', accepted:'Accepted', preparing:'Preparing', ready:'Ready', served:'Served', paid:'Paid', cancelled:'Cancelled' }
const next = { placed:'accepted', accepted:'preparing', preparing:'ready', ready:'served', served:'paid' }
async function api(action, body, extra = '') {
  const res = await fetch('/api?action=' + action + extra, {
    method:body ? 'POST' : 'GET',
    headers:{ 'Content-Type':'application/json',  },
    body:body ? JSON.stringify(body) : undefined
  })
  const data = await res.json()
  if (!res.ok) throw Object.assign(new Error(data.error),{status:res.status})
  return data
}
function button(label, handler) {
  const b = el('button',label)
  b.type = 'button'
  b.onclick = handler
  return b
}
function orderCard(order) {
  const card = el('article','')
  card.append(el('h2',order.table),el('strong',statuses[order.status]),el('p',order.items.map(item => item.quantity + ' × ' + item.name).join(', ')),el('p',currency(order.total)))
  if (order.note) card.append(el('p',order.note))
  return card
}
const portal = location.pathname.split('/')[1] || 'admin'
const portals = { admin:['owner','manager'], kitchen:['owner','manager','kitchen'], cashier:['owner','manager','cashier'], waiter:['owner','manager','waiter'] }
const titles = { admin:'Restaurant admin', kitchen:'Kitchen', cashier:'Cashier', waiter:'Table service' }
const actions = { kitchen:['accepted','preparing','ready','cancelled'], cashier:['paid'], waiter:['served'] }
const loginRoute = '/admin/login'
const atLogin = location.pathname === loginRoute
let active = false
let updating = false
get('staffForm').hidden = !atLogin
get('portalTitle').textContent = atLogin ? 'Staff sign-in' : titles[portal]

async function refreshStaff() {
  if (updating || atLogin) return
  updating = true
  try {
    const db = await api('staff',null,'&portal=' + portal)
    if (!portals[portal]?.includes(db.staff.role)) throw new Error('You do not have access to this portal.')
    active = true
    get('tablesPanel').hidden = !['admin','waiter'].includes(portal)
    get('inventoryPanel').hidden = portal !== 'admin'
    renderTables(db.tables)
    updateCatalog(db.catalog)
    get('staffMessage').textContent = ''
    get('desk').hidden = false
    get('orders').replaceChildren(...db.orders.map(order => {
      const card = orderCard(order)
      if (portal === 'kitchen') {
        const minutes = Math.max(0,Math.floor((Date.now() - order.createdAt) / 60000))
        card.append(el('p',minutes + ' min since order'))
        if (order.readyEstimate && order.status !== 'ready') {
          const eta = Math.ceil((order.readyEstimate - Date.now()) / 60000)
          const estimate = el('p',eta > 0 ? eta + ' min to estimated ready time' : 'Past estimate')
          if (eta <= 0) estimate.className = 'low'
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
      if (order.payment) card.append(el('p','Recorded by staff · ' + order.payment.method.toUpperCase()))
      const change = target => button(target === 'paid' ? 'Record payment' : statuses[target], async () => {
        const details = {}
        if (target === 'cancelled') {
          details.reason = prompt('Reason for cancellation')
          if (!details.reason) return
        }
        if (target === 'paid') {
          details.method = prompt('Confirm payment method: cash, upi, or card')?.trim().toLowerCase()
          if (!details.method) return
        }
        try { await api('advance',{ id:order.id, from:order.status, to:target, ...details }); await refreshStaff() }
        catch (error) { get('staffMessage').textContent = error.message }
      })
      if (next[order.status] && (!actions[portal] || actions[portal].includes(next[order.status]))) card.append(change(next[order.status]))
      if ((portal === 'admin' || portal === 'kitchen' && order.status !== 'ready') && ['placed','accepted','preparing','ready'].includes(order.status)) card.append(change('cancelled'))
      if (portal === 'waiter' || portal === 'admin') {
        for (const kind of ['waiter','water','cutlery']) if (order.requests?.[kind]?.open) {
          card.append(button('Resolve ' + kind + ' request',async () => {
            try { await api('acknowledgeService',{ id:order.id, kind }); await refreshStaff() }
            catch (error) { get('staffMessage').textContent = error.message }
          }))
        }
      }
      if (order.requests?.bill?.open && order.status === 'served') card.append(el('p','Bill requested'))
      if (portal === 'cashier') card.append(button('Print receipt',() => {
        document.querySelector('.receipt')?.classList.remove('receipt')
        card.classList.add('receipt')
        print()
        card.classList.remove('receipt')
      }))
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
      const level = el('strong',(item.quantity - (item.reserved ?? 0)) + ' ' + item.unit + ' available · ' + (item.reserved ?? 0) + ' reserved' + (item.quantity - (item.reserved ?? 0) <= item.low ? ' · Low stock' : ''))
      if (item.quantity - (item.reserved ?? 0) <= item.low) level.className = 'low'
      card.append(el('h2',item.name),level,form)
      return card
    }))
    get('movements').replaceChildren(...db.movements.map(move => el('li',new Date(move.at).toLocaleString() + ' · ' + move.sku + ' · ' + (move.delta > 0 ? '+' : '') + move.delta + ' · ' + move.reason)))
  } catch (error) {
    if (error.status === 401) {
      sessionStorage.setItem('staffDestination',location.pathname)
      location.replace(loginRoute)
    } else if (!active) get('desk').hidden = true
    get('staffMessage').textContent = error.message
  } finally { updating = false }
}

async function tableAction(id, operation) {
  try {
    const result = await api('changeTable',{id,operation})
    if (result.png) {
      const download = el('a','Download QR · Table ' + id)
      download.href = result.png
      download.download = 'tasty-terrace-table-' + id + '.png'
      get('qrOutput').replaceChildren(download)
      download.click()
    }
    await refreshStaff()
  } catch (error) { get('staffMessage').textContent = error.message }
}

function renderTables(tables) {
  get('tables').replaceChildren(...tables.map(table => {
    const row = el('div','')
    row.className = 'row'
    row.append(el('span',table.name + ' · ' + (!table.active ? 'Inactive' : table.sessionUntil > Date.now() ? 'Session open' : 'Session closed')))
    if (table.active) {
      const open = table.sessionUntil > Date.now()
      row.append(button(open ? 'Close session' : 'Open session',() => tableAction(table.id,open ? 'close' : 'open')))
    }
    if (portal === 'admin') {
      row.append(button('Regenerate QR',() => {
        if (confirm('Replace the printed QR code for this table?')) tableAction(table.id,'rotate')
      }))
      if (table.active) row.append(button('Deactivate',() => {
        if (confirm('Deactivate this table?')) tableAction(table.id,'deactivate')
      }))
    }
    return row
  }))
}

get('staffForm').onsubmit = async event => {
  event.preventDefault()
  try {
    const user = await api('login',{username:get('username').value,password:get('key').value})
    const requested = sessionStorage.getItem('staffDestination')
    const rolePortal = { owner:'/admin', manager:'/admin', kitchen:'/kitchen', cashier:'/cashier', waiter:'/waiter' }
    location.replace(portals[requested?.slice(1)]?.includes(user.role) ? requested : rolePortal[user.role])
  } catch (error) { get('staffMessage').textContent = error.message }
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
get('refresh').onclick = refreshStaff
if (!atLogin) {
  refreshStaff()
  setInterval(() => {
    if (!document.hidden && !document.activeElement?.matches('input,textarea,select,button')) refreshStaff()
  },5000)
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
  for (const key of ['id','name','category','description','price','image']) form.elements.namedItem(key).value = dish?.[key] ?? ''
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
  saveCatalog(event.currentTarget,{ ...data, collection:'menu', price:Number(data.price), available:data.available === 'on', recipe })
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

if (atLogin) {
  const picker = get('demoPortal')
  const fileInput = get('demoFile')
  const destination = sessionStorage.getItem('staffDestination')?.slice(1)
  if (Object.hasOwn(portals,destination)) picker.value = destination
  get('demoFill').onclick = () => fileInput.click()
  fileInput.onchange = async () => {
    const file = fileInput.files[0]
    fileInput.value = ''
    if (!file) return
    const selected = picker.value
    try {
      if (file.size > 16000) throw new Error('Choose the Tasty Terrace demo login file.')
      const data = (await file.text()).replaceAll('\r\n','\n')
      const account = data.split(/\n\s*\n/).find(block => block.startsWith(selected + '\n'))
      const username = /^Username: (demo-[a-z]+)$/m.exec(account ?? '')?.[1]
      const password = /^Password: ([A-Za-z0-9_-]+)$/m.exec(account ?? '')?.[1]
      if (username !== 'demo-' + selected || !password) throw new Error('This file is missing the selected demo account.')
      get('username').value = username
      get('key').value = password
      sessionStorage.setItem('staffDestination','/' + selected)
      get('staffMessage').textContent = 'Demo login filled. Select Sign in to continue.'
    } catch (error) { get('staffMessage').textContent = error.message }
  }
}
