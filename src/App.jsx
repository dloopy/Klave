import { Klave } from './components/Klave'
import { BackLink } from './components/BackLink'
import { Analytics } from '@vercel/analytics/react'

export default function App() {
  return (
    <>
      <BackLink />
      <Klave />
      <Analytics />
    </>
  )
}
