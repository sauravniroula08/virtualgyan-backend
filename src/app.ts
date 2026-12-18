import express, { type ErrorRequestHandler } from 'express'
import cors from 'cors'
import helmet from 'helmet'
import cookieParser from 'cookie-parser'
import { env } from './config/env.js'
import { testDbConnection } from './config/db.js'
import adminRoutes from './routes/adminRoutes.js'
import authRoutes from './routes/authRoutes.js'

const app = express()

app.use(helmet())
app.use(
  cors({
    origin: env.CLIENT_ORIGINS,
    credentials: true,
  }),
)
const allowedOrigins = new Set(env.CLIENT_ORIGINS)
app.use((req, res, next) => {
  const origin = req.get('origin')

  if (origin && !allowedOrigins.has(origin)) {
    res.status(403).json({ error: 'Origin not allowed.' })
    return
  }

  next()
})
app.use(express.json({ limit: '10kb' }))
app.use(cookieParser())

app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' })
})

app.get('/api/health', async (_req, res) => {
  try {
    const database = await testDbConnection()
    res.status(200).json({ status: 'ok', database })
  } catch (error) {
    console.error('Database health check failed:', error)
    res.status(500).json({
      status: 'error',
      message: 'Database connection failed',
    })
  }
})

app.use('/api/auth', authRoutes)
app.use('/api/admin', adminRoutes)

const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) {
    next(error)
    return
  }

  console.error('Unhandled API error:', error)
  res.status(500).json({ error: 'An unexpected server error occurred.' })
}

app.use(errorHandler)

export default app
