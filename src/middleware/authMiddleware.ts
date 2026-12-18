import type { RequestHandler } from 'express'
import { RowDataPacket } from 'mysql2'
import jwt, { JsonWebTokenError, TokenExpiredError } from 'jsonwebtoken'
import { pool } from '../config/db.js'
import { env } from '../config/env.js'
import { isUserRole, type UserRole } from '../types/auth.js'

export const ACCESS_TOKEN_COOKIE = 'vg_access_token'

interface AuthUserRow extends RowDataPacket {
  id: string
  username: string
  email: string | null
  role: string
  is_active: number | boolean
}

export const requireAuth: RequestHandler = async (req, res, next) => {
  const authorization = req.get('authorization')
  const bearerToken = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]
  const cookieToken = req.cookies?.[ACCESS_TOKEN_COOKIE]
  const token = bearerToken ?? cookieToken

  if (!token) {
    res.status(401).json({ error: 'Authentication required.' })
    return
  }

  let decoded: string | jwt.JwtPayload

  try {
    decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] })
  } catch (error) {
    if (error instanceof TokenExpiredError || error instanceof JsonWebTokenError) {
      res.status(401).json({ error: 'Invalid or expired authentication.' })
      return
    }

    next(error)
    return
  }

  if (typeof decoded === 'string' || typeof decoded.sub !== 'string') {
    res.status(401).json({ error: 'Invalid or expired authentication.' })
    return
  }

  const [users] = await pool.execute<AuthUserRow[]>(
    'SELECT user_id AS id, full_name AS username, email, role, is_active FROM users WHERE user_id = ? LIMIT 1',
    [decoded.sub],
  )
  const user = users[0]

  if (!user || !user.is_active || !isUserRole(user.role)) {
    res.status(401).json({ error: 'Invalid or expired authentication.' })
    return
  }

  req.user = {
    id: String(user.id),
    username: user.username,
    email: user.email,
    role: user.role,
  }
  next()
}

export function requireRole(...allowedRoles: UserRole[]): RequestHandler {
  return (req, res, next) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' })
      return
    }

    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({ error: 'You do not have permission to access this resource.' })
      return
    }

    next()
  }
}
