import {
  Check,
  FileText,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Network,
  Pencil,
  Plus,
  Search,
  SearchCode,
  Settings,
  Trash2,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'

import { useConversations } from '../hooks/useConversations'
import { useAuth } from '../hooks/useAuth'
import type { ConversationSummary } from '../types/chat'

const navItems = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/chat', label: 'Chat', icon: MessageSquare },
  { to: '/search', label: 'Semantic search', icon: SearchCode },
  { to: '/documents', label: 'Documents', icon: FileText },
  { to: '/graph', label: 'Knowledge graph', icon: Network },
  { to: '/settings', label: 'Settings', icon: Settings },
]

interface SidebarProps {
  isOpen: boolean
  isCollapsed?: boolean
  onClose: () => void
}

export function Sidebar({ isOpen, isCollapsed = false, onClose }: SidebarProps) {
  const {
    conversations,
    isLoading,
    error,
    refreshConversations,
    renameConversation,
    deleteConversation,
  } = useConversations()
  const navigate = useNavigate()
  const location = useLocation()
  const { user, logout } = useAuth()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftTitle, setDraftTitle] = useState('')
  const [savingId, setSavingId] = useState<string | null>(null)

  const recentConversations = conversations.filter(
    (conversation) => conversation.message_count > 0,
  )

  function startEditing(conversation: ConversationSummary) {
    setEditingId(conversation.id)
    setDraftTitle(conversation.title)
  }

  function cancelEditing() {
    setEditingId(null)
    setDraftTitle('')
  }

  async function saveTitle(conversation: ConversationSummary) {
    const title = draftTitle.trim()
    if (!title || title === conversation.title) {
      cancelEditing()
      return
    }
    setSavingId(conversation.id)
    try {
      await renameConversation(conversation.id, title)
      setEditingId(null)
      setDraftTitle('')
    } catch {
      // The provider stores the error message and it is shown in the list.
    } finally {
      setSavingId(null)
    }
  }

  async function handleDelete(id: string) {
    try {
      await deleteConversation(id)
      if (location.pathname === `/chat/${id}`) {
        navigate('/chat')
      }
    } catch {
      // The provider stores the error message and it is shown in the list.
    }
  }

  async function handleLogout() {
    let message: string | null = null
    try {
      await logout()
    } catch {
      message =
        'Signed out on this device, but the server could not revoke the session.'
    }
    navigate('/login', {
      replace: true,
      state: message ? { authMessage: message } : null,
    })
  }

  return (
    <aside
      className={`fixed inset-y-0 left-0 z-40 flex w-72 shrink-0 flex-col border-r border-slate-200 bg-white transition-[width,transform] duration-200 ease-out dark:border-slate-800 dark:bg-slate-900 lg:static lg:translate-x-0 ${
        isCollapsed ? 'lg:w-20' : 'lg:w-72'
      } ${
        isOpen ? 'translate-x-0' : '-translate-x-full'
      }`}
    >
      <div
        className={`flex items-center justify-between px-4 pb-2 pt-4 ${
          isCollapsed ? 'lg:justify-center' : ''
        }`}
      >
        <NavLink
          to="/dashboard"
          onClick={onClose}
          aria-label="IntelliSearch AI dashboard"
          title={isCollapsed ? 'IntelliSearch AI' : undefined}
          className="flex min-w-0 items-center gap-2.5"
        >
          <span className="flex size-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <Search className="size-4" />
          </span>
          <span
            className={`text-[15px] font-semibold tracking-tight ${
              isCollapsed ? 'lg:hidden' : ''
            }`}
          >
            IntelliSearch AI
          </span>
        </NavLink>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sidebar"
          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 lg:hidden"
        >
          <X className="size-5" />
        </button>
      </div>

      <div className={`px-3 pt-2 ${isCollapsed ? 'lg:px-2' : ''}`}>
        <NavLink
          to="/chat"
          onClick={onClose}
          aria-label="New chat"
          title={isCollapsed ? 'New chat' : undefined}
          className={`flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 ${
            isCollapsed ? 'lg:gap-0 lg:px-2' : ''
          }`}
        >
          <Plus className="size-4" />
          <span className={isCollapsed ? 'lg:hidden' : ''}>New chat</span>
        </NavLink>
      </div>

      <nav
        className={`mt-4 space-y-0.5 px-3 ${
          isCollapsed ? 'lg:px-2' : ''
        }`}
        aria-label="Main navigation"
      >
        {navItems.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            onClick={onClose}
            aria-label={label}
            title={isCollapsed ? label : undefined}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                isCollapsed ? 'lg:gap-0 lg:justify-center lg:px-2' : ''
              } ${
                isActive
                  ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-100'
              }`
            }
          >
            <Icon className="size-4" />
            <span className={isCollapsed ? 'lg:hidden' : ''}>{label}</span>
          </NavLink>
        ))}
      </nav>

      <div
        className={`mt-6 flex min-h-0 flex-1 flex-col px-3 ${
          isCollapsed ? 'lg:hidden' : ''
        }`}
      >
        <h2 className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
          Recent chats
        </h2>
        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pb-2">
          {isLoading ? (
            <p className="px-3 py-2 text-xs text-slate-400 dark:text-slate-500">
              Loading chats…
            </p>
          ) : error ? (
            <div className="px-3 py-2 text-xs text-red-600 dark:text-red-400">
              <p>{error}</p>
              <button
                type="button"
                onClick={() => void refreshConversations()}
                className="mt-1 font-medium underline underline-offset-2 hover:no-underline"
              >
                Retry
              </button>
            </div>
          ) : recentConversations.length === 0 ? (
            <p className="px-3 py-2 text-xs text-slate-400 dark:text-slate-500">
              No conversations yet. Start a new chat to see it here.
            </p>
          ) : (
            recentConversations.map((conversation) => {
              const isActive =
                location.pathname === `/chat/${conversation.id}`
              if (editingId === conversation.id) {
                return (
                  <form
                    key={conversation.id}
                    onSubmit={(event) => {
                      event.preventDefault()
                      void saveTitle(conversation)
                    }}
                    className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800"
                  >
                    <input
                      autoFocus
                      value={draftTitle}
                      onChange={(event) => setDraftTitle(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') cancelEditing()
                      }}
                      aria-label="Rename conversation"
                      maxLength={200}
                      disabled={savingId === conversation.id}
                      className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      aria-label="Save title"
                      disabled={savingId === conversation.id}
                      className="rounded-md p-1.5 text-emerald-600 hover:bg-emerald-50 disabled:opacity-50 dark:hover:bg-slate-700"
                    >
                      <Check className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={cancelEditing}
                      aria-label="Cancel rename"
                      disabled={savingId === conversation.id}
                      className="rounded-md p-1.5 text-slate-500 hover:bg-slate-200 disabled:opacity-50 dark:hover:bg-slate-700"
                    >
                      <X className="size-3.5" />
                    </button>
                  </form>
                )
              }
              return (
                <div key={conversation.id} className="group relative">
                  <NavLink
                    to={`/chat/${conversation.id}`}
                    onClick={onClose}
                    title={conversation.title}
                    className={`block truncate rounded-lg py-2 pl-3 pr-16 text-sm transition-colors ${
                      isActive
                        ? 'bg-slate-100 font-medium text-slate-900 dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-100'
                    }`}
                  >
                    {conversation.title}
                  </NavLink>
                  <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={() => startEditing(conversation)}
                      aria-label={`Rename conversation: ${conversation.title}`}
                      title="Rename conversation"
                      className="rounded-md p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                    >
                      <Pencil className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(conversation.id)}
                      aria-label={`Delete conversation: ${conversation.title}`}
                      title="Delete conversation"
                      className="rounded-md p-1.5 text-slate-400 hover:bg-slate-200 hover:text-red-600 dark:hover:bg-slate-700"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>

      <div
        className={`border-t border-slate-200 px-4 py-3 dark:border-slate-800 ${
          isCollapsed ? 'lg:px-2' : ''
        }`}
      >
        <div
          className={`mb-3 flex items-center justify-between gap-3 ${
            isCollapsed ? 'lg:mb-0 lg:flex-col lg:gap-1' : ''
          }`}
        >
          <span
            className={`truncate text-xs text-slate-600 dark:text-slate-400 ${
              isCollapsed ? 'lg:hidden' : ''
            }`}
          >
            Signed in as <strong>{user?.username}</strong>
          </span>
          <button
            type="button"
            onClick={() => void handleLogout()}
            aria-label="Sign out"
            title="Sign out"
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <LogOut className="size-4" />
          </button>
        </div>
      </div>
    </aside>
  )
}
