/**
 * 把 audio/mp3/*.mp3 和词表索引打包成单个 audio/words-us.zip。
 * 提交这一个压缩包即可，避免向仓库上传 3800 多个小文件。
 */
import fs from 'node:fs'
import path from 'node:path'
import AdmZip from 'adm-zip'

const root = process.cwd()
const wordsFile = path.join(root, 'audio/words.json')
const mp3Dir = path.join(root, 'audio/mp3')
const zipFile = path.join(root, 'audio/words-us.zip')

if (!fs.existsSync(wordsFile)) throw new Error('缺少 audio/words.json')
if (!fs.existsSync(mp3Dir)) throw new Error('缺少 audio/mp3，请先运行 scripts/make-audio.ps1')

const words = JSON.parse(fs.readFileSync(wordsFile, 'utf8'))
const missing = []
for (let i = 0; i < words.length; i++) {
  const file = path.join(mp3Dir, `${String(i).padStart(4, '0')}.mp3`)
  if (!fs.existsSync(file) || fs.statSync(file).size < 500) missing.push(i)
}
if (missing.length) {
  throw new Error(`还有 ${missing.length} 个音频未生成，例如：${missing.slice(0, 10).join(', ')}`)
}

const zip = new AdmZip()
zip.addFile('index.json', Buffer.from(JSON.stringify(words), 'utf8'))
for (let i = 0; i < words.length; i++) {
  const name = `${String(i).padStart(4, '0')}.mp3`
  zip.addFile(name, fs.readFileSync(path.join(mp3Dir, name)))
}
zip.writeZip(zipFile)

const size = fs.statSync(zipFile).size
console.log(`已打包 ${words.length} 个音频 -> audio/words-us.zip (${(size / 1024 / 1024).toFixed(1)} MB)`)
