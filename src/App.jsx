import { useCallback, useEffect, useRef, useState } from 'react'
import { check } from '@tauri-apps/plugin-updater'
import { ask } from '@tauri-apps/plugin-dialog'
import { relaunch } from '@tauri-apps/plugin-process'
import { Bell, FlaskConical, History, Inbox as InboxIcon, MessageCircleQuestion } from 'lucide-react'
import { todayStr } from './lib/date.js'
import { filterVisibleInboxTasks } from './lib/wbs.js'
import { listenOpenTask } from './lib/notifications.js'
import { StoreProvider, useStore, useHiddenProjectIds } from './store/StoreContext.jsx'
import UndoToast from './components/UndoToast.jsx'
import SettingsModal from './components/SettingsModal.jsx'
import MasterModal from './components/MasterModal.jsx'
import NotificationBox, { useNotificationInbox } from './components/NotificationBox.jsx'
import AppSidebar, { SidebarMenuButton } from './components/sidebar/AppSidebar.jsx'
import Today from './screens/Today.jsx'
import Calendar from './screens/Calendar.jsx'
import Log from './screens/Log.jsx'
import Inbox from './screens/Inbox.jsx'
import Wbs from './screens/Wbs.jsx'
import AiLab from './screens/AiLab.jsx'
import AiChat from './screens/AiChat.jsx'
import CommandPalette from './components/CommandPalette.jsx'
import BulkAddDialog from './components/BulkAddDialog.jsx'
import { useAppCommands } from './lib/appCommands.js'
import { useMiniBridge } from './hooks/useMiniBridge.js'

function useMediaQuery(query) {
  const [match, setMatch] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(query).matches,
  )
  useEffect(() => {
    const m = window.matchMedia(query)
    const on = () => setMatch(m.matches)
    m.addEventListener('change', on)
    on()
    return () => m.removeEventListener('change', on)
  }, [query])
  return match
}

export default function App() {
  return (
    <StoreProvider>
      <Shell />
    </StoreProvider>
  )
}

export async function revealMainWindow() {
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    const w = getCurrentWindow()
    await w.unminimize()
    await w.show()
    await w.setFocus()
    try {
      await w.setAlwaysOnTop(true)
      await w.setAlwaysOnTop(false)
    } catch {
      /* optional permission */
    }
  } catch {
    // browser / non-tauri
  }
}

/**
 * タスクを表示中レイアウトで開く（通知クリック・Ctrl+K・ミニ窓で共用）。
 * WBS 階層のタスクは WBS、日付なしは Inbox、それ以外はコンソールのその日へ。
 */
function routeToTask(task, { setView, onRoute, setCalDate, setFocus }) {
  if (!task) {
    setView('console')
    onRoute('missing')
    setFocus(null)
    return
  }
  if (task.parent_id || task.project_id) {
    setView('wbs')
    onRoute('wbs')
    setFocus(task.id)
    return
  }
  setView('console')
  if (!task.scheduled_date) {
    onRoute('inbox')
  } else {
    onRoute('console')
    setCalDate?.(task.scheduled_date)
  }
  setFocus(task.id)
}

function useReminderDeepLink({ setView, onRoute, setCalDate, setFocus }) {
  const { state } = useStore()
  const tasksRef = useRef(state.tasks)
  tasksRef.current = state.tasks

  useEffect(() => {
    let unlisten
    listenOpenTask(async (taskId) => {
      await revealMainWindow()
      const task = tasksRef.current.find((t) => t.id === taskId)
      routeToTask(task, { setView, onRoute, setCalDate, setFocus })
    }, revealMainWindow).then((fn) => { unlisten = fn })
    return () => unlisten?.()
  }, [setView, onRoute, setCalDate, setFocus])
}

/**
 * Shell から各レイアウトの画面遷移を呼べるように navRef に登録する。
 * nav = { navigate(id), openTask(task) }
 */
