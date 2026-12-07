import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import './index.css'
import { applyTheme, getSavedTheme } from './lib/theme.js'
import { applyGanttBarColor, getSavedGanttBarColor } from './lib/ganttBarColor.js'
import {
  bindNotificationActionsEarly,
  syncDesktopNotificationsPrefToBackend,
  syncStartLeadToBackend,
} from './lib/notifications.js'

// ミニ窓（src-tauri/src/mini.rs が `index.html#mini` で開く）。DB・store・通知には触れない。
const isMiniWindow = typeof window !== 'undefined' && window.location.hash === '#mini'

applyTheme(getSavedTheme())

if (isMiniWindow) {
  document.documentElement.classList.add('mini-route')
  import('./mini/MiniApp.jsx').then(({ default: MiniApp }) => {
    createRoot(document.getElementById('root')).render(
      <StrictMode>
        <MiniApp />
      </StrictMode>,
    )
  })
} else {
  applyGanttBarColor(getSavedGanttBarColor())
  bindNotificationActionsEarly()
  syncDesktopNotificationsPrefToBackend()
  syncStartLeadToBackend()

  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
