import 'dotenv/config'
import { z } from 'zod'

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_ORIGIN: z.string().default('http://localhost:5173'),
  CLIENT_ORIGINS: z.string().optional(),
  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number().int().positive().default(3306),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string(),
  DB_NAME: z.string().min(1),
  JWT_SECRET: z.string().min(32),
})

const result = envSchema.safeParse(process.env)

if (!result.success) {
  const invalidVariables = result.error.issues
    .map((issue) => String(issue.path[0]))
    .filter((name, index, names) => names.indexOf(name) === index)
    .join(', ')

  throw new Error(`Missing or invalid environment variables: ${invalidVariables}`)
}

export const env = {
  ...result.data,
  CLIENT_ORIGINS: (result.data.CLIENT_ORIGINS ?? result.data.CLIENT_ORIGIN)
    .split(',')
    .map((origin) => origin.trim()),
}
