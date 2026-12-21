import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom'

import { AuthProvider, useAuth } from './hooks/useAuth'
import { ConversationsProvider } from './hooks/useConversations'
import { SettingsProvider } from './hooks/useSettings'
import { AppLayout } from './layouts/AppLayout'
import { AuthPage } from './pages/AuthPage'
import { ChatPage } from './pages/ChatPage'
import { DashboardPage } from './pages/DashboardPage'
import { DocumentDetailPage } from './pages/DocumentDetailPage'
import { DocumentsPage } from './pages/DocumentsPage'
import { EmailOtpPage } from './pages/EmailOtpPage'
import { KnowledgeGraphPage } from './pages/KnowledgeGraphPage'
import { PasswordResetPage } from './pages/PasswordResetPage'
import { ProfilePage } from './pages/ProfilePage'
import { SemanticSearchPage } from './pages/SemanticSearchPage'
import { SettingsPage } from './pages/SettingsPage'

function RequireAuth() {
  const { user, isLoading } = useAuth()
  if (isLoading) {
    return (
      <main
        role="status"
        className="flex min-h-dvh items-center justify-center text-sm text-slate-500"
      >
        Checking your session…
      </main>
    )
  }
  return user ? <Outlet /> : <Navigate to="/login" replace />
}

export default function App() {
  return (
    <SettingsProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="login" element={<AuthPage mode="login" />} />
            <Route path="signup" element={<AuthPage mode="signup" />} />
            <Route path="claim-legacy" element={<AuthPage mode="claim" />} />
            <Route
              path="verify-email"
              element={<EmailOtpPage purpose="verify_email" />}
            />
            <Route
              path="email-login"
              element={<EmailOtpPage purpose="passwordless_login" />}
            />
            <Route path="forgot-password" element={<PasswordResetPage />} />
            <Route element={<RequireAuth />}>
              <Route
                element={
                  <ConversationsProvider>
                    <AppLayout />
                  </ConversationsProvider>
                }
              >
                <Route index element={<Navigate to="/dashboard" replace />} />
                <Route path="dashboard" element={<DashboardPage />} />
                <Route path="chat/:conversationId?" element={<ChatPage />} />
                <Route path="search" element={<SemanticSearchPage />} />
                <Route path="documents" element={<DocumentsPage />} />
                <Route path="documents/:documentId" element={<DocumentDetailPage />} />
                <Route path="graph" element={<KnowledgeGraphPage />} />
                <Route path="profile" element={<ProfilePage />} />
                <Route path="settings" element={<SettingsPage />} />
              </Route>
            </Route>
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </SettingsProvider>
  )
}
