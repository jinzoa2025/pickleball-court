/** Shrinks a picture on the phone before upload, so photos stay small: a 320 px square JPEG, cut from the middle. */
export async function squarePhoto(file: File, size = 320): Promise<string> {
  if (!/^image\//.test(file.type)) throw new Error('Pick a picture file.')
  if (file.size > 25 * 1024 * 1024) throw new Error('That picture is too big. Pick one under 25 MB.')
  const bmp = await createImageBitmap(file).catch(() => { throw new Error('This picture could not be opened. Try a JPEG or PNG.') })
  const side = Math.min(bmp.width, bmp.height)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  g.imageSmoothingQuality = 'high'
  g.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size)
  bmp.close()
  for (const q of [0.85, 0.72, 0.6]) {
    const url = canvas.toDataURL('image/jpeg', q)
    if (url.length < 260_000) return url
  }
  throw new Error('That picture is too detailed to upload. Try another one.')
}
