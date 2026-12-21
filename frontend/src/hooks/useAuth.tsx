import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'

import {
  claimLegacyData as claimLegacyDataRequest,
  completePasswordReset as completePasswordResetRequest,
  getCsrfToken,
  getCurrentUser,
  login as loginRequest,
  logout as logoutRequest,
  requestEmailOtp as requestEmailOtpRequest,
  register as registerRequest,
  setCsrfToken,
  updateProfile as updateProfileRequest,
  verifyEmailOtp as verifyEmailOtpRequest,
} from '../services/api'
import type {
  AuthSessionResponse,
  AuthUser,
  EmailOtpPurpose,
} from '../types/auth'

const LEGACY_TOKEN_STORAGE_KEY = 'intellisearch-access-token'
const AUTH_EXPIRED_EVENT = 'intellisearch:auth-expired'

interface AuthContextValue {
  user: AuthUser | null
  isLoading: boolean
  login: (username: string, password: string) => Promise<void>
  register: (
    username: string,
    password: string,
    email: string,
  ) => Promise<void>
  requestEmailOtp: (
    email: string,
    purpose: EmailOtpPurpose,
  ) => ReturnType<typeof requestEmailOtpRequest>
  verifyEmailOtp: (
    email: string,
    purpose: 'signup_verification' | 'verify_email' | 'passwordless_login',
    code: string,
  ) => Promise<void>
  completePasswordReset: (
    email: string,
    resetToken: string,
    password: string,
  ) => ReturnType<typeof completePasswordResetRequest>
  claimLegacyData: (
    username: string,
    password: string,
    email: string,
    claimSecret: string,
  ) => Promise<void>
  updateProfile: (username: string, email: string | null) => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

function saveAuth(response: AuthSessionResponse): AuthUser {
  setCsrfToken(response.csrf_token)
  return response.user
}

function clearAuth(): void {
  sessionStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY)
  setCsrfToken(null)
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    function expireSession() {
      clearAuth()
      setUser(null)
    }

    window.addEventListener(AUTH_EXPIRED_EVENT, expireSession)
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, expireSession)
  }, [])

  useEffect(() => {
    sessionStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY)
    let active = true
    getCurrentUser()
      .then(async (currentUser) => {
        const csrf = await getCsrfToken()
        if (active) {
          setCsrfToken(csrf)
          setUser(currentUser)
        }
      })
      .catch(() => {
        if (active) {
          clearAuth()
          setUser(null)
        }
      })
      .finally(() => {
        if (active) setIsLoading(false)
      })

    return () => {
      active = false
    }
  }, [])

  const completeAuth = useCallback((response: AuthSessionResponse) => {
    setUser(saveAuth(response))
  }, [])

  const login = useCallback(
    async (username: string, password: string) => {
      completeAuth(await loginRequest(username, password))
    },
    [completeAuth],
  )

  const register = useCallback(
    async (username: string, password: string, email: string) => {
      await registerRequest(username, password, email)
    },
    [],
  )

  const requestEmailOtp = useCallback(
    (email: string, purpose: EmailOtpPurpose) =>
      requestEmailOtpRequest(email, purpose),
    [],
  )

  const verifyEmailOtp = useCallback(
    async (
      email: string,
      purpose: 'signup_verification' | 'verify_email' | 'passwordless_login',
      code: string,
    ) => {
      completeAuth(await verifyEmailOtpRequest(email, purpose, code))
    },
    [completeAuth],
  )

  const completePasswordReset = useCallback(
    async (email: string, resetToken: string, password: string) => {
      const result = await completePasswordResetRequest(
        email,
        resetToken,
        password,
      )
      clearAuth()
      setUser(null)
      return result
    },
    [],
  )

  const claimLegacyData = useCallback(
    async (
      username: string,
      password: string,
      email: string,
      claimSecret: string,
    ) => {
      completeAuth(
        await claimLegacyDataRequest(username, password, email, claimSecret),
      )
    },
    [completeAuth],
  )

  const updateProfile = useCallback(
    async (username: string, email: string | null) => {
      setUser(await updateProfileRequest(username, email))
    },
    [],
  )

  const logout = useCallback(async () => {
    try {
      await logoutRequest()
    } finally {
      clearAuth()
      setUser(null)
    }
  }, [])

  const value = useMemo(
    () => ({
      user,
      isLoading,
      login,
      register,
      requestEmailOtp,
      verifyEmailOtp,
      completePasswordReset,
      claimLegacyData,
      updateProfile,
      logout,
    }),
    [
      user,
      isLoading,
      login,
      register,
      requestEmailOtp,
      verifyEmailOtp,
      completePasswordReset,
      claimLegacyData,
      updateProfile,
      logout,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider')
  }
  return context
}