function useRegisterNav(navRef, { onNavigate, setView, onRoute, setCalDate, setFocus, projectFilter, setProjectFilter }) {
  const latest = useRef(null)
  latest.current = { onNavigate, setView, onRoute, setCalDate, setFocus, projectFilter, setProjectFilter }
  useEffect(() => {
    navRef.current = {
      navigate: (id) => latest.current.onNavigate(id),
      openTask: (task) => {
        const cur = latest.current
        // 絞り込み中のプロジェクト外なら「すべて」に戻す（でないと WBS/Today で行が見えない）
        if (task && cur.projectFilter !== 'all' && (task.project_id ?? null) !== cur.projectFilter) {
          cur.setProjectFilter('all')
        }
        routeToTask(task, cur)
      },
    }
    return () => {
      navRef.current = null
    }
  }, [navRef])
}

function Shell() {
  useEffect(() => {
    check().then(async (update) => {
      if (!update) return
      const yes = await ask(`バージョン ${update.version} が利用可能です。今すぐ更新しますか？`, {
        title: 'アップデート',
        kind: 'info',
      })
      if (yes) {
        await update.downloadAndInstall()
        await relaunch()
      }
    }).catch((e) => console.error('[updater]', e))
  }, [])

  // Laptop-first: at >=1024px show Today + Calendar side by side in one screen.
  const wide = useMediaQuery('(min-width: 1024px)')
  // view / projectFilter live here so they survive the Dashboard <-> Tabbed remount on resize.
  const [view, setView] = useState('console') // 'console' | 'wbs'
  const [projectFilter, setProjectFilter] = useState('all')
  const notifications = useNotificationInbox()
  const navRef = useRef(null)
  const { state } = useStore()
  const hiddenIds = useHiddenProjectIds()
  const tasksRef = useRef(state.tasks)
  tasksRef.current = state.tasks
  const [palette, setPalette] = useState(null) // null | { query }
  const [bulkAdd, setBulkAdd] = useState(null) // null | { text, date, projectId }

  // Ctrl/⌘+K: どこにフォーカスがあってもパレットを開閉
  useEffect(() => {
    function onKey(e) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        e.stopPropagation()
        setPalette((cur) => (cur ? null : { query: '' }))
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [])

  const openTaskById = useCallback((taskId) => {
    const task = tasksRef.current.find((t) => t.id === taskId)
    navRef.current?.openTask(task)
  }, [])

  useAppCommands({
    'palette:open': (p) => setPalette({ query: p?.query ?? '' }),
    'task:open': (p) => openTaskById(p?.taskId),
    nav: (p) => p?.id && navRef.current?.navigate(p.id),
    'bulk:open': (p) =>
      setBulkAdd({ text: p?.text ?? '', date: p?.date ?? null, projectId: p?.projectId ?? null, onAdded: p?.onAdded ?? null }),
  })

  useMiniBridge({
    openTaskById: async (taskId) => {
      await revealMainWindow()
      if (taskId) openTaskById(taskId)
    },
  })

  const shared = { view, setView, projectFilter, setProjectFilter, notifications, navRef }
  return (
    <>
      {wide ? <Dashboard {...shared} /> : <Tabbed {...shared} />}
      {palette && (
        <CommandPalette
          initialQuery={palette.query}
          onClose={() => setPalette(null)}
          nav={{
            navigate: (id) => navRef.current?.navigate(id),
            openTask: (task) => navRef.current?.openTask(task),
          }}
        />
      )}
      {bulkAdd && (
        <BulkAddDialog
          initialText={bulkAdd.text}
          defaultDate={bulkAdd.date}
          defaultProjectId={bulkAdd.projectId}
          onAdded={bulkAdd.onAdded}
          onClose={() => setBulkAdd(null)}
        />
      )}
    </>
  )
}

// ---- laptop: two-pane console ------------------------------------------

function Dashboard({ view, setView, projectFilter, setProjectFilter, notifications, navRef }) {
  const { state } = useStore()
  const [overlay, setOverlay] = useState(null) // 'inbox' | 'log' | 'notifications' | 'settings' | 'master' | 'ailab' | 'aichat' | null
  const [calDate, setCalDate] = useState(todayStr)
  const [focusTaskId, setFocusTaskId] = useState(null)
  const [focusNonce, setFocusNonce] = useState(0)
  const [calResetKey, setCalResetKey] = useState(0)
  const [split, setSplit] = useState(() => {
    const s = localStorage.getItem('taskmanager.split')
    return s ? parseFloat(s) : 57.5
  })
  const dashRef = useRef(null)
  const hiddenIds = useHiddenProjectIds()
  const inboxCount = filterVisibleInboxTasks(state.tasks, { hiddenIds, projectFilter }).length
  const close = () => setOverlay(null)
  const setFocus = useCallback((id) => {
    setFocusTaskId(id)
    if (id) setFocusNonce((n) => n + 1)
  }, [])
  const onRoute = useCallback((kind) => {
    if (kind === 'inbox') setOverlay('inbox')
    else setOverlay(null)
  }, [])
  useReminderDeepLink({ setView, onRoute, setCalDate, setFocus })

  const activeId =
    overlay === 'inbox' || overlay === 'log' || overlay === 'notifications' || overlay === 'master' || overlay === 'settings' || overlay === 'ailab'
      ? overlay
      : view === 'wbs'
        ? 'wbs'
        : 'console'

  function onNavigate(id) {
    if (id === 'console' || id === 'today' || id === 'calendar') {
      setView('console')
      setOverlay(null)
      return
    }
    if (id === 'wbs') {
      setView('wbs')
      setOverlay(null)
      return
    }
    if (id === 'inbox' || id === 'log' || id === 'notifications' || id === 'master' || id === 'settings' || id === 'ailab' || id === 'aichat') {
      if (id === 'notifications') notifications.reload()
      setOverlay(id)
    }
  }

  useRegisterNav(navRef, { onNavigate, setView, onRoute, setCalDate, setFocus, projectFilter, setProjectFilter })

  function startResize(e) {
    e.preventDefault()
    const rect = dashRef.current.getBoundingClientRect()
    document.documentElement.style.cursor = 'col-resize'
    document.documentElement.style.userSelect = 'none'
    let last = split

    function onMove(ev) {
      const pct = Math.min(Math.max(((ev.clientX - rect.left) / rect.width) * 100, 25), 72)
      last = pct
      setSplit(pct)
    }
    function onUp() {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      document.documentElement.style.cursor = ''
      document.documentElement.style.userSelect = ''
      localStorage.setItem('taskmanager.split', last)
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }

  return (
    <div className="shell shell-wide">
      <AppSidebar
        mode="desktop"
        activeId={activeId}
        badges={{ inbox: inboxCount, notifications: notifications.items.length }}
        onNavigate={onNavigate}
        projectFilter={projectFilter}
        onProjectChange={setProjectFilter}
      />

      <div className="shell-main">
        {view === 'wbs' ? (
          <div className="dashboard dashboard-full">
            <section className="pane pane-wbs">
              <Wbs projectFilter={projectFilter} focusTaskId={focusTaskId} focusNonce={focusNonce} />
            </section>
          </div>
        ) : (
          <div className="dashboard" ref={dashRef} style={{ gap: 0 }}>
            <section className="pane pane-today" style={{ flex: `0 0 calc(${split}% - 4px)` }}>
              <div className="pane-scroll">
                <Today
                  calendarDate={calDate}
                  onResetCalDate={() => {
                    setCalDate(todayStr())
                    setCalResetKey((k) => k + 1)
                  }}
                  projectFilter={projectFilter}
                  onOpenLog={() => setOverlay('log')}
                  focusTaskId={focusTaskId}
                  focusNonce={focusNonce}
                />
              </div>
            </section>
            <div className="resize-handle" onMouseDown={startResize} />
            <section className="pane pane-cal" style={{ flex: '1 1 0', minWidth: '300px' }}>
              <div className="pane-scroll">
                <Calendar selected={calDate} onSelect={setCalDate} resetKey={calResetKey} projectFilter={projectFilter} focusTaskId={focusTaskId} focusNonce={focusNonce} />
              </div>
            </section>
          </div>
        )}
      </div>

      {overlay === 'inbox' && (
        <SlideOver title="Inbox" icon={InboxIcon} onClose={close}>
          <Inbox embedded projectFilter={projectFilter} focusTaskId={focusTaskId} focusNonce={focusNonce} />
        </SlideOver>
      )}
      {overlay === 'log' && (
        <SlideOver title="Log" icon={History} size={660} onClose={close}>
          <Log embedded />
        </SlideOver>
      )}
      {overlay === 'notifications' && (
        <SlideOver title="通知" icon={Bell} size={420} onClose={close}>
          <NotificationBox
            embedded
            items={notifications.items}
            onClearAll={notifications.clearAll}
            onOpen={close}
          />
        </SlideOver>
      )}
      {overlay === 'ailab' && (
        <SlideOver title="AI ラボ" icon={FlaskConical} size={1100} onClose={close}>
          <AiLab />
        </SlideOver>
      )}
      {overlay === 'aichat' && (
        <SlideOver title="タスクに質問" icon={MessageCircleQuestion} size={640} onClose={close}>
          <AiChat />
        </SlideOver>
      )}
      {overlay === 'master' && <MasterModal onClose={close} />}
      {overlay === 'settings' && <SettingsModal onClose={close} />}

      <UndoToast />
    </div>
  )
}

function SlideOver({ title, icon: Icon, size = 440, onClose, children }) {
  useEffect(() => {
    function onKey(e) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="slideover-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="slideover" style={{ width: size }} role="dialog" aria-label={title}>
        <div className="slideover-head">
          {Icon && (
            <span className="slideover-head-icon" aria-hidden>
              <Icon size={16} strokeWidth={2} />
            </span>
          )}
          <span className="slideover-title">{title}</span>
          <button className="close-x" onClick={onClose} aria-label="閉じる" title="閉じる (Esc)">
            ×
          </button>
        </div>
        <div className="slideover-body">{children}</div>
      </aside>
    </div>
  )
}

// ---- tablet / phone: tabbed --------------------------------------------

function Tabbed({ view, setView, projectFilter, setProjectFilter, notifications, navRef }) {
  const { state } = useStore()
  const [tab, setTab] = useState('today')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [masterOpen, setMasterOpen] = useState(false)
  const [aiLabOpen, setAiLabOpen] = useState(false)
  const [aiChatOpen, setAiChatOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [calDate, setCalDate] = useState(todayStr)
  const [focusTaskId, setFocusTaskId] = useState(null)
  const [focusNonce, setFocusNonce] = useState(0)
  const [calResetKey, setCalResetKey] = useState(0)
  const setFocus = useCallback((id) => {
    setFocusTaskId(id)
    if (id) setFocusNonce((n) => n + 1)
  }, [])
  const onRoute = useCallback((kind) => {
    setSettingsOpen(false)
    setMasterOpen(false)
    if (kind === 'inbox') setTab('inbox')
    else if (kind === 'console' || kind === 'missing') setTab('today')
  }, [])
  useReminderDeepLink({ setView, onRoute, setCalDate, setFocus })
  const hiddenIds = useHiddenProjectIds()
  const inboxCount = filterVisibleInboxTasks(state.tasks, { hiddenIds, projectFilter }).length

  const activeId = settingsOpen
    ? 'settings'
    : masterOpen
      ? 'master'
      : view === 'wbs'
        ? 'wbs'
        : tab

  function onNavigate(id) {
    if (id === 'today' || id === 'calendar' || id === 'log' || id === 'inbox' || id === 'notifications') {
      setView('console')
      setTab(id)
      setSettingsOpen(false)
      setMasterOpen(false)
      if (id === 'notifications') notifications.reload()
      return
    }
    if (id === 'wbs') {
      setView('wbs')
      setSettingsOpen(false)
      setMasterOpen(false)
      return
    }
    if (id === 'ailab') {
      setAiLabOpen(true)
      setSettingsOpen(false)
      setMasterOpen(false)
      return
    }
    if (id === 'aichat') {
      setAiChatOpen(true)
      setSettingsOpen(false)
      setMasterOpen(false)
      return
    }
    if (id === 'master') {
      setMasterOpen(true)
      setSettingsOpen(false)
      return
    }
    if (id === 'settings') {
      setSettingsOpen(true)
      setMasterOpen(false)
    }
  }

  useRegisterNav(navRef, { onNavigate, setView, onRoute, setCalDate, setFocus, projectFilter, setProjectFilter })

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-inner">
          <SidebarMenuButton open={menuOpen} onOpenChange={setMenuOpen} />
          <span className="topbar-brand">タスク管理</span>
        </div>
      </header>

      <AppSidebar
        mode="mobile"
        activeId={activeId}
        badges={{ inbox: inboxCount, notifications: notifications.items.length }}
        onNavigate={onNavigate}
        projectFilter={projectFilter}
        onProjectChange={setProjectFilter}
        mobileOpen={menuOpen}
        onMobileOpenChange={setMenuOpen}
      />

      <main className="app-body app-body--drawer">
        {view === 'wbs' ? (
          <Wbs projectFilter={projectFilter} focusTaskId={focusTaskId} focusNonce={focusNonce} />
        ) : (
          <>
            {tab === 'today' && (
              <>
                <Today
                  calendarDate={calDate}
                  onResetCalDate={() => {
                    setCalDate(todayStr())
                    setCalResetKey((k) => k + 1)
                  }}
                  projectFilter={projectFilter}
                  onOpenLog={() => {
                    setView('console')
                    setTab('log')
                  }}
                  focusTaskId={focusTaskId}
                  focusNonce={focusNonce}
                />
                <div className="stacked-cal-divider">Calendar</div>
                <Calendar
                  selected={calDate}
                  onSelect={setCalDate}
                  resetKey={calResetKey}
                  projectFilter={projectFilter}
                  focusTaskId={focusTaskId}
                  focusNonce={focusNonce}
                />
              </>
            )}
            {tab === 'calendar' && (
              <Calendar
                selected={calDate}
                onSelect={setCalDate}
                resetKey={calResetKey}
                projectFilter={projectFilter}
                focusTaskId={focusTaskId}
                focusNonce={focusNonce}
              />
            )}
            {tab === 'log' && <Log />}
            {tab === 'inbox' && <Inbox projectFilter={projectFilter} focusTaskId={focusTaskId} focusNonce={focusNonce} />}
            {tab === 'notifications' && (
              <NotificationBox
                items={notifications.items}
                onClearAll={notifications.clearAll}
                onOpen={() => setTab('today')}
              />
            )}
          </>
        )}
      </main>

      <UndoToast />
      {masterOpen && <MasterModal onClose={() => setMasterOpen(false)} />}
      {aiLabOpen && (
        <SlideOver title="AI ラボ" icon={FlaskConical} size={1100} onClose={() => setAiLabOpen(false)}>
          <AiLab />
        </SlideOver>
      )}
      {aiChatOpen && (
        <SlideOver title="タスクに質問" icon={MessageCircleQuestion} size={640} onClose={() => setAiChatOpen(false)}>
          <AiChat />
        </SlideOver>
      )}
      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
    </div>
  )
}
