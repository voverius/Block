import { useRef, useState, type ChangeEvent } from 'react'
import { savePicture } from '../data/session'
import type { Person } from '../lib/person'
import { smallPicture } from '../lib/picture'
import { Avatar } from './Avatar'
import { Menu, showToast } from './controls'
import { Camera, Trash2 } from './icons'

/** The avatar in Settings, which a tap changes: a picture is chosen, or removed again. */
export function PictureButton({
  person,
  onNameless,
}: {
  person: Person | null
  /** Asks for a name, without which a picture has nobody to belong to. */
  onNameless: () => void
}) {
  const btn = useRef<HTMLButtonElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const has = !!person?.picture
  const choose = () => file.current?.click()
  const save = async (picture: Blob | null) => {
    const refused = await savePicture(picture)
    if (refused) showToast({ text: refused, tone: 'error' })
  }
  const take = async (e: ChangeEvent<HTMLInputElement>) => {
    const chosen = e.target.files?.[0]
    // The same file can be chosen again.
    e.target.value = ''
    if (!chosen) return
    setBusy(true)
    const small = await smallPicture(chosen).catch(() => null)
    if (small) await save(small)
    else showToast({ text: 'This file cannot be read as a picture', tone: 'error' })
    setBusy(false)
  }
  const tap = () => {
    if (busy) return
    if (!person) onNameless()
    else if (has) setOpen(true)
    else choose()
  }
  const label = has ? 'Change picture' : 'Choose picture'
  return (
    <>
      <button
        ref={btn}
        type="button"
        className="st-picture"
        aria-label={label}
        title={label}
        aria-haspopup={has ? 'menu' : undefined}
        aria-expanded={has ? open : undefined}
        aria-busy={busy}
        onClick={tap}
      >
        <Avatar person={person} size={48} />
        <span className="st-picture-mark" aria-hidden>
          <Camera size={12} />
        </span>
      </button>
      <input ref={file} type="file" accept="image/*" hidden onChange={(e) => void take(e)} />
      {open && (
        <Menu
          label="Picture"
          anchor={btn}
          onClose={() => setOpen(false)}
          items={[
            { label: 'Choose picture', icon: <Camera size={16} />, onClick: choose },
            {
              label: 'Remove picture',
              icon: <Trash2 size={16} />,
              onClick: () => void save(null),
            },
          ]}
        />
      )}
    </>
  )
}
