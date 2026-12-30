import { useRef, useState } from 'react'
import { Button, Menu } from './controls'
import { Plus } from './icons'

/** The Budget `+ Expense` button: a menu with Expense and Hardware build (design-r8 point 19). */
export function AddExpenseMenu({
  onExpense,
  onBuild,
}: {
  onExpense: () => void
  /** Absent where Hardware is not a category. */
  onBuild?: () => void
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        ref={ref}
        variant="primary"
        className="lv-newtask"
        aria-label={onBuild ? 'Add expense or hardware build' : 'Add expense'}
        icon={<Plus size={14} />}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <span>Expense</span>
      </Button>
      {open && (
        <Menu
          label="Add"
          anchor={ref}
          onClose={() => setOpen(false)}
          items={[
            { label: 'Expense', onClick: onExpense },
            ...(onBuild ? [{ label: 'Hardware build', onClick: onBuild }] : []),
          ]}
        />
      )}
    </>
  )
}
