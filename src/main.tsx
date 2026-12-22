import { createRoot } from 'react-dom/client'
import '@fontsource-variable/familjen-grotesk'
import 'katex/dist/katex.min.css'
import './style.css'
import { App } from './ui/App'
import { listenForInstall } from './lib/install'
import { started } from './lib/update'
import { watchVersion } from './lib/version'
listenForInstall()
createRoot(document.getElementById('root')!).render(<App />)
started()
watchVersion()
