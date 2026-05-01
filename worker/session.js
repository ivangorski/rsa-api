const { Client, LocalAuth } = require('whatsapp-web.js')
const qrcode = require('qrcode')
const { chromium } = require('playwright')

const sessions = {}

function log(id, type, msg) {
  const time = new Date().toISOString()
  console.log(`[${time}] [${id}] [${type}]`, msg)
}

async function startSession(sessionId) {
  if (sessions[sessionId]) return sessions[sessionId]

  let lastQr = null

  // ===============================
  // 🔥 PLAYWRIGHT BROWSER REAL
  // ===============================
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage'
    ]
  })

  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
  })

  const page = await context.newPage()

  // ===============================
  // 🔥 CLIENT COM BROWSER EXTERNO
  // ===============================
  const client = new Client({
    authStrategy: new LocalAuth({
      clientId: sessionId,
      dataPath: './sessions'
    }),
    puppeteer: {
      browserWSEndpoint: browser.wsEndpoint(),
      defaultViewport: null
    }
  })

  sessions[sessionId] = {
    client,
    status: 'INITIALIZING',
    getQr: () => lastQr
  }

  // ======================
  // EVENTOS
  // ======================

  client.on('qr', async (qr) => {
    log(sessionId, 'EVENT', 'QR RECEBIDO')
    lastQr = await qrcode.toDataURL(qr)
    sessions[sessionId].status = 'QR_READY'
  })

  client.on('authenticated', () => {
    log(sessionId, 'EVENT', 'AUTHENTICATED')
    sessions[sessionId].status = 'AUTHENTICATED'
  })

  client.on('ready', () => {
    log(sessionId, 'EVENT', 'READY')
    sessions[sessionId].status = 'READY'
  })

  client.on('change_state', (state) => {
    log(sessionId, 'EVENT', 'STATE: ' + state)
  })

  client.on('loading_screen', (percent, message) => {
    log(sessionId, 'EVENT', `LOADING ${percent}% - ${message}`)
  })

  client.on('disconnected', (reason) => {
    log(sessionId, 'EVENT', 'DISCONNECTED: ' + reason)
    sessions[sessionId].status = 'DISCONNECTED'
  })

  // ======================
  // MONITORAMENTO
  // ======================

  setInterval(async () => {
    try {
      const state = await client.getState()
      log(sessionId, 'CHECK', `getState = ${state}`)
    } catch {
      log(sessionId, 'CHECK', 'getState ERROR')
    }
  }, 5000)

  log(sessionId, 'SYSTEM', 'Inicializando...')

  await client.initialize()

  log(sessionId, 'SYSTEM', 'initialize() chamado')

  return sessions[sessionId]
}

function getSession(sessionId) {
  return sessions[sessionId]
}

module.exports = {
  startSession,
  getSession
}

