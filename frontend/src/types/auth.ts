export interface AuthUser {
  id: number
  username: string
  email: string | null
  email_verified: boolean
  created_at: string
}

export interface AuthSessionResponse {
  csrf_token: string
  expires_at: string
  user: AuthUser
}

export type EmailOtpPurpose =
  | 'signup_verification'
  | 'verify_email'
  | 'passwordless_login'
  | 'password_reset'

export interface EmailOtpRequestResponse {
  message: string
  cooldown_seconds: number
  expires_in_seconds: number
}

export interface PasswordResetVerificationResponse {
  reset_token: string
  expires_at: string
}
