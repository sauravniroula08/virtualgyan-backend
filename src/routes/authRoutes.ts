import { Router } from 'express'
import type { CookieOptions, RequestHandler } from 'express'
import { rateLimit } from 'express-rate-limit'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { z } from 'zod'
import { pool } from '../config/db.js'
import { env } from '../config/env.js'
import { ACCESS_TOKEN_COOKIE, requireAuth } from '../middleware/authMiddleware.js'
import { isUserRole, type AuthenticatedUser } from '../types/auth.js'
import { RowDataPacket } from 'mysql2'

interface LoginUserRow extends RowDataPacket {
  id: string
  username: string
  email: string | null
  password_hash: string
  role: string
  is_active: number | boolean
}

const loginSchema = z.object({
  username: z.string().trim().min(1).max(254).optional(),
  email: z.string().trim().email().max(254).optional(),
  password: z.string().min(1).max(128),
  remember: z.boolean().default(false),
  portal: z.enum(['admin', 'student']).optional(),
}).refine((credentials) => credentials.username || credentials.email)

const cookieOptions: Pick<CookieOptions, 'httpOnly' | 'secure' | 'sameSite' | 'path'> = {
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
  path: '/api',
}
const legacyCookieOptions = { ...cookieOptions, path: '/api/auth' }

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many sign-in attempts. Please try again later.' },
})

const loginHandler: RequestHandler = async (req, res) => {
  const parsed = loginSchema.safeParse(req.body)

  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid username/email and password.' })
    return
  }

  const { username, email, password, remember, portal } = parsed.data
  const identifier = email ?? username ?? ''

  if (Buffer.byteLength(password, 'utf8') > 72) {
    res.status(400).json({ error: 'Password is too long.' })
    return
  }

  const [users] = await pool.execute<LoginUserRow[]>(
    `SELECT user_id AS id, full_name AS username, email, password_hash, role, is_active
     FROM users
     WHERE full_name = ? OR email = ?
     LIMIT 1`,
    [identifier, identifier],
  )
  const user = users[0]

  if (
    !user ||
    !user.is_active ||
    !isUserRole(user.role) ||
    (portal === 'admin' && user.role !== 'admin') ||
    (portal === 'student' && user.role !== 'student') ||
    !(await bcrypt.compare(password, user.password_hash))
  ) {
    res.status(401).json({ error: 'Invalid username/email or password.' })
    return
  }

  const sessionSeconds = remember ? 30 * 24 * 60 * 60 : 60 * 60
  const token = jwt.sign({ role: user.role }, env.JWT_SECRET, {
    algorithm: 'HS256',
    subject: String(user.id),
    expiresIn: sessionSeconds,
  })

  const publicUser: AuthenticatedUser = {
    id: String(user.id),
    username: user.username,
    email: user.email,
    role: user.role,
  }

  res.clearCookie(ACCESS_TOKEN_COOKIE, legacyCookieOptions)
  res.cookie(ACCESS_TOKEN_COOKIE, token, {
    ...cookieOptions,
    maxAge: sessionSeconds * 1000,
  })
  res.status(200).json({ user: publicUser })
}

const logoutHandler: RequestHandler = (_req, res) => {
  res.clearCookie(ACCESS_TOKEN_COOKIE, cookieOptions)
  res.clearCookie(ACCESS_TOKEN_COOKIE, legacyCookieOptions)
  res.status(200).json({ message: 'Signed out.' })
}

const currentUserHandler: RequestHandler = (req, res) => {
  res.status(200).json({ user: req.user })
}

const router = Router()

router.post('/login', loginLimiter, loginHandler)
router.post('/logout', logoutHandler)
router.get('/me', requireAuth, currentUserHandler)

export default router
