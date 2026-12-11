/** Rasterizes public/favicon.svg into the PNG icons a PWA needs. Run: bun run icons */
import sharp from 'sharp'

const svg = await Bun.file('public/favicon.svg').text()
const out = 'public/icons'

// square icons with the rounded background baked in
for (const size of [192, 512]) await sharp(Buffer.from(svg)).resize(size, size).png().toFile(`${out}/icon-${size}.png`)

// apple + maskable: full-bleed background, artwork inside the safe zone
const fullBleed = svg.replace('rx="112"', 'rx="0"')
await sharp(Buffer.from(fullBleed)).resize(180, 180).png().toFile(`${out}/apple-touch-icon.png`)
const inner = await sharp(Buffer.from(fullBleed)).resize(410, 410).png().toBuffer()
await sharp({ create: { width: 512, height: 512, channels: 4, background: '#0a0a0b' } })
  .composite([{ input: inner, gravity: 'center' }])
  .png()
  .toFile(`${out}/maskable-512.png`)

// Android status-bar badge: white silhouette on transparent
const badge = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <path d="M256 120c-56 0-94 42-94 96v62l-28 40h244l-28-40v-62c0-54-38-96-94-96z" fill="#fff"/>
  <path d="M218 340a38 38 0 0 0 76 0z" fill="#fff"/></svg>`
await sharp(Buffer.from(badge)).resize(96, 96).png().toFile(`${out}/badge-96.png`)
console.log('icons written to', out)
