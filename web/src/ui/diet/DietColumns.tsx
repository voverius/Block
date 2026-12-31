/** The page in two columns where there is room, one on narrower screens. */
import type { ReactNode } from 'react'
import './diet.css'

export function DietColumns({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <div className="dt-page">
      <div className="dt-col">{left}</div>
      <div className="dt-col">{right}</div>
    </div>
  )
}
