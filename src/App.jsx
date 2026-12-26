import { Klave } from './components/Klave'
import { BackLink } from './components/BackLink'
import { Fallback } from './components/Fallback'
import { Analytics } from '@vercel/analytics/react'

export default function App() {
  return (
    <>
      <BackLink />
      <Fallback>
        <Klave />
      </Fallback>
      <Analytics />
    </>
  )
}
