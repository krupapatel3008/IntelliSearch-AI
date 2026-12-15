import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'

import { ConversationsProvider } from './hooks/useConversations'
import { SettingsProvider } from './hooks/useSettings'
import { AppLayout } from './layouts/AppLayout'
import { ChatPage } from './pages/ChatPage'
import { DashboardPage } from './pages/DashboardPage'
import { DocumentDetailPage } from './pages/DocumentDetailPage'
import { DocumentsPage } from './pages/DocumentsPage'
import { KnowledgeGraphPage } from './pages/KnowledgeGraphPage'
import { SemanticSearchPage } from './pages/SemanticSearchPage'
import { SettingsPage } from './pages/SettingsPage'

export default function App() {
  return (
    <SettingsProvider>
      <ConversationsProvider>
        <BrowserRouter>
          <Routes>
            <Route element={<AppLayout />}>
              <Route index element={<Navigate to="/dashboard" replace />} />
              <Route path="dashboard" element={<DashboardPage />} />
              <Route path="chat/:conversationId?" element={<ChatPage />} />
              <Route path="search" element={<SemanticSearchPage />} />
              <Route path="documents" element={<DocumentsPage />} />
              <Route path="documents/:documentId" element={<DocumentDetailPage />} />
              <Route path="graph" element={<KnowledgeGraphPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </ConversationsProvider>
    </SettingsProvider>
  )
}
