import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import { ResultSetHeader } from 'mysql2'
import bcrypt from 'bcryptjs'
import { pool } from '../config/db.js'
import { isUserRole } from '../types/auth.js'

function askHidden(prompt: string): Promise<string> {
  if (!stdin.isTTY) {
    return Promise.reject(new Error('Run this command in an interactive terminal.'))
  }

  return new Promise((resolve, reject) => {
    let value = ''
    const cleanup = () => {
      stdin.setRawMode(false)
      stdin.pause()
      stdin.removeListener('data', onData)
      stdout.write('\n')
    }

    const onData = (chunk: Buffer) => {
      for (const character of chunk.toString('utf8')) {
        if (character === '\u0003') {
          cleanup()
          reject(new Error('Password entry cancelled.'))
          return
        }

        if (character === '\r' || character === '\n') {
          cleanup()
          resolve(value)
          return
        }

        if (character === '\u007f' || character === '\b') {
          value = Array.from(value).slice(0, -1).join('')
          continue
        }

        if (character >= ' ') {
          value += character
        }
      }
    }

    stdout.write(prompt)
    stdin.setRawMode(true)
    stdin.resume()
    stdin.on('data', onData)
  })
}

async function createUser() {
  const prompt = createInterface({ input: stdin, output: stdout })
  let fullName = ''
  let email = ''
  let role = ''

  try {
    fullName = (await prompt.question('Full name (login name): ')).trim()
    email = (await prompt.question('Email: ')).trim()
    role = (await prompt.question('Role (admin, teacher, student): ')).trim()
  } finally {
    prompt.close()
  }

  if (!fullName || fullName.length > 120 || !email || email.length > 150 || !isUserRole(role)) {
    throw new Error('Provide a full name, email, and valid role.')
  }

  const password = await askHidden('Password (12-72 UTF-8 bytes): ')
  const passwordBytes = Buffer.byteLength(password, 'utf8')

  if (passwordBytes < 12 || passwordBytes > 72) {
    throw new Error('Password must be between 12 and 72 UTF-8 bytes.')
  }

  const passwordHash = await bcrypt.hash(password, 12)
  const [result] = await pool.execute<ResultSetHeader>(
    'INSERT INTO users (full_name, email, password_hash, role) VALUES (?, ?, ?, ?)',
    [fullName, email, passwordHash, role],
  )

  console.log(`Created ${role} account "${email}" with user ID ${result.insertId}.`)
}

void createUser()
  .catch((error: unknown) => {
    console.error('Could not create user:', error)
    process.exitCode = 1
  })
  .finally(() =>
    pool.end().catch((error: unknown) => {
      console.error('Could not close the MySQL pool:', error)
      process.exitCode = 1
    }),
  )
