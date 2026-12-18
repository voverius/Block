function sha1(data: Uint8Array): Uint8Array {
  const words: number[] = []
  const bits = data.length * 8
  const padded = new Uint8Array((((data.length + 8) >> 6) + 1) << 6)
  padded.set(data)
  padded[data.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(padded.length - 8, Math.floor(bits / 2 ** 32))
  view.setUint32(padded.length - 4, bits >>> 0)
  let h0 = 0x67452301,
    h1 = 0xefcdab89,
    h2 = 0x98badcfe,
    h3 = 0x10325476,
    h4 = 0xc3d2e1f0
  const rol = (x: number, n: number) => (x << n) | (x >>> (32 - n))
  for (let i = 0; i < padded.length; i += 64) {
    for (let t = 0; t < 16; t++) words[t] = view.getUint32(i + t * 4)
    for (let t = 16; t < 80; t++) {
      words[t] = rol(words[t - 3]! ^ words[t - 8]! ^ words[t - 14]! ^ words[t - 16]!, 1)
    }
    let a = h0,
      b = h1,
      c = h2,
      d = h3,
      e = h4
    for (let t = 0; t < 80; t++) {
      const [f, k] =
        t < 20
          ? [(b & c) | (~b & d), 0x5a827999]
          : t < 40
            ? [b ^ c ^ d, 0x6ed9eba1]
            : t < 60
              ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc]
              : [b ^ c ^ d, 0xca62c1d6]
      const tmp = (rol(a, 5) + f! + e + k! + words[t]!) | 0
      e = d
      d = c
      c = rol(b, 30)
      b = a
      a = tmp
    }
    h0 = (h0 + a) | 0
    h1 = (h1 + b) | 0
    h2 = (h2 + c) | 0
    h3 = (h3 + d) | 0
    h4 = (h4 + e) | 0
  }
  const out = new Uint8Array(20)
  const ov = new DataView(out.buffer)
  ;[h0, h1, h2, h3, h4].forEach((h, i) => ov.setUint32(i * 4, h >>> 0))
  return out
}

/** Name-based UUID (RFC 4122 v5): the same series and date give the same id on every device. */
export function uuidv5(name: string, namespace: string): string {
  const ns = namespace.replace(/-/g, '')
  const nsBytes = Uint8Array.from({ length: 16 }, (_, i) =>
    parseInt(ns.slice(i * 2, i * 2 + 2), 16),
  )
  const nameBytes = new TextEncoder().encode(name)
  const input = new Uint8Array(16 + nameBytes.length)
  input.set(nsBytes)
  input.set(nameBytes, 16)
  const h = sha1(input).slice(0, 16)
  h[6] = (h[6]! & 0x0f) | 0x50
  h[8] = (h[8]! & 0x3f) | 0x80
  const x = Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`
}
