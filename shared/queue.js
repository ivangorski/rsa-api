const axios = require('axios')
const db = require('./db')

const WEBHOOK_URL = process.env.WEBHOOK_URL || null

function enqueueWebhook(sessionId, payload) {
  db.prepare(`
    INSERT INTO webhook_queue (session_id, payload)
    VALUES (?, ?)
  `).run(sessionId, JSON.stringify(payload))
}

function startQueueWorker() {
  setInterval(async () => {
    const rows = db.prepare(`
      SELECT * FROM webhook_queue
      WHERE status = 'pending'
      LIMIT 10
    `).all()

    for (const row of rows) {
      try {
        if (WEBHOOK_URL) {
          await axios.post(WEBHOOK_URL, JSON.parse(row.payload))
        }

        db.prepare(`
          UPDATE webhook_queue SET status = 'done' WHERE id = ?
        `).run(row.id)

      } catch (e) {
        db.prepare(`
          UPDATE webhook_queue SET attempts = attempts + 1 WHERE id = ?
        `).run(row.id)
      }
    }
  }, 1000)
}

module.exports = { enqueueWebhook, startQueueWorker }
