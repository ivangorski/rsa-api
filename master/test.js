import express from 'express'

const app = express()

app.get('/', (req, res) => {
  res.send('ok')
})

app.listen(3000, () => {
  console.log('🚀 API rodando na porta 3000')
})

setInterval(() => {
  console.log('💓 alive')
}, 5000)
