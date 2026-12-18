import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pool } from '../config/db.js'

async function applySchema() {
  const schema = await readFile(resolve(__dirname, '../config/schema.sql'), 'utf8')
  const statements = schema.split(';').map((statement) => statement.trim()).filter(Boolean)

  for (const statement of statements) {
    await pool.query(statement)
  }

  console.log('Authentication schema is ready.')
}

void applySchema()
  .catch((error: unknown) => {
    console.error('Could not apply the database schema:', error)
    process.exitCode = 1
  })
  .finally(() =>
    pool.end().catch((error: unknown) => {
      console.error('Could not close the MySQL pool:', error)
      process.exitCode = 1
    }),
  )
