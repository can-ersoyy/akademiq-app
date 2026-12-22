import { createRoot } from 'react-dom/client'
import '@fontsource-variable/familjen-grotesk'
import 'katex/dist/katex.min.css'
import './style.css'
import { App } from './ui/App'
createRoot(document.getElementById('root')!).render(<App />)
