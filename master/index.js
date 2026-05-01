const express = require('express')
const app = express()

app.use(express.json())

// 🔥 estado global único
const sessions = {}
module.exports.sessions = sessions

// rotas
app.use(require('./routeSession'))
app.use(require('./routeAdmin'))
app.use(require('./routeAudit'))
app.use(require('./routeMedia'))

// restore
require('./routeSession').restoreSessions()

app.listen(3000, () => {
  console.log('🚀 API rodando na porta 3000')
})
