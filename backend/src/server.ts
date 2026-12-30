// Zuvvix Backend Server Entry Point
import 'dotenv/config'
import { connectDatabase } from './config/database.js'
import { createApp } from './app.js'
import compression from 'compression';



const app = createApp()

app.use(compression());

const port = process.env.PORT || 3000

// Start Server
async function startServer() {
  await connectDatabase()

  app.listen(port, () => {
    console.log(`🚀 Zuvvix Backend running on port ${port}`)
    console.log(`📡 API Health: http://localhost:${port}/api/health`)
  })
}

startServer().catch((err) => {
  console.error('Failed to start server:', err)
  process.exit(1)
})

export default app
