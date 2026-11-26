/**
 * 从内嵌词库导出音频用词表：audio/words.json
 * 数组下标就是音频文件名（0000.mp3 ...），App 端按词查表播放。
 */
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const src = fs.readFileSync(path.join(root, 'src/data/words.ts'), 'utf8')
const start = src.indexOf('{', src.indexOf('WORD_BANK'))
const end = src.lastIndexOf('}')
const bank = JSON.parse(src.slice(start, end + 1))

const words = []
const seen = new Set()
for (const w of bank.words) {
  const text = String(w.word || '').trim()
  if (!text || seen.has(text)) continue
  seen.add(text)
  words.push(text)
}

fs.mkdirSync(path.join(root, 'audio'), { recursive: true })
fs.writeFileSync(path.join(root, 'audio/words.json'), JSON.stringify(words), 'utf8')
console.log(`已导出 ${words.length} 个词 -> audio/words.json`)
