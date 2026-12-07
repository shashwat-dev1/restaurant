from pathlib import Path
from playwright.sync_api import sync_playwright
from urllib.parse import urlparse
import re
import os
import secrets

base=os.environ.get('TASTY_QA_URL','http://localhost:3092').rstrip('/')
if urlparse(base).hostname not in {'localhost','127.0.0.1'}:
    raise ValueError('Run this mutating test only against the isolated ERP demo.')
output=Path(os.environ.get('DEMO_OUTPUT_DIR','demo-output'))
qr=(output/'table-14-url.txt').read_text().strip()
guest_name='Staging Guest ' + secrets.token_hex(3)
guest_number='987' + str(secrets.randbelow(10000000)).zfill(7)
with sync_playwright() as p:
    browser=p.chromium.launch(channel='msedge')
    errors=[]
    def open_page(width=1280):
        context=browser.new_context(viewport={'width':width,'height':1000})
        page=context.new_page()
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('https://**/*',lambda route:route.continue_() if route.request.url.startswith(base + '/') else route.abort())
        return context,page
    def capture(label,page):
        old=page.viewport_size
        for width in [360,390,430,768,1024,1280,1440,1920]:
            page.set_viewport_size({'width':width,'height':960})
            assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'),(label,width)
            page.screenshot(path=output/(label+'-'+str(width)+'.png'),animations='disabled')
        page.set_viewport_size(old)
    def login(page, role, route):
        page.goto(base+route,wait_until='domcontentloaded')
        page.wait_for_url('**/admin/login')
        if role == 'owner': capture('admin-login',page)
        page.locator('#username').fill('demo-'+role)
        password=os.environ.get('TASTY_QA_'+role.upper()+'_PASSWORD') or os.environ['TASTY_QA_PASSWORD']
        page.locator('#key').fill(password)
        page.get_by_role('button',name='Sign in').click()
        page.wait_for_url('**'+route)
        page.locator('#logout').wait_for()
    admin_ctx,admin=open_page()
    kitchen_ctx,kitchen=open_page()
    waiter_ctx,waiter=open_page()
    cashier_ctx,cashier=open_page()
    guest_ctx,guest=open_page(390)
    login(admin,'owner','/admin')
    login(kitchen,'kitchen','/kitchen')
    login(waiter,'waiter','/waiter')
    login(cashier,'cashier','/cashier')
    admin.locator('#overviewMetrics').get_by_text('Recorded sales',exact=True).wait_for()
    guest.goto(base,wait_until='domcontentloaded')
    guest.locator('#home').wait_for()
    capture('landing',guest)
    guest.goto(qr,wait_until='domcontentloaded')
    guest.get_by_text('Dine in · Table 14').wait_for()
    guest.locator('#cards .card').first.wait_for()
    assert guest.locator('#cards .card').count() >= 100
    for label,page in [('guest-menu',guest),('admin-overview',admin),('kitchen',kitchen),('cashier',cashier),('waiter',waiter)]:
        capture(label,page)
    for control,label in [('Tables','tables'),('New order','pos'),('Menu and inventory','inventory-menu'),('Customers','customers'),('Reports','reports'),('Restaurant settings','settings')]:
        admin.get_by_role('button',name=control,exact=True).click()
        ready = {'tables':'#tables .table-tile','pos':'#posFloor button','inventory-menu':'#stock article',
            'customers':'#customerResults .ledger-row','reports':'#reportForm','settings':'#restaurantForm'}
        admin.locator(ready[label]).first.wait_for()
        capture(label,admin)
    guest.set_viewport_size({'width':390,'height':844})
    stock=lambda: next(x for x in admin_ctx.request.get(base+'/api?action=staff').json()['inventory'] if x['id']=='paneer')
    before=stock()
    guest.locator('#search').fill('Paneer Tikka')
    guest.locator('.card').filter(has=guest.get_by_role('heading',name='Paneer Tikka',exact=True)).get_by_role('button',name='Add',exact=True).click()
    capture('dish-customization',guest)
    guest.get_by_role('button',name=re.compile('^Add to order')).click()
    guest.locator('#search').fill('Jeera Rice')
    guest.locator('.card').filter(has=guest.get_by_role('heading',name='Jeera Rice',exact=True)).get_by_role('button',name='Add',exact=True).click()
    guest.get_by_role('button',name=re.compile('^Add to order')).click()
    guest.locator('#cartDock').click()
    guest.get_by_text('Table 14',exact=True).wait_for()
    capture('cart',guest)
    guest.get_by_role('button',name='Continue to checkout').click()
    capture('identification',guest)
    guest.locator('#phone').fill(guest_number)
    guest.locator('#customer').fill(guest_name)
    guest.get_by_role('button',name='Place order').click()
    guest.wait_for_url('**/order/*')
    id=urlparse(guest.url).path.split('/')[-1]
    guest.locator('#tracking article > header > strong').get_by_text('Placed',exact=True).first.wait_for()
    capture('order-confirmation',guest)
    guest.get_by_role('button',name='Request water',exact=True).click()
    guest.get_by_role('button',name='Request water · Sent',exact=True).wait_for()
    request=waiter.locator('#orders article').filter(has_text='Table 14').get_by_role('button',name='Resolve water request')
    request.click()
    guest.get_by_role('button',name='Request water',exact=True).wait_for()
    ticket=kitchen.locator('#orders article').filter(has_text='KOT '+id[-8:].upper())
    ticket.get_by_role('button',name='Accepted',exact=True).click()
    guest.locator('#tracking article > header > strong').get_by_text('Accepted',exact=True).first.wait_for()
    kitchen.once('dialog',lambda dialog:dialog.accept('15'))
    ticket.get_by_role('button',name='Set preparation estimate').click()
    guest.get_by_text('Kitchen estimate',exact=False).wait_for()
    ticket.get_by_role('button',name='Preparing',exact=True).click()
    guest.locator('#tracking article > header > strong').get_by_text('Preparing',exact=True).first.wait_for()
    assert stock()['quantity'] == before['quantity'] - 150
    guest.get_by_role('link',name='Play while you wait').click()
    guest.get_by_role('button',name='Rock',exact=True).click()
    guest.locator('#round').get_by_text(re.compile('Score')).wait_for()
    capture('games',guest)
    guest.locator('#gameStatus a').click()
    capture('tracking',guest)
    ticket.get_by_role('button',name='Ready',exact=True).click()
    guest.locator('#tracking article > header > strong').get_by_text('Ready',exact=True).first.wait_for()
    wt=waiter.locator('#orders article').filter(has_text='Table 14').filter(has_text='Paneer Tikka').filter(has=waiter.get_by_role('button',name='Served',exact=True))
    wt.first.get_by_role('button',name='Served',exact=True).click()
    guest.locator('#tracking article > header > strong').get_by_text('Served',exact=True).first.wait_for()
    guest.get_by_role('button',name='Request bill').click()
    live=cashier.locator('#orders article').filter(has_text=guest_name)
    live.get_by_text('Bill requested').wait_for()
    live.get_by_role('button',name='Record payment').click()
    payment=cashier.get_by_role('dialog')
    amount=payment.get_by_label('Cash (₹)',exact=True).input_value()
    payment.get_by_label('Cash (₹)',exact=True).fill('0')
    payment.get_by_label('UPI (₹)',exact=True).fill(amount)
    payment.get_by_role('button',name='Confirm recorded payment').click()
    guest.locator('#tracking article > header > strong').get_by_text('Paid',exact=True).first.wait_for()
    guest.get_by_role('button',name='Save next-visit offer').click()
    guest.locator('#serviceMessage').get_by_text('saved for a future visit',exact=False).wait_for()
    guest.locator('#feedback [name=food]').fill('5')
    guest.locator('#feedback [name=service]').fill('4')
    guest.locator('#feedback [name=overall]').fill('5')
    guest.get_by_role('button',name='Send feedback').click()
    guest.get_by_text('Thank you for your feedback.').wait_for()
    admin.get_by_role('button',name='Customers',exact=True).click()
    admin.locator('#customerSearch input').fill(guest_name)
    admin.locator('#customerSearch').get_by_role('button',name='Search',exact=True).click()
    admin.locator('#customerResults .ledger-row').filter(has_text=guest_name).get_by_role('button',name='View profile').click()
    admin.locator('#customerDetail').get_by_text('Lifetime spending').wait_for()
    capture('customer-profile',admin)
    assert '428' in admin.locator('#customerDetail').inner_text()
    stranger_ctx,stranger=open_page(390)
    stranger.goto(guest.url,wait_until='domcontentloaded')
    stranger.locator('#tracking').get_by_text('Order not found.').wait_for()
    api_customer=admin_ctx.request.get(base+'/api?action=customers',params={'search':guest_name}).json()['customers'][0]
    crm=admin_ctx.request.get(base+'/api?action=customer&id='+api_customer['id']).json()
    assert crm['spend'] == 42800 and crm['visits'] == 1
    desk=admin_ctx.request.get(base+'/api',params={'action':'staff','scope':'orders'}).json()
    assert any(order['id'] == id and order['status'] == 'paid' for order in desk['orders'])
    unchanged=admin_ctx.request.get(base+'/api',params={'action':'staff','scope':'orders','since':desk['revision']}).json()
    assert unchanged == {'unchanged':True,'revision':desk['revision']}
    assert kitchen_ctx.request.get(base+'/api?action=overview').status == 403
    assert guest_ctx.request.get(base+'/api?action=staff').status == 401
    coupon=guest.evaluate("JSON.parse(sessionStorage.getItem('terraceCoupon'))")
    cashier.get_by_role('button',name='New order',exact=True).click()
    cashier.locator('#posFloor button').first.wait_for()
    tab=admin_ctx.request.post(base+'/api?action=changeTable',data={'id':'26','operation':'create'})
    if tab.status == 409:
        tab=admin_ctx.request.post(base+'/api?action=changeTable',data={'id':'26','operation':'rotate'})
    assert tab.ok
    scan=urlparse(tab.json()['url'])
    assert admin_ctx.request.post(base+'/api?action=changeTable',data={'id':'26','operation':'open'}).ok
    floor_table=cashier.locator('#posFloor').get_by_role('button',name='Table 26',exact=True)
    floor_table.wait_for()
    floor_table.click()
    assert cashier.locator('#posForm select[name=table]').input_value() == '26'
    guest.goto(base+scan.path+'?'+scan.query,wait_until='domcontentloaded')
    guest.get_by_text('Dine in · Table 26').wait_for()
    guest.locator('#search').fill('Paneer Tikka')
    guest.locator('.card').filter(has=guest.get_by_role('heading',name='Paneer Tikka',exact=True)).get_by_role('button',name='Add',exact=True).click()
    guest.locator('#dishVariant').select_option('large')
    guest.get_by_text('Extra paneer',exact=False).click()
    guest.get_by_role('button',name=re.compile('^Add to order')).click()
    guest.locator('#cartDock').click()
    guest.locator('#offerLabel input').check()
    guest.get_by_role('button',name='Continue to checkout').click()
    guest.locator('#phone').fill(guest_number)
    guest.locator('#customer').fill(guest_name)
    guest.get_by_role('button',name='Place order').click()
    guest.wait_for_url('**/order/*')
    guest.get_by_text('Offer applied',exact=False).wait_for()
    assert guest.evaluate("JSON.parse(sessionStorage.getItem('terraceCoupon'))") is None
    extra_id=urlparse(guest.url).path.split('/')[-1]
    cancelled=admin_ctx.request.post(base+'/api?action=advance',data={
        'id':extra_id,'from':'placed','to':'cancelled','reason':'End-of-test cleanup'
    })
    assert cancelled.ok
    assert admin_ctx.request.post(base+'/api?action=changeTable',data={'id':'26','operation':'close'}).ok
    floor_table.wait_for(state='detached')
    assert not cashier.locator('#posForm select[name=table]').input_value()
    assert not errors,errors
print('Browser checks passed with 5 independent role sessions, responsive screenshots across eight widths, and Table 14 checkout to recorded payment.')
