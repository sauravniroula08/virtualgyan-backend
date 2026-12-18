import mysql from 'mysql2/promise'
import type { RowDataPacket } from 'mysql2'
import { env } from './env.js'

interface DatabaseRow extends RowDataPacket {
  db: string | null
}

export const pool = mysql.createPool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  charset: 'utf8mb4',
  supportBigNumbers: true,
  bigNumberStrings: true,
})

export async function testDbConnection(): Promise<string> {
  const connection = await pool.getConnection()

  try {
    await connection.ping()
    const [rows] = await connection.query<DatabaseRow[]>('SELECT DATABASE() AS db')
    const database = rows[0]?.db

    if (!database) {
      throw new Error('MySQL connected, but no database is selected.')
    }

    if (database !== env.DB_NAME) {
      throw new Error(
        `Connected to unexpected database "${database}" instead of "${env.DB_NAME}".`,
      )
    }

    console.info(`MySQL connection verified: database "${database}" is ready.`)
    return database
  } finally {
    connection.release()
  }
}
