module.exports = async function sendWebhook(url, payload) {
  if (!url) return

  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
  } catch (err) {
    console.error('WEBHOOK ERROR:', err.message)
  }
}
