import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/manrope'
import './index.css'
import './styles/workflows.css'
import './styles/cinematic.css'
import App from './App.tsx'
import { LCUConnectionProvider } from './context/LCUProvider'
import { LocaleProvider } from './context/locale'
import { registerServiceWorker } from './lib/pwa'

registerServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LocaleProvider>
      <LCUConnectionProvider>
        <App />
      </LCUConnectionProvider>
    </LocaleProvider>
  </StrictMode>,
)

