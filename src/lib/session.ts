import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Word } from '../types'
import { allWords } from './bank'
import { filterStudyWorthy } from './worth'
import { seededShuffle } from './groups'
import { dateKey } from './storage'
import type { AppState, WordProgress } from './storage'

/**
 * 每日学习会话：把「背单词 → 选择题 → 拼写」串成一条流程。
 * 三关共用同一批词（sessionWords），保证背完就测、测完就写。
 *
 * 流程状态存 localStorage，关掉页面再回来能接着做。
 */

export type Stage = 'study' | 'choice' | 'spell' | 'done'
export type Scope =
  | 'all'
  | 'core'
  | 'extended'
  | 'letter'
  | 'unit'
  | 'wrong'
  | 'star'
  | 'review'
export type ChoiceDirection = 'en2cn' | 'cn2en'

export interface SessionState {
  /** 日期，跨天自动开新会话 */
  date: string
  scope: Scope
  letter: string
  unit: string
  /** 本批词 id（三关共用） */
  ids: string[]
  /** 本批中的新词 / 旧词 id（开始学习时锁定） */
  newIds: string[]
  reviewIds: string[]
  /** 本批参与选择题 / 拼写的题目 id（全部新词 + 部分旧词） */
  testIds: string[]
  /** 本批参与选择题 / 拼写的题量（开始学习时锁定） */
  testCount: number
  /** 当前阶段 */
  stage: Stage
  /** 本批里已经背过的词 id（背单词关的进度） */
  studied: string[]
  /** 选择题方向 */
  direction: ChoiceDirection
  /** 选择题当前题号 / 已选选项 / 是否正确（用于刷新后恢复） */
  choiceIndex: number
  choicePicked: number | null
  choiceOk: boolean | null
  /** 选择题第一次选错的选项（还有一次机会；排除该选项后重选） */
  choiceFirstWrong: number | null
  /** 选择题正确 / 错误数 */
  choiceRight: number
  choiceWrong: number
  /** 拼写当前题号 / 是否已回答 / 是否拼对 / 提交的内容 */
  spellIndex: number
  spellOk: boolean | null
  spellTyped: string
  /** 拼写第一次提交的错误内容（还有一次机会；同一答案不能重复提交） */
  spellFirstTyped: string | null
  /** 拼写正确 / 错误数 */
  spellRight: number
  spellWrong: number
}

const KEY = 'word-session-v1'

export function emptySession(): SessionState {
  return {
    date: dateKey(),
    scope: 'all',
    letter: 'A',
    unit: '',
    ids: [],
    newIds: [],
    reviewIds: [],
    testIds: [],
    testCount: 0,
    stage: 'study',
    studied: [],
    direction: 'en2cn',
    choiceIndex: 0,
    choicePicked: null,
    choiceOk: null,
    choiceFirstWrong: null,
    choiceRight: 0,
    choiceWrong: 0,
    spellIndex: 0,
    spellOk: null,
    spellTyped: '',
    spellFirstTyped: null,
    spellRight: 0,
    spellWrong: 0,
  }
}

export function loadSession(): SessionState {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return emptySession()
    const s = JSON.parse(raw) as SessionState
    if (s.date !== dateKey()) {
      // 新的一天：保留范围设置，重置进度
      const fresh = emptySession()
      fresh.scope = s.scope ?? 'all'
      fresh.letter = s.letter ?? 'A'
      fresh.unit = s.unit ?? ''
      return fresh
    }
    return { ...emptySession(), ...s }
  } catch {
    return emptySession()
  }
}

export function saveSession(s: SessionState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    /* 忽略 */
  }
}

