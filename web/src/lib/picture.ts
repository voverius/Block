/** The picture of a person: made small and square here, before anything leaves the device. */
import type { Person } from './person'

const SIDE = 256

/** Where the picture is; the hash makes each one an address of its own, which never changes. */
export const pictureUrl = (person: Person | null): string | null =>
  person?.picture ? `/api/people/${person.id}/picture?v=${person.picture}` : null

/** The largest square in the middle. */
export function squareOf(width: number, height: number) {
  const side = Math.min(width, height)
  return { x: (width - side) / 2, y: (height - side) / 2, side }
}

/**
 * The middle of a picture as a small square, drawn anew: nothing else of the file is kept, such as
 * where it was taken. Fails for a file that this browser cannot read as a picture.
 */
export async function smallPicture(file: Blob): Promise<Blob> {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIDE
  const to = canvas.getContext('2d')!
  // Under a transparent picture; JPEG would make it black.
  to.fillStyle = '#fff'
  to.fillRect(0, 0, SIDE, SIDE)
  to.imageSmoothingQuality = 'high'
  const { x, y, side } = squareOf(image.width, image.height)
  to.drawImage(image, x, y, side, side, 0, 0, SIDE, SIDE)
  image.close()
  const as = (type: string) => new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.85))
  // A browser that cannot write WebP gives a PNG instead.
  const webp = await as('image/webp')
  const small = webp?.type === 'image/webp' ? webp : await as('image/jpeg')
  if (!small) throw new Error('no picture')
  return small
}
