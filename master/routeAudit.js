const express = require('express')
const router = express.Router()
const path = require('path')

const { sessions } = require('./index')

const BASE_DIR = __dirname

router.get('/audit', async (req, res) => {
  let html = `<html><body style="background:#111;color:#eee;font-family:Arial">`

  for (const id in sessions) {
    const s = sessions[id]

    html += `<h2>${id} (${s.status})</h2>`

    if (!s.client.pupBrowser) continue

    const pages = await s.client.pupBrowser.pages()

    html += `<p>Tabs: ${pages.length}</p>`

    for (let i = 0; i < pages.length; i++) {
      const p = pages[i]
      const url = await p.url()

      const file = `audit_${id}_${i}.png`
      const full = path.join(BASE_DIR, file)

      await p.screenshot({ path: full })

      html += `
        <div>
          <p>${url}</p>
          <img src="/audit-file/${file}" width="300"/>
        </div>
      `
    }
  }

  html += `</body></html>`
  res.send(html)
})

router.get('/audit-file/:file', (req, res) => {
  res.sendFile(path.join(BASE_DIR, req.params.file))
})

module.exports = router
