import { api, atLogin, button, currency, el, portal, refreshStaff } from './staff.js'

const get = id => document.getElementById(id)
const panels = { overview:'overviewPanel', orders:'ordersPanel', tables:'tablesPanel', pos:'posPanel', menu:'inventoryPanel', purchasing:'purchasingPanel', customers:'customersPanel', reports:'reportsPanel', loyalty:'loyaltyPanel', people:'peoplePanel', settings:'settingsPanel' }
const access = { admin:['overview','orders','tables','pos','menu','purchasing','customers','reports'], kitchen:['orders'], cashier:['orders','pos'], waiter:['orders','tables'] }
const time = new Intl.DateTimeFormat('en-IN',{ dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata' })
const date = value => value ? time.format(value) : '—'
const availablePanels = !atLogin ? access[portal] ?? [] : []
let activePanel
let inventory = []
let posItems = []
let posTables = []
let posRequest
const basket = new Map()
const actions = { overview:loadOverview, customers:() => loadCustomers(), pos:loadPOS, purchasing:loadPurchasing, loyalty:loadLoyalty, people:loadPeople, settings:loadRestaurant }

function selectPanel(panel) {
  if (!availablePanels.includes(panel)) return
  activePanel = panel
  for (const [name,id] of Object.entries(panels)) get(id).hidden = name !== panel
  for (const control of get('workspaceNav').children) {
    if (control.dataset.panel !== panel) { control.removeAttribute('aria-current'); continue }
    control.setAttribute('aria-current','page')
    const navigation = control.parentElement
    if (navigation.scrollWidth > navigation.clientWidth) {
      const viewport = navigation.getBoundingClientRect()
      const selected = control.getBoundingClientRect()
      navigation.scrollLeft += selected.left - viewport.left - (viewport.width - selected.width) / 2
    }
  }
  if (panel === 'orders' || panel === 'tables' || panel === 'menu') refreshStaff()
  actions[panel]?.()
}
for (const control of get('workspaceNav').children) {
  control.hidden = !availablePanels.includes(control.dataset.panel)
  control.onclick = () => selectPanel(control.dataset.panel)
}
document.addEventListener('staff-data',event => {
  if (event.detail.scope === 'full') {
    inventory = event.detail.inventory
    options(get('stockCountForm').elements.id,inventory,'Select an ingredient')
    showObservedStock()
  }
  if (portal === 'admin' && event.detail.staff.role === 'owner' && !availablePanels.includes('loyalty')) {
    const ownerPanels = event.detail.staff.demo ? ['loyalty','settings'] : ['loyalty','people','settings']
    availablePanels.push(...ownerPanels)
    for (const panel of ownerPanels) get('workspaceNav').querySelector('[data-panel=' + panel + ']').hidden = false
  }
  get('staffIdentity').textContent = event.detail.staff.username + ' · ' + event.detail.staff.role
  get('shiftDate').textContent = new Intl.DateTimeFormat('en-IN',{ dateStyle:'full',timeZone:'Asia/Kolkata' }).format(new Date())
  if (!activePanel) selectPanel(availablePanels[0])
  if (activePanel === 'purchasing' && event.detail.scope === 'full') setStockOptions()
})

document.addEventListener('operations-change',() => {
  if (activePanel === 'overview') loadOverview()
  if (activePanel === 'pos') loadPOS(true)
})

function metric(label,value) {
  const item = el('div','')
  item.append(el('span',label),el('strong',value))
  return item
}
function bars(target, entries, value, maximum, label, formatted) {
  const list = get(target)
  list.replaceChildren(...entries.map(entry => {
    const row = el('div','')
    row.className = 'bar-row'
    const bar = document.createElement('meter')
    bar.min = 0
    bar.max = Math.max(maximum,1)
    bar.value = value(entry)
    bar.setAttribute('aria-label',label(entry))
    row.append(el('span',label(entry)),bar,el('strong',formatted(entry)))
    return row
  }))
  if (!entries.length) list.append(el('p','No records in this period.'))
}
let reportGeneration = 0
async function loadOverview() {
  const generation = ++reportGeneration
  const message = get('overviewMessage')
  message.textContent = 'Loading recorded activity…'
  try {
    const report = await api('overview',null,'&range=' + get('overviewRange').value)
    if (generation !== reportGeneration) return
    message.textContent = 'Compared with the prior period · ' + currency(report.previousRevenue) + ' recorded sales'
    get('overviewMetrics').replaceChildren(
      metric('Recorded sales',currency(report.revenue)), metric('Paid orders',report.paidCount),
      metric('Average paid order',currency(report.averageOrder)), metric('Open orders',report.openOrders),
      metric('Tables in use',report.occupied + ' / ' + report.activeTables),
      metric('Average kitchen prep',report.averagePrepMinutes === null ? '—' : report.averagePrepMinutes + ' min'),
      metric('Recipe cost recorded',report.costed ? currency(report.foodCost) : '—'),
      metric('Low-stock ingredients',report.lowStock.length)
    )
    const singleDay = ['today','yesterday'].includes(get('overviewRange').value)
    const trend = singleDay ? report.hours ?? report.trend : report.trend
    bars('salesTrend',trend,d => d.revenue,Math.max(...trend.map(d => d.revenue)),d => d.label ?? d.date.slice(5),d => currency(d.revenue))
    bars('popularDishes',report.dishes,d => d.quantity,report.dishes[0]?.quantity,d => d.name,d => String(d.quantity))
    const methods = Object.entries(report.methods)
    bars('paymentMix',methods,d => d[1],Math.max(...methods.map(d => d[1])),d => d[0].toUpperCase(),d => currency(d[1]))
    get('lowStock').replaceChildren(...report.lowStock.map(item => listRow(item.name,item.available + ' ' + item.unit + ' available')))
    if (!report.lowStock.length) get('lowStock').append(el('p','Stock is above the configured thresholds.'))
  } catch (error) { if (generation === reportGeneration) message.textContent = error.message }
}
get('overviewRange').onchange = loadOverview

function listRow(label,value,action) {
  const row = el('div','')
  row.className = 'ledger-row'
  row.append(el('span',label),el('strong',value))
  if (action) row.append(action)
  return row
}
get('customerSearch').onsubmit = event => { event.preventDefault(); loadCustomers() }
let customerGeneration = 0
async function loadCustomers(cursor) {
  const generation = ++customerGeneration
  const search = get('customerSearch').elements.search.value
  const query = new URLSearchParams({ search, ...(cursor ? {cursor} : {}) })
  get('customerMessage').textContent = 'Loading customers…'
  get('customerDetail').hidden = true
  try {
    const result = await api('customers',null,'&' + query)
    if (generation !== customerGeneration) return
    get('customerMessage').textContent = result.customers.length ? '' : 'No customers match this search.'
    get('customerResults').replaceChildren(...result.customers.map(customer =>
      listRow(customer.name,customer.contact ?? '',button('View profile',() => showCustomer(customer.id)))))
    get('customerPagination').replaceChildren()
    if (cursor) get('customerPagination').append(button('First page',() => loadCustomers()))
    if (result.cursor) get('customerPagination').append(button('Next page',() => loadCustomers(result.cursor)))
  } catch (error) { if (generation === customerGeneration) get('customerMessage').textContent = error.message }
}
async function showCustomer(id) {
  const generation = ++customerGeneration
  try {
    const profile = await api('customer',null,'&id=' + encodeURIComponent(id))
    if (generation !== customerGeneration) return
    const panel = get('customerDetail')
    panel.hidden = false
    panel.replaceChildren(el('h3',profile.name),
      listRow('Contact',profile.contact ?? '—'),listRow('Marketing consent',profile.consent ? 'Opted in' : 'No consent recorded'),
      listRow('Visits',profile.visits),listRow('Orders',profile.totalOrders),listRow('Lifetime spending',currency(profile.spend)),listRow('Loyalty points',profile.points),
      listRow('Average paid order',currency(profile.averageOrder)),listRow('First visit',date(profile.firstVisit)),listRow('Last visit',date(profile.lastVisit)),
      el('h4','Frequently ordered'),...profile.favourites.map(item => listRow(item.name,item.count)),el('h4','Recent orders'),
      ...profile.orders.map(order => listRow(date(order.createdAt) + ' · ' + order.table + ' · ' + order.status,currency(order.total))))
    if (profile.preferredCategories?.length) panel.append(el('h4','Preferred categories'),
      ...profile.preferredCategories.map(([category,count]) => listRow(category,count)))
    if (profile.pointsHistory?.length) panel.append(el('h4','Loyalty activity'),
      ...profile.pointsHistory.map(entry => listRow(date(entry.at),'+' + entry.points + ' points')))
    if (profile.rewards?.length) panel.append(el('h4','Offers'),
      ...profile.rewards.map(reward => listRow(currency(reward.amount) + ' off a future order',
        reward.redeemedAt ? 'Used ' + date(reward.redeemedAt) : 'Expires ' + date(reward.expiresAt))))
    if (profile.feedback?.length) panel.append(el('h4','Customer feedback'),
      ...profile.feedback.map(entry => listRow(entry.comments || date(entry.at),entry.overall + ' / 5')))
    panel.scrollIntoView({block:'start'})
  } catch (error) { get('customerMessage').textContent = error.message }
}

function options(control, items, label) {
  const previous = control.value
  control.replaceChildren(new Option(label,''),...items.map(item => new Option(item.name,item.id)))
  if (items.some(item => item.id === previous)) control.value = previous
}
let posLoadVersion = 0
async function loadPOS(tablesOnly = false) {
  const version = ++posLoadVersion
  try {
    const [tables,menu] = await Promise.all([api('posTables'),!tablesOnly || !posItems.length ? api('menu') : null])
    if (version !== posLoadVersion) return
    if (menu) posItems = menu.menu
    posTables = tables.sort((a,b) => a.name.localeCompare(b.name,undefined,{numeric:true}))
    const tableChoice = get('posForm').elements.table
    options(tableChoice,tables,'Select an open table')
    get('posFloor').replaceChildren(...tables.map(table => {
      const control = button(table.name,() => {
        tableChoice.value = table.id
        tableChoice.dispatchEvent(new Event('change'))
      })
      control.dataset.table = table.id
      control.setAttribute('aria-pressed',String(table.id === tableChoice.value))
      return control
    }))
    tableChoice.onchange = () => {
      for (const control of get('posFloor').children) control.setAttribute('aria-pressed',String(control.dataset.table === tableChoice.value))
    }
    if (menu) renderPOS()
    if (!tables.length) get('posMessage').textContent = 'Open a table session to start.'
  } catch (error) { get('posMessage').textContent = error.message }
}
function renderPOS() {
  const filter = get('posSearch').value.toLowerCase().trim()
  const matches = posItems.filter(dish => (dish.name + ' ' + dish.category).toLowerCase().includes(filter)).slice(0,24)
  get('posMenu').replaceChildren(...matches.map(dish => {
    const add = button(dish.available ? 'Add' : 'Sold out',() => {
      basket.set(dish.id,Math.min((basket.get(dish.id) ?? 0) + 1,20))
      renderBasket()
    })
    add.disabled = !dish.available
    return listRow(dish.name,currency(dish.price),add)
  }))
  if (!matches.length) get('posMenu').append(el('p','No matching dishes.'))
  renderBasket()
}
function posTotal() {
  return [...basket].reduce((sum,[id,quantity]) => sum + quantity * (posItems.find(dish => dish.id === id)?.price ?? 0),0)
}
function renderBasket() {
  get('posBasket').replaceChildren(...[...basket].map(([id,quantity]) => {
    const dish = posItems.find(item => item.id === id)
    return listRow(quantity + ' × ' + dish.name,currency(dish.price * quantity),button('Remove one',() => {
      if (quantity === 1) basket.delete(id)
      else basket.set(id,quantity - 1)
      renderBasket()
    }))
  }))
  get('posTotal').textContent = basket.size ? currency(posTotal()) : 'Add dishes from the menu'
}
get('posSearch').oninput = renderPOS
get('posForm').onsubmit = async event => {
  event.preventDefault()
  const form = event.currentTarget
  const message = get('posMessage')
  if (!basket.size) { message.textContent = 'Add at least one dish.'; return }
  const fields = Object.fromEntries(new FormData(form))
  const payload = { ...fields, session:posTables.find(table => table.id === fields.table)?.sessionId, total:posTotal(), lines:Object.fromEntries(basket) }
  const signature = JSON.stringify(payload)
  if (posRequest?.signature !== signature) posRequest = { signature,id:crypto.randomUUID() }
  const submit = form.querySelector('[type=submit]') ?? form.querySelector('.primary')
  submit.disabled = true
  try {
    const order = await api('posPlace',{ ...payload, request:posRequest.id })
    basket.clear()
    posRequest = null
    renderBasket()
    message.textContent = 'Sent to kitchen · ' + order.id.slice(0,8).toUpperCase()
  } catch (error) { message.textContent = error.message }
  finally { submit.disabled = false }
}

function setStockOptions() {
  options(get('receiveForm').elements.sku,inventory,'Select an ingredient')
}
async function loadPurchasing() {
  try {
    const data = await api('purchasing')
    const suppliers = Object.fromEntries(data.suppliers.map(item => [item.id,item.name]))
    options(get('receiveForm').elements.supplierId,data.suppliers,'Select a supplier')
    setStockOptions()
    get('purchaseList').replaceChildren(...data.purchases.map(receipt => listRow(
      (receipt.supplierName ?? suppliers[receipt.supplierId] ?? receipt.supplierId) + ' · ' + date(receipt.receivedAt),
      currency(receipt.total))))
    if (!data.purchases.length) get('purchaseList').append(el('p','No stock receipts recorded.'))
  } catch (error) { get('purchaseMessage').textContent = error.message }
}
for (const [id,action] of [['supplierForm','saveSupplier'],['receiveForm','receiveStock']]) {
  get(id).onsubmit = async event => {
    event.preventDefault()
    const form = event.currentTarget
    const data = Object.fromEntries(new FormData(form))
    if (action === 'receiveStock') {
      data.quantity = Number(data.quantity)
      data.cost = Math.round(Number(data.cost) * 100)
    }
    const submit = form.querySelector('button')
    submit.disabled = true
    try {
      await api(action,data)
      form.reset()
      await loadPurchasing()
      get('purchaseMessage').textContent = action === 'receiveStock' ? 'Receipt recorded.' : 'Supplier saved.'
    } catch (error) { get('purchaseMessage').textContent = error.message }
    finally { submit.disabled = false }
  }
}

async function loadLoyalty() {
  try {
    const policy = await api('loyaltySettings')
    const form = get('loyaltyForm').elements
    form.enabled.checked = policy.enabled
    form.perPoint.value = (policy.paisePerPoint ?? 10000) / 100
    form.milestones.value = (policy.visitMilestones ?? []).join(', ')
    form.amount.value = (policy.couponAmount ?? 2500) / 100
    form.minimum.value = (policy.couponMinimum ?? 20000) / 100
    form.validDays.value = policy.validDays ?? 30
  } catch (error) { get('loyaltyMessage').textContent = error.message }
}
get('loyaltyForm').onsubmit = async event => {
  event.preventDefault()
  const data = Object.fromEntries(new FormData(event.currentTarget))
  try {
    await api('saveLoyalty',{ enabled:data.enabled === 'on', paisePerPoint:Math.round(Number(data.perPoint) * 100),
      visitMilestones:data.milestones.split(',').filter(value => value.trim()).map(Number),
      couponAmount:Math.round(Number(data.amount) * 100), couponMinimum:Math.round(Number(data.minimum) * 100), validDays:Number(data.validDays) })
    get('loyaltyMessage').textContent = 'Loyalty policy saved.'
  } catch (error) { get('loyaltyMessage').textContent = error.message }
}

async function loadPeople() {
  const form = get('peopleForm').elements
  try {
    const [people,audit] = await Promise.all([api('staffDirectory'),api('audit')])
    get('peopleList').replaceChildren(...people.map(person => listRow(person.username,
      person.role + ' · ' + (person.active ? 'Active' : 'Disabled'),button('Edit',() => {
        form.username.value = person.username
        form.role.value = person.role
        form.active.checked = person.active
        form.password.value = ''
        form.password.focus()
      }))))
    get('auditRows').replaceChildren(...audit.map(event => listRow(
      event.action + (event.reference ? ' · ' + event.reference : ''),date(event.at) + ' · ' + (event.by ?? 'system'))))
  } catch (error) { get('peopleMessage').textContent = error.message }
}
get('peopleForm').onsubmit = async event => {
  event.preventDefault()
  const form = event.currentTarget
  const data = Object.fromEntries(new FormData(form))
  const payload = { username:data.username,role:data.role,active:data.active === 'on',...(data.password ? {password:data.password} : {}) }
  try {
    await api('saveStaff',payload)
    form.elements.password.value = ''
    get('peopleMessage').textContent = 'Staff account saved.'
    await loadPeople()
  } catch (error) { get('peopleMessage').textContent = error.message }
}
async function loadRestaurant() {
  try {
    const result = await api('restaurant')
    for (const [key,value] of Object.entries(result)) get('restaurantForm').elements.namedItem(key).value = value
  } catch (error) { get('restaurantMessage').textContent = error.message }
}
api('restaurant').then(details => { document.querySelector('header .brand').textContent = details.name }).catch(() => {})
get('restaurantForm').onsubmit = async event => {
  event.preventDefault()
  const data = Object.fromEntries(new FormData(event.currentTarget))
  try {
    await api('saveRestaurant',{...data,confirmationMinutes:Number(data.confirmationMinutes)})
    document.querySelector('header .brand').textContent = data.name
    get('restaurantMessage').textContent = 'Restaurant details saved.'
  } catch (error) { get('restaurantMessage').textContent = error.message }
}

function showObservedStock() {
  const item = inventory.find(item => item.id === get('stockCountForm').elements.id.value)
  get('observedStock').textContent = item ? 'System stock ' + item.quantity + ' ' + item.unit + ' · ' + (item.reserved ?? 0) + ' reserved' : ''
}
get('stockCountForm').elements.id.onchange = showObservedStock
let stockCountRequest
get('stockCountForm').onsubmit = async event => {
  event.preventDefault()
  const form = event.currentTarget
  const data = Object.fromEntries(new FormData(form))
  const item = inventory.find(item => item.id === data.id)
  if (!item) return
  const payload = {...data,count:Number(data.count),observed:item.quantity}
  const signature = JSON.stringify(payload)
  if (stockCountRequest?.signature !== signature) stockCountRequest = {signature,id:crypto.randomUUID()}
  const submit = form.querySelector('button')
  submit.disabled = true
  try {
    const response = await api('reconcileStock',{...payload,request:stockCountRequest.id})
    stockCountRequest = null
    await refreshStaff()
    get('stockCountMessage').textContent = 'Movement recorded. Stock now ' + response.quantity + ' ' + item.unit + '.'
  } catch (error) { get('stockCountMessage').textContent = error.message }
  finally { submit.disabled = false }
}

get('inventoryReportForm').onsubmit = async event => {
  event.preventDefault()
  const form = event.currentTarget
  const submit = form.querySelector('button')
  const status = get('inventoryReportMessage')
  get('inventoryReportExport').replaceChildren()
  get('inventoryReportRows').replaceChildren()
  submit.disabled = true
  status.textContent = 'Loading stock movements…'
  try {
    const report = await api('inventoryReport',null,'&' + new URLSearchParams(new FormData(form)))
    const headings = ['Ingredient','Unit','Received','Consumed','Wasted','Other adjustments','Current stock','Reserved','Current value (INR)']
    const data = report.ingredients.map(item => [
      item.name,item.unit,item.received,item.consumed,item.wasted,item.adjusted,item.onHand,item.reserved,
      item.value === null ? '' : (item.value / 100).toFixed(2)
    ])
    const table = el('table','')
    table.append(el('caption','Movements for the selected dates, with current stock and estimated valuation'))
    const header = el('thead','')
    const headerRow = el('tr','')
    headerRow.append(...headings.map(heading => Object.assign(el('th',heading),{scope:'col'})))
    header.append(headerRow)
    table.append(header)
    const body = el('tbody','')
    for (const row of data) {
      const line = el('tr','')
      line.append(...row.map(value => el('td',value === '' ? '—' : value)))
      body.append(line)
    }
    table.append(body)
    get('inventoryReportRows').append(table)
    status.textContent = report.transactions + ' stock movements in this period.'
    if (data.length) get('inventoryReportExport').append(button('Download stock CSV',() => {
      const csvCell = value => {
        const special = ['=','+','-','@',String.fromCharCode(9),String.fromCharCode(13)]
        const literal = typeof value === 'string' && special.includes(value[0]) ? "'" + value : String(value)
        return '"' + literal.replaceAll('"','""') + '"'
      }
      const csv = [headings,...data].map(row => row.map(csvCell).join(',')).join('\r\n')
      const url = URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
      const link = Object.assign(document.createElement('a'),{href:url,download:'tasty-terrace-inventory.csv'})
      link.click()
      setTimeout(()=>URL.revokeObjectURL(url),1000)
    }))
  } catch (error) { status.textContent = error.message }
  finally { submit.disabled = false }
}
