export type UserRole = 'admin' | 'teacher' | 'student'

export interface AuthenticatedUser {
  id: string
  username: string
  email: string | null
  role: UserRole
}

export function isUserRole(value: string): value is UserRole {
  return value === 'admin' || value === 'teacher' || value === 'student'
}
