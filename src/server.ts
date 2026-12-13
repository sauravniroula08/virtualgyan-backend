import app from './app.js'
import { pool } from './config/db.js'
import { env } from './config/env.js'

async function startServer() {
  await pool.query('SELECT 1')

  const server = app.listen(env.PORT, () => {
    console.log(`Server running on http://localhost:${env.PORT}`)
  })

  const shutdown = (signal: string) => {
    console.log(`${signal} received; closing server.`)
    server.close((error) => {
      if (error) {
        console.error('Failed to close HTTP server:', error)
        process.exitCode = 1
      }

      void pool.end().catch((poolError: unknown) => {
        console.error('Failed to close MySQL pool:', poolError)
        process.exitCode = 1
      })
    })
  }

  process.once('SIGINT', () => shutdown('SIGINT'))
  process.once('SIGTERM', () => shutdown('SIGTERM'))
}

void startServer().catch((error: unknown) => {
  console.error('Failed to start backend:', error)
  process.exitCode = 1
})
