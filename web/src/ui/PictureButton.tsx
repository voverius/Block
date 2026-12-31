import { useRef, useState, type ChangeEvent } from 'react'
import { googlePicture } from '../data/auth'
import { savePicture } from '../data/session'
import type { Person } from '../lib/person'
import { smallPicture } from '../lib/picture'
import { Avatar } from './Avatar'
import { Menu, showToast } from './controls'
import { Camera, Trash2, UserRound } from './icons'

/** The avatar in Settings, which a tap changes: a picture is chosen, or removed again. */
export function PictureButton({
  person,
  google,
  onNameless,
}: {
  person: Person | null
  /** Whether the picture of a linked Google account can be fetched from here. */
  google: boolean
  /** Asks for a name, without which a picture has nobody to belong to. */
  onNameless: () => void
}) {
  const btn = useRef<HTMLButtonElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const has = !!person?.picture
  const menu = has || google
  const choose = () => file.current?.click()
  const save = async (picture: Blob | null) => {
    const refused = await savePicture(picture)
    if (refused) showToast({ text: refused, tone: 'error' })
  }
  const fromGoogle = async () => {
    setBusy(true)
    const refused = await googlePicture()
    if (refused) showToast({ text: refused, tone: 'error' })
    setBusy(false)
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
    else if (menu) setOpen(true)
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
        aria-haspopup={menu ? 'menu' : undefined}
        aria-expanded={menu ? open : undefined}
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
            ...(google
              ? [
                  {
                    label: 'Use Google picture',
                    icon: <UserRound size={16} />,
                    onClick: () => void fromGoogle(),
                  },
                ]
              : []),
            ...(has
              ? [
                  {
                    label: 'Remove picture',
                    icon: <Trash2 size={16} />,
                    onClick: () => void save(null),
                  },
                ]
              : []),
          ]}
        />
      )}
    </>
  )
}
