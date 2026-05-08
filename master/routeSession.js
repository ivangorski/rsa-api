const express = require('express')
const router = express.Router()

const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js')
const QRCode = require('qrcode')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const https = require('https')

const { sessions } = require('./index')
const sendWebhook = require('./webhook')
const uploadBase64 = require('./storage')

const SESSIONS_FILE = path.join(__dirname, 'sessions.json')

// ================= UTILS =================

const delay = ms => new Promise(r => setTimeout(r, ms))
const randomDelay = () => 2000 + Math.floor(Math.random() * 3000)

const resolveChatId = (input) => {
  if (input.includes('@')) return input
  return input.replace(/\D/g, '') + '@c.us'
}

const mapAck = (ack) => {
  if (ack === 1) return 'sent'
  if (ack === 2) return 'delivered'
  if (ack === 3) return 'read'
  return 'pending'
}

// ================= HELPERS =================

function getFilenameFromUrl(url) {
  try {
    const pathname = new URL(url).pathname
    const name = pathname.split('/').pop()
    return name || `file_${Date.now()}`
  } catch {
    return `file_${Date.now()}`
  }
}

function ensureExtension(filename, mimetype) {
  if (filename.includes('.')) return filename

  const map = {
    'application/pdf': 'pdf',
    'application/json': 'json',
    'text/plain': 'txt',
    'application/zip': 'zip',
    'application/vnd.ms-excel': 'xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'application/vnd.ms-powerpoint': 'ppt',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'audio/ogg': 'ogg'
  }

  const ext = map[mimetype] || 'bin'
  return `${filename}.${ext}`
}

function downloadBuffer(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, (res) => {
      if (res.statusCode >= 400) {
        return reject(new Error('HTTP ERROR: ' + res.statusCode))
      }

      const chunks = []
      res.on('data', chunk => chunks.push(chunk))

      res.on('end', () => {
        const buffer = Buffer.concat(chunks)
        const mime = res.headers['content-type']

        if (!buffer || buffer.length < 10) {
          return reject(new Error('Arquivo inválido'))
        }

        resolve({ buffer, mime })
      })
    })

    req.setTimeout(15000, () => {
      req.destroy()
      reject(new Error('Timeout download'))
    })

    req.on('error', reject)
  })
}

// ================= STORAGE =================

function saveSessions() {
  const data = {}
  for (const id in sessions) {
    data[id] = {
      token: sessions[id].token,
      webhook: sessions[id].webhook
    }
  }
  fs.writeFileSync(SESSIONS_FILE, JSON.stringify(data, null, 2))
}

function loadSessions() {
  if (!fs.existsSync(SESSIONS_FILE)) return {}
  return JSON.parse(fs.readFileSync(SESSIONS_FILE))
}

// ================= AUTH =================

function auth(req, res, next) {
  const s = sessions[req.params.id]
  if (!s) return res.status(404).json({ error: 'Sessão não encontrada' })

  const authHeader = req.headers['authorization']
  if (!authHeader || !authHeader.startsWith('Bearer '))
    return res.status(401).json({ error: 'Token ausente' })

  const token = authHeader.split(' ')[1]

  if (token !== s.token)
    return res.status(403).json({ error: 'Token inválido' })

  req.session = s
  next()
}

// ================= SESSION =================

