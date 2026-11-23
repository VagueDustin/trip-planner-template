// Render the PNG app icons from public/icon.svg. Run: node scripts/make-icons.mjs
import sharp from 'sharp'

const svg = 'public/icon.svg'
const sizes = { 'icon-192.png': 192, 'icon-512.png': 512, 'apple-touch-icon.png': 180 }
for (const [name, size] of Object.entries(sizes)) {
  await sharp(svg, { density: 384 }).resize(size, size).png().toFile(`public/${name}`)
  console.log('wrote public/' + name)
}