/** 按范围取候选词（已过滤功能词，按词频排序） */
export function candidateWords(
  scope: Scope,
  opts: {
    letter?: string
    unit?: string
    progress?: Record<string, WordProgress>
    now?: number
  } = {},
): Word[] {
  const now = opts.now ?? Date.now()
  let pool: Word[]
  // 错词本 / 收藏 / 到期复习是用户明确指定的范围，不再过滤功能词
  let explicit = false
  switch (scope) {
    case 'core':
      pool = allWords.filter((w) => w.level === 'core')
      break
    case 'extended':
      pool = allWords.filter((w) => w.level === 'extended')
      break
    case 'letter':
      pool = allWords.filter((w) => w.word[0]?.toUpperCase() === (opts.letter ?? 'A'))
      break
    case 'unit':
      pool = allWords.filter((w) => w.unit === opts.unit)
      break
    case 'wrong':
      explicit = true
      pool = allWords.filter((w) => opts.progress?.[w.id]?.wrongBook)
      break
    case 'star':
      explicit = true
      pool = allWords.filter((w) => opts.progress?.[w.id]?.starred)
      break
    case 'review':
      explicit = true
      pool = allWords.filter((w) => {
        const p = opts.progress?.[w.id]
        return !!p && p.last > 0 && p.due <= now && !p.mastered
      })
      break
    default:
      pool = allWords
  }
  return (explicit ? pool : filterStudyWorthy(pool)).sort((a, b) => a.rank - b.rank)
}

/**
 * 生成本次学习的词单：
 *  - 优先收录到期的复习词
 *  - 再用未学过的核心词补足
 */
export function buildBatch(
  state: AppState,
  scope: Scope,
  opts: { letter?: string; unit?: string; newCount?: number },
): Word[] {
  const now = Date.now()
  const pool = candidateWords(scope, { ...opts, progress: state.progress, now })
  // 错词本 / 收藏：整本刷，不掺新词
  if (scope === 'wrong' || scope === 'star') return pool
  // 到期复习：按每日复习上限截断
  if (scope === 'review') return pool.slice(0, state.settings.dailyReview)
  const due = pool.filter((w) => {
    const p = state.progress[w.id]
    return !!p && p.last > 0 && p.due <= now && !p.mastered
  })
  const fresh = pool.filter((w) => {
    const p = state.progress[w.id]
    return !p || p.last === 0
  })
  const limit = opts.newCount ?? state.settings.dailyNew
  return [...due.slice(0, state.settings.dailyReview), ...fresh.slice(0, limit)]
}

export const STAGE_ORDER: Stage[] = ['study', 'choice', 'spell', 'done']

export const STAGE_META: Record<Stage, { label: string; short: string; icon: string; desc: string }> = {
  study: { label: '第一关 · 背单词', short: '背单词', icon: '🃏', desc: '卡片过一遍，先认识这些词' },
  choice: { label: '第二关 · 选择题', short: '选择题', icon: '✍️', desc: '四选一，检验记没记住' },
  spell: { label: '第三关 · 拼写', short: '拼写', icon: '⌨️', desc: '看中文写出英文，真正掌握' },
  done: { label: '今日完成', short: '完成', icon: '🎉', desc: '三关都过了，明天见' },
}

