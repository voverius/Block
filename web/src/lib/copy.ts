interface CopyEnv {
  clipboard?: { writeText(text: string): Promise<void> }
  /** Copies through a selected text field; true when the browser says it copied. */
  fallback: (text: string) => boolean
}

/** The old way, which also works on plain http where the Clipboard API is missing. */
function execCopy(text: string): boolean {
  const t = document.createElement('textarea')
  t.value = text
  t.setAttribute('readonly', '')
  t.style.position = 'fixed'
  t.style.opacity = '0'
  document.body.append(t)
  t.select()
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    t.remove()
  }
}

const browserEnv = (): CopyEnv => ({
  clipboard: typeof navigator === 'undefined' ? undefined : navigator.clipboard,
  fallback: execCopy,
})

/** Copies text: the Clipboard API, else the fallback. Resolves whether it worked. */
export async function copyText(text: string, env: CopyEnv = browserEnv()): Promise<boolean> {
  if (env.clipboard) {
    try {
      await env.clipboard.writeText(text)
      return true
    } catch {
      /* refused (permissions, not focused): try the old way */
    }
  }
  return env.fallback(text)
}
