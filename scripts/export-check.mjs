/**
 * 导出进度校验：点击设置页按钮后应生成可解析的备份文件。
 *
 * 用法：CDP=http://127.0.0.1:9222 node scripts/export-check.mjs [baseUrl]
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const BASE = process.argv[2] || 'http://127.0.0.1:5178/word/'
const CDP = process.env.CDP || 'http://127.0.0.1:9222'

let ws
let msgId = 0
const pending = new Map()

function connect(url) {
  return new Promise((resolve, reject) => {
    ws = new WebSocket(url)
    ws.onopen = () => resolve()
    ws.onerror = reject
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data)
      if (m.id && pending.has(m.id)) {
        const { resolve: res, reject: rej } = pending.get(m.id)
        pending.delete(m.id)
        m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)
      }
    }
  })
}

function send(method, params = {}) {
  const id = ++msgId
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function ev(expr) {
  const r = await send('Runtime.evaluate', {
    expression: expr,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  })
  if (r.exceptionDetails) {
    throw new Error('JS 异常: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text))
  }
  return r.result.value
}

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'OK ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`)
}

async function goto(hash) {
  await send('Page.navigate', { url: BASE + hash })
  await sleep(1200)
}

async function main() {
  const targets = await (await fetch(CDP + '/json/list')).json()
  const page = targets.find((t) => t.type === 'page')
  if (!page) throw new Error('找不到页面 target')
  await connect(page.webSocketDebuggerUrl)
  await send('Page.enable')
  await send('Runtime.enable')

  const errors = []
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.method === 'Runtime.exceptionThrown') {
      errors.push(m.params.exceptionDetails?.exception?.description || 'unknown')
    }
  })

  const downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'word-export-'))
  try {
    await send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: downloadDir,
      eventsEnabled: true,
    })
  } catch {
    await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir })
  }

  await goto('#/settings')
  // 强制走浏览器下载分支（headless 下 navigator.canShare 可能不存在）
  await ev(`(() => { try { Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true }); } catch (e) {} })()`)

  const before = await ev(`(() => {
    const s = JSON.parse(localStorage.getItem('word-memory-v1') || '{}');
    return { learned: Object.keys(s.progress || {}).length, settings: !!s.settings };
  })()`)

  const clicked = await ev(`(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('导出进度'));
    if (!b) return false;
    b.click();
    return true;
  })()`)
  check('找到导出按钮', clicked)

  let file = ''
  for (let i = 0; i < 20; i++) {
    await sleep(250)
    const files = fs.readdirSync(downloadDir).filter((f) => f.endsWith('.json'))
    if (files.length) {
      file = path.join(downloadDir, files[0])
      break
    }
  }
  check('已生成备份文件', !!file, file ? path.basename(file) : '未找到 .json')

  let data = null
  if (file) {
    data = JSON.parse(fs.readFileSync(file, 'utf8'))
    check(
      '备份文件名规范',
      /^word-progress-\d{4}-\d{2}-\d{2}\.json$/.test(path.basename(file)),
      path.basename(file),
    )
    check(
      '备份包含完整进度和设置',
      !!data.progress &&
        !!data.settings &&
        typeof data.version === 'number' &&
        Object.keys(data.progress).length >= before.learned,
      `progress=${Object.keys(data.progress || {}).length}, settings=${!!data.settings}, version=${data.version}`,
    )
  }

  await sleep(500)
  const status = await ev(`document.body.innerText.includes('已开始下载备份文件') ? '已开始下载备份文件' : ''`)
  check('界面提示导出成功', status === '已开始下载备份文件', status)

  const exportErrors = errors.filter((e) => !e.includes('navigator.share'))
  check('无未捕获异常', exportErrors.length === 0, exportErrors.slice(0, 2).join(' | '))

  const passed = results.filter((r) => r.ok).length
  console.log(`\n通过 ${passed}/${results.length}`)
  ws.close()
  process.exit(passed === results.length ? 0 : 1)
}

main().catch((e) => {
  console.error('导出检查失败:', e.message)
  process.exit(2)
})
