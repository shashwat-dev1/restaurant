import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Sample data can only be seeded into the emulator.')
initializeApp({ projectId:process.env.GCLOUD_PROJECT ?? 'demo-tasty-terrace' })
const db = getFirestore()
const sample = {
  'tables/terrace-demo': { name:'Table 1', active:true },
  'inventory/paneer': { name:'Paneer', quantity:5000, unit:'g', low:500 },
  'inventory/rice': { name:'Basmati rice', quantity:6000, unit:'g', low:600 },
  'inventory/cream': { name:'Cream', quantity:2000, unit:'ml', low:250 },
  'menu/paneer-tikka': { name:'Paneer Tikka', category:'Small plates', description:'Charred paneer with peppers and mint chutney.', price:27900, available:true, recipe:{paneer:150} },
  'menu/paneer-makhani': { name:'Paneer Makhani', category:'Mains', description:'Paneer folded through a creamy tomato gravy.', price:32900, available:true, recipe:{paneer:140,cream:50} },
  'menu/jeera-rice': { name:'Jeera Rice', category:'Sides', description:'Basmati rice tossed with toasted cumin.', price:14900, available:true, recipe:{rice:110} }
}
await db.runTransaction(async tx => {
  const refs = Object.keys(sample).map(path => db.doc(path))
  const existing = await tx.getAll(...refs)
  existing.forEach((doc,i) => {
    if (!doc.exists) tx.create(refs[i],sample[refs[i].path])
  })
})
