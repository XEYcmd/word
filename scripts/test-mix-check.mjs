/**
 * 测试题量校验：当天全部新词必须进入选择题 / 拼写，旧词按规则补足。
 *
 * 用法：CDP=http://127.0.0.1:9222 node scripts/test-mix-check.mjs [baseUrl]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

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
  await sleep(1000)
}

function loadBank() {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const file = path.join(here, '..', 'src', 'data', 'words.ts')
  const src = fs.readFileSync(file, 'utf8')
  const start = src.indexOf('{', src.indexOf('WORD_BANK'))
  const end = src.lastIndexOf('}')
  return JSON.parse(src.slice(start, end + 1))
}

/** 与 src/lib/worth.ts 保持一致，避免选到会被过滤掉的词 */
function isStudyWorthy(w) {
  const base = String(w.word || '').toLowerCase().trim()
  const stop = new Set([
    'a', 'an', 'the', 'of', 'and', 'or', 'but', 'to', 'in', 'on', 'at', 'by', 'for', 'from',
    'with', 'as', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'do', 'does', 'did',
    'has', 'have', 'had', 'it', 'its', 'this', 'that', 'these', 'those', 'i', 'me', 'my',
    'he', 'him', 'his', 'she', 'her', 'we', 'us', 'our', 'they', 'them', 'their', 'you', 'your',
    'not', 'no', 'yes', 'so', 'if', 'then', 'than', 'up', 'down', 'out', 'off', 'very',
    'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might', 'must',
  ])
  if (stop.has(base) || base.length < 3) return false
  if (base.includes(' ') && /^(a|an)\s/.test(base)) return false
  return true
}

const SEED_COUNT = 60

async function configure({ dailyNew, dailyReview, quizSize }, seedIds) {
  await goto('#/settings')
  await sleep(700)
  const count = await ev(`(() => {
    const inputs = [...document.querySelectorAll('.number-input')];
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    const setVal = (el, v) => { setter.call(el, String(v)); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    setVal(inputs[0], ${dailyNew});
    setVal(inputs[1], ${dailyReview});
    setVal(inputs[2], ${quizSize});
    return inputs.length;
  })()`)
  if (count < 3) throw new Error('设置页输入框数量异常: ' + count)
  await sleep(600)

  // 下一次加载前写入旧词进度并清空会话，避免页面卸载时把旧会话写回来
  const source = `(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('word-memory-v1') || '{}');
      raw.progress = raw.progress || {};
      raw.settings = raw.settings || {};
      const now = Date.now();
      for (const id of ${JSON.stringify(seedIds)}) {
        raw.progress[id] = {
          id, step: 2, due: now - 60000, last: now - 86400000,
          correct: 2, wrong: 0, mastered: false, wrongBook: false, starred: false,
        };
      }
      localStorage.setItem('word-memory-v1', JSON.stringify(raw));
      localStorage.removeItem('word-session-v1');
    } catch (e) {}
  })()`
  const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source })
  await send('Page.reload')
  await sleep(1800)
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
  await goto('#/study')
  await sleep(600)
}

async function startBatch() {
  const clicked = await ev(`(() => {
    const b = document.querySelector('[data-action="start-batch"]');
    if (!b) return false;
    b.click();
    return true;
  })()`)
  if (!clicked) throw new Error('没有找到开始学习按钮')
  await sleep(900)
  return ev(`JSON.parse(localStorage.getItem('word-session-v1') || '{}')`)
}

function verify(label, session, expected) {
  const testIds = session.testIds || []
  const newIds = new Set(session.newIds || [])
  const reviewIds = new Set(session.reviewIds || [])
  const testSet = new Set(testIds)
  const oldInTest = testIds.filter((id) => reviewIds.has(id))
  const allNewInTest = [...newIds].every((id) => testSet.has(id))
  const noDup = testSet.size === testIds.length

  check(
    `${label}: 生成 ${expected.batch} 词（新 ${expected.new} + 旧 ${expected.review}）`,
    (session.ids || []).length === expected.batch &&
      newIds.size === expected.new &&
      (session.reviewIds || []).length === expected.review,
    `ids=${(session.ids || []).length}, new=${newIds.size}, review=${(session.reviewIds || []).length}`,
  )
  check(
    `${label}: 测试 ${expected.test} 题且包含全部新词`,
    testIds.length === expected.test && allNewInTest && noDup,
    `test=${testIds.length}, 新词命中=${[...newIds].filter((id) => testSet.has(id)).length}/${newIds.size}, 去重=${noDup}`,
  )
  check(
    `${label}: 旧词配额 ${expected.old} 个`,
    oldInTest.length === expected.old,
    `旧词=${oldInTest.length}`,
  )
  check(
    `${label}: 测试题量已锁定`,
    session.testCount === testIds.length && session.testCount === expected.test,
    `testCount=${session.testCount}`,
  )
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

  const bank = loadBank()
  const seedIds = [...new Set(bank.words.filter(isStudyWorthy).sort((a, b) => a.rank - b.rank).map((w) => w.id))].slice(
    0,
    SEED_COUNT,
  )
  check('准备旧词样本', seedIds.length === SEED_COUNT, `${seedIds.length} 个`)

  // ---------- 场景 1：新词 5，旧词入库 10，测试题量 5 → 全部新词 + 至少 5 旧词
  await configure({ dailyNew: 5, dailyReview: 10, quizSize: 5 }, seedIds)
  const s1 = await startBatch()
  verify('场景1', s1, { batch: 15, new: 5, review: 10, test: 10, old: 5 })

  // ---------- 刷新后测试范围不变
  const beforeReload = s1.testIds
  await send('Page.reload')
  await sleep(1800)
  const resumed = await ev(`JSON.parse(localStorage.getItem('word-session-v1') || '{}')`)
  check(
    '场景1: 刷新后测试范围保持不变',
    JSON.stringify(beforeReload) === JSON.stringify(resumed.testIds),
    `${beforeReload?.length} -> ${resumed.testIds?.length}`,
  )

  // ---------- 场景 2：新词 5，测试题量 20 → 15 旧词
  await configure({ dailyNew: 5, dailyReview: 20, quizSize: 20 }, seedIds)
  const s2 = await startBatch()
  verify('场景2', s2, { batch: 25, new: 5, review: 20, test: 20, old: 15 })

  // ---------- 场景 3：新词多于测试题量，仍全部进入测试，旧词保底 5 个
  await configure({ dailyNew: 12, dailyReview: 30, quizSize: 8 }, seedIds)
  const s3 = await startBatch()
  verify('场景3', s3, { batch: 42, new: 12, review: 30, test: 17, old: 5 })

  // 选择题界面确认题量
  await ev(`[...document.querySelectorAll('.step')][1]?.click()`)
  await sleep(900)
  const choiceText = await ev(`(() => {
    const t = document.body.innerText;
    return (t.match(/测试 \\d+ 题/)?.[0] || '') + ' ' + (t.match(/1\\/(\\d+)/)?.[1] || '');
  })()`)
  check('场景3: 选择题界面显示 17 题', choiceText.includes('测试 17 题') && choiceText.includes('17'), choiceText)

  check('无未捕获异常', errors.length === 0, errors.slice(0, 2).join(' | '))

  const passed = results.filter((r) => r.ok).length
  console.log(`\n通过 ${passed}/${results.length}`)
  ws.close()
  process.exit(passed === results.length ? 0 : 1)
}

main().catch((e) => {
  console.error('测试题量检查失败:', e.message)
  process.exit(2)
})
