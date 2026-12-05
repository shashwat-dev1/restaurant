import express from 'express'
import handler from './api/index.js'
const app = express()
app.use(express.json({ limit:'16kb' }))
app.all('/api', handler)
app.use(express.static('public'))
app.get('/demo', (_req, res) => res.sendFile('demo.html', { root:'public' }))
app.get(['/admin','/admin/login','/kitchen','/cashier','/waiter'], (_req, res) => res.sendFile('staff.html', { root:'public' }))
app.get(['/menu','/cart','/games','/order/:id'], (_req, res) => res.sendFile('index.html', { root:'public' }))
app.listen(process.env.PORT || 3000)
