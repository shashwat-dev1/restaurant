const initialOrders = [
  { id:'TT-104', table:14, dish:'Paneer Tikka', quantity:2, amount:558, status:'Placed' },
  { id:'TT-103', table:8, dish:'Dal Makhani', quantity:1, amount:349, status:'Ready' },
  { id:'TT-102', table:5, dish:'Jeera Rice', quantity:2, amount:298, status:'Served' }
]
const statuses = {
  kitchen:{ Placed:['Confirm','Confirmed'], Confirmed:['Start preparing','Preparing'], Preparing:['Mark ready','Ready'] },
  waiter:{ Ready:['Mark served','Served'] },
  cashier:{ Served:['Record sample payment','Paid'] }
}
const visible = {
  admin:['Placed','Confirmed','Preparing','Ready','Served','Paid'],
  kitchen:['Placed','Confirmed','Preparing','Ready'],
  waiter:['Ready','Served'],
  cashier:['Served','Paid']
}
const labels = { admin:'Admin', kitchen:'Kitchen', waiter:'Waiter', cashier:'Cashier' }
const money = amount => new Intl.NumberFormat('en-IN',{ style:'currency',currency:'INR' }).format(amount)
const get = id => document.getElementById(id)
const create = (tag, text) => Object.assign(document.createElement(tag),{ textContent:text })
const storeKey = 'terrace-public-demo-v1'
let orders = structuredClone(initialOrders)
try {
  const saved = JSON.parse(sessionStorage.getItem(storeKey))
  if (Array.isArray(saved) && saved.length === initialOrders.length) orders = saved
} catch {}
let role
function render() {
  if (!role) return
  get('demoTitle').textContent = labels[role] + ' demo'
  get('demoIntro').hidden = true
  get('demoReset').hidden = false
  get('demoMetrics').hidden = role !== 'admin'
  for (const button of document.querySelectorAll('[data-role]')) {
    button.setAttribute('aria-pressed',String(button.dataset.role === role))
  }
  const queue = orders.filter(order => visible[role].includes(order.status))
  get('demoOrders').replaceChildren(...queue.map(order => {
    const ticket = create('article','')
    ticket.append(create('h2','Table ' + order.table),create('p',order.id + ' · ' + order.status),
      create('p',order.quantity + ' × ' + order.dish),create('strong',money(order.amount)))
    const action = statuses[role]?.[order.status]
    if (action) {
      const control = create('button',action[0])
      const footer = create('p','')
      footer.append(control)
      ticket.append(footer)
      control.onclick = () => {
        order.status = action[1]
        sessionStorage.setItem(storeKey,JSON.stringify(orders))
        get('demoStatus').textContent = order.id + ' · ' + order.status
        render()
      }
    }
    return ticket
  }))
  if (!queue.length) get('demoOrders').append(create('p','No sample orders in this queue.'))
  const paneerUsed = orders[0].status === 'Placed' ? 0 : 300
  get('demoStock').textContent = 5000 - paneerUsed
  get('demoSales').textContent = money(orders.filter(order => order.status === 'Paid').reduce((sum,order) => sum + order.amount,0))
}
for (const button of document.querySelectorAll('[data-role]')) {
  button.onclick = () => {
    role = button.dataset.role
    history.replaceState(null,'','/demo?portal=' + role)
    get('demoStatus').textContent = ''
    render()
  }
}
get('demoReset').onclick = () => {
  sessionStorage.removeItem(storeKey)
  orders = structuredClone(initialOrders)
  get('demoStatus').textContent = 'Sample data reset.'
  render()
}
const requested = new URLSearchParams(location.search).get('portal')
if (Object.hasOwn(labels,requested)) { role = requested; render() }