/** 会话状态 hook（组件内使用） */
export function useSession() {
  const [session, setSession] = useState<SessionState>(() => loadSession())

  useEffect(() => {
    saveSession(session)
  }, [session])

  const words = useMemo<Word[]>(() => {
    const map = new Map(allWords.map((w) => [w.id, w]))
    return session.ids.map((id) => map.get(id)).filter((w): w is Word => !!w)
  }, [session.ids])

  const startBatch = useCallback(
    (state: AppState, scope: Scope, opts: { letter?: string; unit?: string } = {}) => {
      const batch = buildBatch(state, scope, opts)
      const newIds = batch
        .filter((w) => {
          const p = state.progress[w.id]
          return !p || p.last === 0
        })
        .map((w) => w.id)
      const reviewIds = batch.filter((w) => !newIds.includes(w.id)).map((w) => w.id)

      let testIds: string[]
      if (scope === 'wrong' || scope === 'star' || scope === 'review') {
        // 这些范围没有“当天新词”的概念，仍按测试题量截取
        testIds = batch.slice(0, Math.max(1, state.settings.quizSize)).map((w) => w.id)
      } else {
        // 测试必须包含当天全部新词；旧词至少抽 5 个，再把总题量补到设置值
        const quizSize = Math.max(1, state.settings.quizSize)
        const oldQuota = Math.max(5, quizSize - newIds.length)
        const oldPick = seededShuffle(
          reviewIds,
          Number(dateKey().replace(/-/g, '')) + 11,
        ).slice(0, oldQuota)
        testIds = [...newIds, ...oldPick]
      }

      setSession((s) => ({
        ...emptySession(),
        scope,
        letter: opts.letter ?? s.letter,
        unit: opts.unit ?? s.unit,
        ids: batch.map((w) => w.id),
        newIds,
        reviewIds,
        testIds,
        testCount: testIds.length,
        stage: 'study',
      }))
      return batch
    },
    [],
  )

  const markStudied = useCallback((id: string) => {
    setSession((s) => (s.studied.includes(id) ? s : { ...s, studied: [...s.studied, id] }))
  }, [])

  const setStage = useCallback((stage: Stage) => {
    setSession((s) => ({ ...s, stage }))
  }, [])

  /** 选择题第一次选错：只排除该选项，不记错、不推进 */
  const recordChoiceMiss = useCallback((picked: number) => {
    setSession((s) => {
      if (s.choicePicked !== null || s.choiceFirstWrong !== null) return s
      return { ...s, choiceFirstWrong: picked }
    })
  }, [])

  const recordChoice = useCallback((picked: number, ok: boolean) => {
    setSession((s) => {
      // 同一题只记一次，避免刷新 / 重复点击导致统计膨胀
      if (s.choicePicked !== null) return s
      return {
        ...s,
        choicePicked: picked,
        choiceOk: ok,
        choiceRight: s.choiceRight + (ok ? 1 : 0),
        choiceWrong: s.choiceWrong + (ok ? 0 : 1),
      }
    })
  }, [])

  const nextChoice = useCallback(() => {
    setSession((s) => ({
      ...s,
      choiceIndex: s.choiceIndex + 1,
      choicePicked: null,
      choiceOk: null,
      choiceFirstWrong: null,
    }))
  }, [])

  /** 拼写第一次提交错误：只提示重试，不记错、不揭晓答案 */
  const recordSpellMiss = useCallback((typed: string) => {
    setSession((s) => {
      if (s.spellOk !== null || s.spellFirstTyped !== null) return s
      return { ...s, spellFirstTyped: typed }
    })
  }, [])

  const recordSpell = useCallback((ok: boolean, typed: string) => {
    setSession((s) => {
      if (s.spellOk !== null) return s
      return {
        ...s,
        spellOk: ok,
        spellTyped: typed,
        spellRight: s.spellRight + (ok ? 1 : 0),
        spellWrong: s.spellWrong + (ok ? 0 : 1),
      }
    })
  }, [])

  const nextSpell = useCallback(() => {
    setSession((s) => ({
      ...s,
      spellIndex: s.spellIndex + 1,
      spellOk: null,
      spellTyped: '',
      spellFirstTyped: null,
    }))
  }, [])

  const setDirection = useCallback((direction: ChoiceDirection) => {
    setSession((s) => {
      if (s.direction === direction) return s
      // 题型变了，之前的作答不再对应新题目，选择题从头开始
      return {
        ...s,
        direction,
        choiceIndex: 0,
        choicePicked: null,
        choiceOk: null,
        choiceFirstWrong: null,
        choiceRight: 0,
        choiceWrong: 0,
      }
    })
  }, [])

  const reset = useCallback(() => setSession(emptySession()), [])

  const progress = useMemo(() => {
    const total = session.ids.length
    const testTotal = session.testCount || total
    const pct = (n: number, d = total) => (d ? Math.round((n / d) * 100) : 0)
    return {
      study: pct(session.studied.length),
      choice: pct(session.choiceRight + session.choiceWrong, testTotal),
      spell: pct(session.spellRight + session.spellWrong, testTotal),
    }
  }, [session])

  return {
    session,
    words,
    progress,
    startBatch,
    markStudied,
    setStage,
    recordChoiceMiss,
    recordChoice,
    nextChoice,
    recordSpellMiss,
    recordSpell,
    nextSpell,
    setDirection,
    reset,
    setSession,
  }
}

export type SessionApi = ReturnType<typeof useSession>

/** 打乱但可复现（按日期做种子） */
export function shuffleForToday<T>(arr: T[], salt = 0): T[] {
  return seededShuffle(arr, Number(dateKey().replace(/-/g, '')) + salt)
}
