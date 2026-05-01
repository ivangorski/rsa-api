const express = require('express')
const router = express.Router()

const { sessions } = require('./index')

router.get('/admin', (req, res) => {
  const result = Object.keys(sessions).map(id => ({
    sessionId: id,
    status: sessions[id].status
  }))

  res.json(result)
})

module.exports = router
