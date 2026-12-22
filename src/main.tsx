import './lib/theme'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/familjen-grotesk'
import 'katex/dist/katex.min.css'
import './style.css'
import { App } from './ui/App'
import { Guard } from './ui/Guard'
import { listenForInstall } from './lib/install'
import { started } from './lib/update'
import { watchVersion } from './lib/version'
listenForInstall()
createRoot(document.getElementById('root')!).render(<Guard><App /></Guard>)
started()
watchVersion()
