import { Component, type ReactNode } from 'react'
import { Button, Row } from './kit'

declare global { interface Window { akademiqRepair?: () => Promise<void>; akademiqTell?: (t: string) => void } }

/** A mistake on one page shows this message instead of an empty screen. */
export class Guard extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  componentDidCatch(error: Error) { window.akademiqTell?.(`page: ${location.hash.split('/')[1] ?? ''} ${error.stack ?? error}`) }
  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return <main className="home"><div className="home-in"><h1>This page had a problem</h1><p>Your courses and handwriting are safe.</p>
      <Row><Button variant="primary" onClick={() => { location.hash = '/'; this.setState({ error: null }) }}>Back to the start page</Button><Button onClick={() => void window.akademiqRepair?.()}>Load the app again</Button></Row>
      <p className="fine">{error.message}</p></div></main>
  }
}
