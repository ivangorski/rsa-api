const express = require('express')
const router = express.Router()
const multer = require('multer')
const { exec } = require('child_process')
const fs = require('fs')
const uploadBase64 = require('./storage')

const upload = multer({ storage: multer.memoryStorage() })

function run(cmd) {
  return new Promise((resolve, reject) => {
    exec(cmd, (error) => {
      if (error) return reject(error)
      resolve()
    })
  })
}

async function convertToOggOpus(buffer) {
  const id = Date.now()
  const inputPath = `/tmp/in_${id}`
  const outputPath = `/tmp/out_${id}.ogg`

  fs.writeFileSync(inputPath, buffer)

  const cmd = `ffmpeg -y -i ${inputPath} \
    -vn \
    -ac 1 \
    -ar 48000 \
    -c:a libopus \
    -b:a 32k \
    -application voip \
    ${outputPath}`

  await run(cmd)

  if (!fs.existsSync(outputPath)) {
    throw new Error('Falha na conversão')
  }

  const output = fs.readFileSync(outputPath)

  fs.unlinkSync(inputPath)
  fs.unlinkSync(outputPath)

  return output
}

router.post('/media', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Arquivo não enviado' })
    }

    let buffer = req.file.buffer
    let mimetype = req.file.mimetype

    console.log('📥 Upload:', mimetype)

    // 🔊 AUDIO → converte
    if (mimetype.startsWith('audio')) {
      console.log('🎧 Convertendo áudio...')
      buffer = await convertToOggOpus(buffer)
      mimetype = 'audio/ogg'
    }

    // 📦 upload GCS
    const base64 = buffer.toString('base64')
    const url = await uploadBase64(base64, mimetype)

    res.json({
      url,
      mimetype
    })

  } catch (err) {
    console.error('ERRO /media:', err.message)
    res.status(500).json({ error: err.message })
  }
})

module.exports = router
