import { Component } from 'react'

// If something in Klave breaks while it draws, say so and offer the way out, instead of an empty page.
export class Fallback extends Component {
  state = { broken: false }

  static getDerivedStateFromError() {
    return { broken: true }
  }

  render() {
    if (!this.state.broken) return this.props.children
    return (
      <main className="stage">
        <p className="broken" role="alert">
          Klave has stopped working. Your settings are kept.
          <button type="button" onClick={() => window.location.reload()}>Start it again</button>
        </p>
      </main>
    )
  }
}
