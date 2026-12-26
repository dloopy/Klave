import { useEffect, useState } from 'react'

// A value once it has stopped changing for `ms`.
export function useSettled(value, ms) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return settled
}
