const { Storage } = require('@google-cloud/storage')
const path = require('path')

const storage = new Storage({
  keyFilename: path.join(__dirname, 'gcp-key.json')
})

const bucketName = 'rsa_data' // seu bucket

function getExtension(mimetype) {
  if (!mimetype) return 'bin'
  return mimetype.split('/')[1]?.split(';')[0] || 'bin'
}

function getFolder(mimetype) {
  if (!mimetype) return 'other'

  if (mimetype.includes('audio')) return 'audio'
  if (mimetype.includes('image')) return 'image'
  if (mimetype.includes('video')) return 'video'

  return 'file'
}

async function uploadBase64(base64, mimetype) {
  const ext = getExtension(mimetype)
  const folder = getFolder(mimetype)

  const filename = `${folder}/media_${Date.now()}_${Math.floor(Math.random()*1000)}.${ext}`

  const buffer = Buffer.from(base64, 'base64')

  const file = storage.bucket(bucketName).file(filename)

  await file.save(buffer, {
    metadata: {
      contentType: mimetype
    }
  })

  return `https://storage.googleapis.com/${bucketName}/${filename}`
}

module.exports = uploadBase64
