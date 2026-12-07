import { randomUUID } from 'node:crypto'

export function signalOperations(transaction, database) {
  transaction.set(database.doc('operations/live'), { revision:randomUUID() })
}
