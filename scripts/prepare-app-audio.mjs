/**
 * 构建 App 时把 audio/words-us.zip 解压到 dist-app/audio，
 * 随后 cap sync 会把它们一起打进 APK。
 */
import fs from 'node:fs'
import path from 'node:path'
import AdmZip from 'adm-zip'

const root = process.cwd()
const zipFile = path.join(root, 'audio/words-us.zip')
const outDir = path.join(root, 'dist-app/audio')

if (!fs.existsSync(zipFile)) {
  throw new Error('缺少 audio/words-us.zip，请先运行 npm run audio')
}

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })
new AdmZip(zipFile).extractAllTo(outDir, true)

const index = JSON.parse(fs.readFileSync(path.join(outDir, 'index.json'), 'utf8'))
const mp3Count = fs.readdirSync(outDir).filter((f) => f.endsWith('.mp3')).length
if (index.length !== mp3Count) {
  throw new Error(`音频索引 ${index.length} 个词，但解压出 ${mp3Count} 个 mp3`)
}

const size = fs.readdirSync(outDir).reduce((sum, f) => sum + fs.statSync(path.join(outDir, f)).size, 0)
console.log(`已准备内置音频 ${mp3Count} 个（${(size / 1024 / 1024).toFixed(1)} MB）-> dist-app/audio`)
