/**
 * App 内置音频校验：App 构建中设置页应显示「内置音频」，
 * 试听时从本地 audio/ 加载 index.json 和对应 mp3。
 *
 * 用法：CDP=http://127.0.0.1:9222 node scripts/app-audio-check.mjs [baseUrl]
 */
import fs from 'node:fs'
import path from 'node:path'

const BASE = process.argv[2] || 'http://127.0.0.1:5179/'
const CDP = process.env.CDP || 'http://127.0.0.1:9222'

let ws
let msgId = 0
const pending = new Map()
const requests = []
const responses = []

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
      if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url)
      if (m.method === 'Network.responseReceived') {
        responses.push({ url: m.params.response.url, status: m.params.response.status })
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

async function main() {
  const targets = await (await fetch(CDP + '/json/list')).json()
  const page = targets.find((t) => t.type === 'page')
  if (!page) throw new Error('找不到页面 target')
  await connect(page.webSocketDebuggerUrl)
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Network.enable')
  await send('Network.setCacheDisabled', { cacheDisabled: true })

  const errors = []
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.method === 'Runtime.exceptionThrown') {
      errors.push(m.params.exceptionDetails?.exception?.description || 'unknown')
    }
  })

  await send('Page.navigate', { url: BASE + '?audio-check=' + Date.now() + '#/settings' })
  await sleep(1500)

  const text = await ev(`document.body.innerText`)
  check('App 构建识别内置音频', text.includes('内置音频') && text.includes('App 内置美式发音'), text.match(/App 内置美式发音/)?.[0] || '')
  check(
    'App 构建隐藏系统口音选择',
    !(await ev(`[...document.querySelectorAll('select')].some(s => s.textContent.includes('美式'))`)),
  )

  const helloIndex = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'audio/words.json'), 'utf8')).indexOf('hello')
  const clicked = await ev(`(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('试听'));
    if (!b) return false;
    b.click();
    return true;
  })()`)
  check('找到试听按钮', clicked)

  for (let i = 0; i < 20; i++) {
    await sleep(250)
    if (responses.some((r) => r.url.endsWith('.mp3'))) break
  }

  const indexReq = requests.find((u) => u.endsWith('/audio/index.json'))
  const indexRes = responses.find((r) => r.url.endsWith('/audio/index.json'))
  const audioFile = `${String(helloIndex).padStart(4, '0')}.mp3`
  const mp3Req = requests.find((u) => u.endsWith('/audio/' + audioFile))
  const mp3Res = responses.find((r) => r.url.endsWith('/audio/' + audioFile))
  check('加载音频索引', !!indexReq && indexRes?.status === 200, `${indexReq ? '请求已发出' : '无请求'}, status=${indexRes?.status}`)
  check(
    `播放 hello 的内置音频（#${helloIndex}）`,
    helloIndex >= 0 && !!mp3Req && (mp3Res?.status === 200 || mp3Res?.status === 206),
    `${mp3Req ? '请求已发出' : '无请求'}, status=${mp3Res?.status}`,
  )

  check('无未捕获异常', errors.length === 0, errors.slice(0, 2).join(' | '))

  const passed = results.filter((r) => r.ok).length
  console.log(`\n通过 ${passed}/${results.length}`)
  ws.close()
  process.exit(passed === results.length ? 0 : 1)
}

main().catch((e) => {
  console.error('内置音频检查失败:', e.message)
  process.exit(2)
})