function createSession(id, token = null, webhook = null) {
  if (sessions[id]) return sessions[id]

  const client = new Client({
    authStrategy: new LocalAuth({ clientId: id }),
    puppeteer: {
      executablePath: '/usr/bin/google-chrome',
      headless: false,
      args: [
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--disable-http2'
      ]
    }
  })

  sessions[id] = {
    client,
    token: token || crypto.randomBytes(32).toString('hex'),
    webhook,
    status: 'INIT',
    qr: null,
    queue: [],
    processing: false,
    lastActivity: Date.now()
  }

  saveSessions()

  client.on('qr', async (qr) => {
    sessions[id].qr = await QRCode.toDataURL(qr)
    sessions[id].status = 'QR_READY'
    sessions[id].lastActivity = Date.now()

    await sendWebhook(sessions[id].webhook, {
      event: 'session_status',
      sessionId: id,
      data: {
        status: 'QR_READY',
        qr: sessions[id].qr
      }
    })
  })

  client.on('ready', () => {
    sessions[id].status = 'CONNECTED'
    sessions[id].lastActivity = Date.now()

    sendWebhook(sessions[id].webhook, {
      event: 'session_status',
      sessionId: id,
      data: {
        status: 'CONNECTED'
      }
    })
  })

  client.on('disconnected', () => {
    sessions[id].status = 'DISCONNECTED'
    sessions[id].lastActivity = Date.now()

    sendWebhook(sessions[id].webhook, {
      event: 'session_status',
      sessionId: id,
      data: {
        status: 'DISCONNECTED'
      }
    })
  })

  // ================= PRESENCE =================

  client.on('presence_update', async (presence) => {
    try {
      sessions[id].lastActivity = Date.now()

      const contactId =
        presence?.id?._serialized ||
        presence?.id ||
        null

      const status =
        presence?.state ||
        presence?.status ||
        null

      let mapped = status

      if (status === 'composing') mapped = 'typing'
      if (status === 'recording') mapped = 'recording'
      if (status === 'available') mapped = 'online'
      if (status === 'unavailable') mapped = 'offline'

      await sendWebhook(sessions[id].webhook, {
        event: 'presence',
        sessionId: id,
        data: {
          jid: contactId,
          status: mapped,
          rawStatus: status
        }
      })

    } catch (err) {
      console.error('Erro presence_update:', err.message)
    }
  })

  // ================= MESSAGE =================

  client.on('message_create', async (msg) => {
    sessions[id].lastActivity = Date.now()

    if (msg.from === 'status@broadcast') return

    const jid = msg.fromMe ? msg.to : msg.from

    let contact
    let isGroup = false
    let participantPhone = null
    let participantJid = null
    let participantName = null

    try {
      const chat = await msg.getChat()
      isGroup = !!chat?.isGroup

      if (isGroup) {
        const groupJid =
          chat?.id?._serialized || (typeof chat?.id === 'string' ? chat.id : jid)

        contact = {
          jid: groupJid,
          phone: null,
          name: chat?.name || null
        }

        if (!msg.fromMe) {
          const c = await msg.getContact()
          participantJid = c?.id?._serialized || null
          participantPhone =
            c.number ||
            (participantJid && participantJid.includes('@c.us')
              ? participantJid.split('@')[0]
              : null)
          participantName = c.pushname || c.name || null
        }
      } else if (msg.fromMe) {
        const c = await chat.getContact()
        const contactJid = c?.id?._serialized || jid

        contact = {
          jid: contactJid,
          phone:
            c.number ||
            (contactJid.includes('@c.us') ? contactJid.split('@')[0] : null),
          name: c.pushname || c.name || null
        }
      } else {
        const c = await msg.getContact()
        const contactJid = c?.id?._serialized || jid

        contact = {
          jid: contactJid,
          phone:
            c.number ||
            (contactJid.includes('@c.us') ? contactJid.split('@')[0] : null),
          name: c.pushname || c.name || null
        }
      }
    } catch {
      contact = {
        jid,
        phone: jid.includes('@c.us') ? jid.split('@')[0] : null,
        name: null
      }
    }

    let mediaUrl = null

    if (msg.hasMedia) {
      try {
        const media = await msg.downloadMedia()
        mediaUrl = await uploadBase64(media.data, media.mimetype)
      } catch (err) {
        console.error('Erro upload mídia:', err)
      }
    }

    await sendWebhook(sessions[id].webhook, {
      event: 'message',
      sessionId: id,
      data: {
        messageId: msg.id._serialized,
        timestamp: msg.timestamp,
        fromMe: msg.fromMe,
        isGroup,
        participantPhone,
        participantJid,
        participantName,
        contact,
        body: msg.body,
        type: msg.type,
        mediaUrl
      }
    })
  })

  // ================= ACK =================

  client.on('message_ack', async (msg, ack) => {
    sessions[id].lastActivity = Date.now()

    await sendWebhook(sessions[id].webhook, {
      event: 'message_status',
      sessionId: id,
      data: {
        messageId: msg.id._serialized,
        status: mapAck(ack)
      }
    })
  })

  client.initialize()

  return sessions[id]
}

// ================= WATCHDOG =================

async function refreshSession(id) {
  const oldSession = sessions[id]

  if (!oldSession) return

  try {
    console.log('♻️ Watchdog reiniciando sessão:', id)

    const token = oldSession.token
    const webhook = oldSession.webhook

    try {
      await oldSession.client.destroy()
    } catch (err) {
      console.warn('Erro destroy watchdog:', err.message)
    }

    delete sessions[id]

    createSession(id, token, webhook)

  } catch (err) {
    console.error('Erro watchdog:', err.message)
  }
}

