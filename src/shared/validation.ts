// Account field rules, shared by the UI (instant feedback) and the backend (the real check).

export interface AccountInput {
  fullName: string
  email: string
  username: string
  password: string
}

export type FieldErrors = Partial<Record<keyof AccountInput, string>>

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const USERNAME = /^[a-z0-9._-]{3,32}$/

export function validatePassword(password: string): string | null {
  if (password.length < 10) return 'Use at least 10 characters.'
  if (password.length > 128) return 'Use at most 128 characters.'
  const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length
  if (kinds < 3) return 'Mix at least 3 of: lowercase, uppercase, numbers, symbols.'
  if (/^(.)\1+$/.test(password)) return 'Do not repeat one character.'
  return null
}

export type ProfileInput = Omit<AccountInput, 'password'>

export function validateProfile(input: ProfileInput): FieldErrors {
  const errors: FieldErrors = {}
  const name = input.fullName.trim()
  if (name.length < 2 || name.length > 100) errors.fullName = 'Enter a full name (2–100 characters).'
  if (!EMAIL.test(input.email.trim()) || input.email.length > 254) errors.email = 'Enter a valid email address.'
  if (!USERNAME.test(input.username))
    errors.username = '3–32 characters: lowercase letters, numbers, dot, dash or underscore.'
  return errors
}

export function validateAccount(input: AccountInput): FieldErrors {
  const errors = validateProfile(input)
  const pw = validatePassword(input.password)
  if (pw) errors.password = pw
  if (!errors.password && input.password.toLowerCase().includes(input.username.toLowerCase()) && input.username)
    errors.password = 'The password must not contain the username.'
  return errors
}

export function normaliseAccount<T extends ProfileInput>(input: T): T {
  return {
    ...input,
    fullName: input.fullName.trim(),
    email: input.email.trim().toLowerCase(),
    username: input.username.trim().toLowerCase()
  }
}
