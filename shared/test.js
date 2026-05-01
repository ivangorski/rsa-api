const db = require('./db')

const result = db.prepare('SELECT 1 as test').get()
console.log(result)