setInterval(async () => {
  try {
    const now = Date.now()

    for (const id in sessions) {
      const s = sessions[id]

      if (!s) continue

      if (s.status !== 'CONNECTED') continue

      const idle = now - s.lastActivity

      // 10 minutos
      if (idle > 10 * 60 * 1000) {
        console.log(`⚠️ Sessão parada há ${Math.floor(idle / 1000)}s:`, id)

        await refreshSession(id)
      }
    }

  } catch (err) {
    console.error('Erro watchdog loop:', err.message)
  }
}, 60000)

// ================= QUEUE =================

async function processQueue(id) {
  const s = sessions[id]
  if (!s || s.processing) return

  s.processing = true

  while (s.queue.length > 0) {
    const job = s.queue.shift()

    try {
      const chatId = resolveChatId(job.number)

      let msg
      let mediaUrl = null

      if (!job.url) {
        msg = await s.client.sendMessage(chatId, job.content)
      } else {
        const { buffer, mime: headerMime } = await downloadBuffer(job.url)

        const mime = job.mimetype || headerMime || 'application/octet-stream'
        const filenameRaw = getFilenameFromUrl(job.url)
        const filename = ensureExtension(filenameRaw, mime)

        const base64 = buffer.toString('base64')

        const media = new MessageMedia(mime, base64, filename)

        msg = await s.client.sendMessage(chatId, media)
        mediaUrl = job.url
      }

      s.lastActivity = Date.now()

      await sendWebhook(s.webhook, {
        event: 'message_sent',
        sessionId: id,
        data: {
          messageId: msg.id._serialized,
          number: job.number,
          mediaUrl
        }
      })

    } catch (err) {
      console.error('ERRO ENVIO:', err.message)

      if (job.retries < 3) {
        job.retries++
        s.queue.unshift(job)
      }
    }

    await delay(randomDelay())
  }

  s.processing = false
}

// ================= ROUTES =================

router.post('/new', (req, res) => {
  const id = crypto.randomUUID()
  const { webhook } = req.body || {}

  const s = createSession(id, null, webhook)

  res.json({
    sessionId: id,
    token: s.token
  })
})

router.get('/session/:id/status', (req, res) => {
  const s = sessions[req.params.id]
  if (!s) return res.status(404).json({ error: 'not found' })

  res.json({ status: s.status, qr: s.qr })
})

router.post('/session/:id/send', auth, (req, res) => {
  const s = req.session

  s.queue.push({
    number: req.body.number,
    content: req.body.message,
    url: req.body.url,
    mimetype: req.body.mimetype,
    retries: 0
  })

  processQueue(req.params.id)

  res.json({ queued: true })
})

router.post('/session/:id/event', auth, async (req, res) => {
  const s = req.session
  const { number, type } = req.body

  try {
    const chatId = resolveChatId(number)
    const chat = await s.client.getChatById(chatId)

    if (type === 'typing') await chat.sendStateTyping()
    if (type === 'recording') await chat.sendStateRecording()
    if (type === 'seen') await chat.sendSeen()

    s.lastActivity = Date.now()

    // Notificar via webhook que o evento foi enviado
    await sendWebhook(s.webhook, {
      event: 'event_sent',
      sessionId: req.params.id,
      data: {
        number,
        type
      }
    })

    res.json({ success: true })
  } catch (err) {
    console.error('Erro event:', err)
    res.status(500).json({ error: err.message })
  }
})

router.post('/session/:id/logout', auth, async (req, res) => {
  const id = req.params.id
  const s = sessions[id]

  if (!s) return res.status(404).json({ error: 'Sessão não encontrada' })

  try {
    await s.client.logout()
    await s.client.destroy()

    delete sessions[id]
    saveSessions()

    res.json({ success: true })
  } catch (err) {
    console.error('Erro logout:', err)
    res.status(500).json({ error: err.message })
  }
})

router.post('/session/:id/refresh', auth, async (req, res) => {
  const id = req.params.id
  const oldSession = sessions[id]

  if (!oldSession) {
    return res.status(404).json({ error: 'Sessão não encontrada' })
  }

  try {
    console.log('🔄 Refresh sessão:', id)

    const token = oldSession.token
    const webhook = oldSession.webhook

    try {
      await oldSession.client.destroy()
    } catch (err) {
      console.warn('Erro ao destruir client:', err.message)
    }

    delete sessions[id]

    const newSession = createSession(id, token, webhook)

    res.json({
      success: true,
      status: newSession.status
    })

  } catch (err) {
    console.error('Erro refresh:', err)
    res.status(500).json({ error: err.message })
  }
})

// ================= RESTORE =================

function restoreSessions() {
  const stored = loadSessions()
  for (const id in stored) {
    createSession(id, stored[id].token, stored[id].webhook)
  }
}

module.exports = router
module.exports.restoreSessions = restoreSessions