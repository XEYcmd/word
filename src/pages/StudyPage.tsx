import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Word } from '../types'
import { letterList, unitList, allWords } from '../lib/bank'
import { useApp } from '../lib/store'
import { speak } from '../lib/speech'
import { mulberry32, buildOptions } from '../lib/groups'
import type { Grade } from '../lib/storage'
import {
  candidateWords,
  STAGE_META,
  STAGE_ORDER,
  shuffleForToday,
  useSession,
  type ChoiceDirection,
  type Scope,
  type Stage,
} from '../lib/session'

export default function StudyPage() {
  const { state, answer, answerQuiz, toggleStar, addSeconds } = useApp()
  const s = state.settings
  const {
    session,
    words,
    progress,
    startBatch,
    markStudied,
    setStage,
    recordChoiceMiss,
    recordChoice,
    nextChoice: advanceChoice,
    recordSpellMiss,
    recordSpell,
    nextSpell: advanceSpell,
    setDirection: changeDirection,
    reset,
  } = useSession()

  const [scope, setScope] = useState<Scope>(session.scope)
  const [letter, setLetter] = useState(session.letter)
  const [unit, setUnit] = useState(session.unit || unitList[0] || '')

  // 三关各自的当前下标（选择题 / 拼写下标存在会话里，刷新后可续做）
  const [iStudy, setIStudy] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [finishedStudy, setFinishedStudy] = useState(false)
  const [confirmUnknown, setConfirmUnknown] = useState(false)
  const [emptyHint, setEmptyHint] = useState('')

  const stage = session.stage
  const hasBatch = words.length > 0

  // 计时：只统计真正停留在学习页且本批已开始的时间
  useEffect(() => {
    if (!hasBatch) return
    let last = Date.now()
    const flush = () => {
      const now = Date.now()
      const sec = Math.floor((now - last) / 1000)
      if (sec > 0) {
        addSeconds(sec)
        last = now
      }
    }
    const timer = window.setInterval(() => {
      if (!document.hidden) flush()
    }, 30_000)
    const onVisibility = () => {
      if (document.hidden) flush()
      else last = Date.now()
    }
    const onPageHide = () => flush()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onPageHide)
      flush()
    }
  }, [hasBatch, addSeconds])

  // 错词本 / 收藏 / 到期复习的数量，用于学习范围入口
  const scopeCounts = useMemo(() => {
    const now = Date.now()
    let wrong = 0
    let star = 0
    let review = 0
    for (const w of allWords) {
      const p = state.progress[w.id]
      if (!p) continue
      if (p.wrongBook) wrong += 1
      if (p.starred) star += 1
      if (p.last > 0 && p.due <= now && !p.mastered) review += 1
    }
    return { wrong, star, review }
  }, [state.progress])

  const scopeOptions = useMemo<[Scope, string][]>(() => {
    const list: [Scope, string][] = [
      ['all', '全部词库'],
      ['core', '核心高频'],
      ['extended', '拓展词汇'],
      ['letter', '按字母'],
      ['unit', '按教材单元'],
    ]
    if (scopeCounts.review > 0) list.push(['review', `到期复习 ${scopeCounts.review}`])
    if (scopeCounts.wrong > 0) list.push(['wrong', `错词本 ${scopeCounts.wrong}`])
    if (scopeCounts.star > 0) list.push(['star', `收藏 ${scopeCounts.star}`])
    return list
  }, [scopeCounts])

  const available = useMemo(
    () => candidateWords(scope, { letter, unit, progress: state.progress }).length,
    [scope, letter, unit, state.progress],
  )

  // 恢复进度：如果这批词已经背过一部分，从下一个未背的开始
  useEffect(() => {
    if (!hasBatch || stage !== 'study') return
    const firstUnstudied = words.findIndex((w) => !session.studied.includes(w.id))
    setIStudy(firstUnstudied === -1 ? words.length - 1 : firstUnstudied)
    setFinishedStudy(firstUnstudied === -1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.ids.join(','), stage])

  const begin = () => {
    const batch = startBatch(state, scope, { letter, unit })
    setIStudy(0)
    setRevealed(false)
    setFinishedStudy(false)
    setEmptyHint(
      batch.length
        ? ''
        : scope === 'wrong'
          ? '错词本还是空的，先去做几道题吧'
          : scope === 'star'
            ? '还没有收藏的单词，在词库里点 ☆ 就能收藏'
            : '这个范围暂时没有可学的单词，换个范围试试',
    )
  }

  // ------------------------------------------------------------ 通用
  const stageIndex = STAGE_ORDER.indexOf(stage)

  const goStage = (target: Stage) => {
    setStage(target)
    window.scrollTo({ top: 0 })
  }

  // ------------------------------------------------------------ 第一关：背单词
  const studyWord = words[iStudy]

  const speakWord = useCallback(
    (w?: Word) => {
      if (w) speak(w.word, { accent: s.accent, rate: s.rate })
    },
    [s.accent, s.rate],
  )

  useEffect(() => {
    if (stage === 'study' && studyWord && s.autoSpeak && !finishedStudy) speakWord(studyWord)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studyWord?.id, stage, s.autoSpeak, finishedStudy])

  // 换到下一个词时，清掉上一张卡片的「不认识」确认态
  useEffect(() => {
    setConfirmUnknown(false)
  }, [studyWord?.id])

  const gradeStudy = (g: Grade) => {
    if (!studyWord) return
    // 「不认识」先不记，第二次点击才确认，防止误触
    if (g === 'again' && !confirmUnknown) {
      setConfirmUnknown(true)
      return
    }
    answer(studyWord, g)
    markStudied(studyWord.id)
    setConfirmUnknown(false)
    setRevealed(false)
    if (iStudy + 1 >= words.length) {
      setFinishedStudy(true)
    } else {
      setIStudy((i) => i + 1)
    }
  }

  // 键盘：第一关
  useEffect(() => {
    if (stage !== 'study' || finishedStudy) return
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault()
        if (!revealed) setRevealed(true)
        else gradeStudy('good')
        return
      }
      if (!revealed) return
      const k = e.key.toLowerCase()
      if (k === '1') gradeStudy('again')
      else if (k === '2') gradeStudy('good')
      else if (k === 's') speakWord(studyWord)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, revealed, studyWord, finishedStudy, iStudy, words, confirmUnknown])

  // ------------------------------------------------------------ 第二关：选择题
  // 方向：英→中（看单词选释义）/ 中→英（看释义选单词）
  const direction = session.direction

  // 本批参与测试的词：新会话已锁定「全部新词 + 部分旧词」；
  // 旧会话没有 testIds 时退回原来的随机截取，保证刷新后还能继续。
  const testWords = useMemo(() => {
    if (session.testIds?.length) {
      const byId = new Map(words.map((w) => [w.id, w]))
      return session.testIds.map((id) => byId.get(id)).filter((w): w is Word => !!w)
    }
    const fallbackCount = session.testCount || Math.min(words.length, Math.max(1, s.quizSize))
    return shuffleForToday(words, 7).slice(0, fallbackCount)
  }, [words, session.testIds, session.testCount, s.quizSize])

  const choiceQuestions = useMemo(() => {
    if (testWords.length === 0) return []
    // 方向不同用不同种子，避免两种题型的选项顺序完全一样
    const rng = mulberry32(Number(session.date.replace(/-/g, '')) + (direction === 'cn2en' ? 991 : 0))
    const ordered = shuffleForToday(testWords, 7)
    return ordered.map((word) => {
      // 固定 4 个选项：本批词不够时从全词库补足；
      // buildOptions 会排除与正确答案释义重合的词，保证只有一个选项说得通
      const raw = buildOptions(word, testWords, 4, rng, allWords)
      const options = shuffleForToday(raw, Math.floor(rng() * 1e6))
      return { word, options, answerIndex: options.findIndex((o) => o.id === word.id) }
    })
  }, [testWords, session.date, direction])

  const iChoice = session.choiceIndex
  const finishedChoice = iChoice >= choiceQuestions.length
  const choiceAnswered = session.choicePicked !== null
  const choiceOk = session.choiceOk === true
  const choiceFirstWrong = session.choiceFirstWrong
  const choiceRetrying = !choiceAnswered && choiceFirstWrong !== null
  const choiceQ = choiceQuestions[iChoice]

  const pickOption = (i: number) => {
    if (choiceAnswered || !choiceQ) return
    // 第一次选错只排除该选项，给一次重选机会
    if (i === choiceFirstWrong) return
    const ok = i === choiceQ.answerIndex
    if (!ok && choiceFirstWrong === null) {
      recordChoiceMiss(i)
      return
    }
    answerQuiz(choiceQ.word, ok)
    recordChoice(i, ok)
  }

  const switchDirection = (next: ChoiceDirection) => {
    if (next === direction) return
    if (session.choiceIndex > 0 || choiceAnswered || choiceFirstWrong !== null) {
      const ok = window.confirm('切换方向会重新开始选择题，已答记录将清零，确定吗？')
      if (!ok) return
    }
    changeDirection(next)
  }

  // ------------------------------------------------------------ 第三关：拼写
  const spellQuestions = useMemo(() => shuffleForToday(testWords, 13), [testWords])
  const iSpell = session.spellIndex
  const finishedSpell = iSpell >= spellQuestions.length
  const spellWord = spellQuestions[iSpell]
  const spellAnswered = session.spellOk !== null
  const spellOk = session.spellOk === true
  const spellFirstTyped = session.spellFirstTyped
  const spellRetrying = !spellAnswered && spellFirstTyped !== null
  const [typed, setTyped] = useState(() => session.spellTyped || session.spellFirstTyped || '')

  // 切题 / 刷新 / 换一批时，把输入框恢复成会话里保存的内容；
  // 第一次拼错后刷新，也把那次的内容带回来，继续阻止重复提交。
  useEffect(() => {
    setTyped(session.spellTyped || session.spellFirstTyped || '')
  }, [session.spellIndex, session.spellTyped, session.spellFirstTyped])

  const normSpell = (x: string) => (s.ignoreCase ? x.trim().toLowerCase() : x.trim())
  // 第一次拼错后，同一个答案不能直接重复提交，必须改一下
  const canSubmitSpell =
    !!typed.trim() && !(spellFirstTyped !== null && normSpell(typed) === normSpell(spellFirstTyped))

  const submitSpell = () => {
    if (spellAnswered || !spellWord || !canSubmitSpell) return
    const ok = normSpell(typed) === normSpell(spellWord.word)
    // 第一次拼错只提示再试一次，不记错、不揭晓答案
    if (!ok && spellFirstTyped === null) {
      recordSpellMiss(typed.trim())
      return
    }
    answerQuiz(spellWord, ok)
    recordSpell(ok, typed.trim())
  }

  const nextSpell = () => {
    setTyped('')
    advanceSpell()
  }

  useEffect(() => {
    if (stage !== 'spell') return
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) {
        if (e.key === 'Enter') {
          if (spellAnswered) nextSpell()
          else submitSpell()
        }
        return
      }
      if (spellAnswered && (e.key === 'Enter' || e.code === 'Space')) {
        e.preventDefault()
        nextSpell()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, spellAnswered, spellFirstTyped, typed, iSpell, spellQuestions, s.ignoreCase])

  useEffect(() => {
    if (stage !== 'choice') return
    const onKey = (e: KeyboardEvent) => {
      if (choiceAnswered && (e.key === 'Enter' || e.code === 'Space')) {
        e.preventDefault()
        advanceChoice()
        return
      }
      if (!choiceAnswered) {
        const n = parseInt(e.key, 10)
        if (n >= 1 && n <= 4) pickOption(n - 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, choiceAnswered, choiceFirstWrong, iChoice, choiceQuestions])

  // ------------------------------------------------------------ 渲染
  const stepper = (
    <div className="stepper">
      {STAGE_ORDER.map((st, idx) => {
        const done =
          idx < stageIndex ||
          (st === 'study' && progress.study === 100) ||
          (st === 'choice' && progress.choice === 100) ||
          (st === 'spell' && progress.spell === 100)
        const active = st === stage
        const locked = !hasBatch && st !== 'study'
        return (
          <button
            key={st}
            className={`step ${active ? 'active' : ''} ${done && !active ? 'done' : ''}`}
            disabled={locked || !hasBatch}
            onClick={() => {
              if (!hasBatch) return
              goStage(st)
            }}
          >
            <span className="step-dot">{done && !active ? '✓' : idx + 1}</span>
            <span className="step-text">
              <b>{STAGE_META[st].short}</b>
              <small>{STAGE_META[st].desc}</small>
            </span>
            {idx < STAGE_ORDER.length - 1 && <span className="step-line" />}
          </button>
        )
      })}
    </div>
  )

  // 还没开始：选择范围 + 生成词单
  if (!hasBatch) {
    return (
      <div className="study-wrap">
        <div className="card" style={{ padding: 28, width: '100%', maxWidth: 680 }}>
          <h2 style={{ margin: '0 0 6px', fontSize: 20 }}>开始今天的单词</h2>
          <p className="muted" style={{ margin: '0 0 20px', fontSize: 14 }}>
            一次学习会带你走完 <b>背单词 → 选择题 → 拼写</b> 三关，三关用的是同一批词。
          </p>

          {stepper}

          <div style={{ marginTop: 22 }}>
            <div className="section-title">学习范围</div>
            <div className="row wrap" style={{ gap: 8 }}>
              {scopeOptions.map(([k, label]) => (
                <button
                  key={k}
                  className={`chip ${scope === k ? 'active' : ''}`}
                  onClick={() => {
                    setScope(k)
                    setEmptyHint('')
                  }}
                >
                  {label}
                </button>
              ))}
            </div>

            {scope === 'letter' && (
              <select
                className="select"
                style={{ marginTop: 12 }}
                value={letter}
                onChange={(e) => setLetter(e.target.value)}
              >
                {letterList.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            )}

            {scope === 'unit' && (
              <select
                className="select"
                style={{ marginTop: 12 }}
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
              >
                {unitList.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            )}

            <div className="dim" style={{ fontSize: 12, marginTop: 10 }}>
              当前范围 {available} 个可学单词
              {(scope === 'wrong' || scope === 'star') && ' · 只刷这个范围'}
              {scope === 'review' && ' · 按每日复习上限截取'}
            </div>
            {(emptyHint || available === 0) && (
              <div className="feedback no" style={{ marginTop: 10 }}>
                {emptyHint ||
                  (scope === 'wrong'
                    ? '错词本还是空的，先去做几道题吧'
                    : scope === 'star'
                      ? '还没有收藏的单词，在词库里点 ☆ 就能收藏'
                      : '这个范围暂时没有可学的单词，换个范围试试')}
              </div>
            )}
          </div>

          <div
            className="row"
            style={{ justifyContent: 'space-between', marginTop: 24, flexWrap: 'wrap', gap: 10 }}
          >
            <span className="dim" style={{ fontSize: 13 }}>
              新词 {s.dailyNew} 个 · 复习上限 {s.dailyReview} 个 · 测试含全部新词 + 部分旧词
            </span>
            <button
              className="btn btn-primary btn-lg"
              data-action="start-batch"
              onClick={begin}
              disabled={available === 0}
            >
              开始学习
            </button>
          </div>
        </div>
      </div>
    )
  }

  const header = (
    <>
      <div className="row" style={{ width: '100%', maxWidth: 680, justifyContent: 'space-between' }}>
        <span className="dim" style={{ fontSize: 13 }}>
          本批 {words.length} 词 · 测试 {testWords.length} 题 · {STAGE_META[stage].label}
        </span>
        <button className="btn btn-sm btn-ghost" onClick={reset}>
          换一批
        </button>
      </div>
      {stepper}
    </>
  )

  // 第一关
  if (stage === 'study') {
    if (finishedStudy || !studyWord) {
      return (
        <div className="study-wrap">
          {header}
          <div className="card" style={{ padding: 36, textAlign: 'center', maxWidth: 680, width: '100%' }}>
            <div style={{ fontSize: 48, marginBottom: 8 }}>📖</div>
            <h3 style={{ margin: '0 0 8px' }}>背单词完成</h3>
            <p className="muted" style={{ margin: '0 0 22px' }}>
              {words.length} 个词都过了一遍，接下来检验一下记住了没有
            </p>
            <button className="btn btn-primary btn-lg" onClick={() => goStage('choice')}>
              进入第二关 · 选择题 →
            </button>
          </div>
        </div>
      )
    }

    return (
      <div className="study-wrap">
        {header}

        <div className="progress-bar" style={{ width: '100%', maxWidth: 680 }}>
          <span style={{ width: `${((iStudy + 1) / words.length) * 100}%` }} />
        </div>

        <div className="card word-card" onClick={() => setRevealed(true)}>
          <div className="row" style={{ position: 'absolute', top: 14, right: 14 }}>
            <button
              className={`star-btn ${state.progress[studyWord.id]?.starred ? 'on' : ''}`}
              onClick={(e) => {
                e.stopPropagation()
                toggleStar(studyWord.id)
              }}
            >
              {state.progress[studyWord.id]?.starred ? '⭐' : '☆'}
            </button>
          </div>

          <div className="row" style={{ gap: 6, fontSize: 12 }}>
            <span className="dim">
              {iStudy + 1} / {words.length}
            </span>
            <span className={`tag ${studyWord.level === 'core' ? 'tag-core' : 'tag-ext'}`}>
              {studyWord.level === 'core' ? '核心' : '拓展'}
            </span>
            {studyWord.unit && <span className="tag">{studyWord.unit}</span>}
          </div>

          <div className="word-main">{studyWord.word}</div>
          {studyWord.phonetic && <div className="word-phone">/{studyWord.phonetic}/</div>}

          <div className="row" style={{ gap: 8 }}>
            <button
              className="btn btn-sm btn-ghost"
              onClick={(e) => {
                e.stopPropagation()
                speakWord(studyWord)
              }}
            >
              🔊 朗读
            </button>
            {studyWord.pos && <span className="word-pos">{studyWord.pos}</span>}
          </div>

          {revealed ? (
            <>
              <div className="word-trans">{studyWord.trans}</div>
              {studyWord.forms && <div className="word-forms">变形：{studyWord.forms}</div>}
            </>
          ) : (
            <div className="reveal-hint">
              <span className="hidden-veil">点击显示释义</span>
              <div style={{ marginTop: 8, fontSize: 12 }}>空格显示 · 1 不认识 / 2 认识</div>
            </div>
          )}
        </div>

        {revealed ? (
          <div style={{ width: '100%', maxWidth: 680, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {confirmUnknown && (
              <div className="feedback retry">
                <span style={{ flexShrink: 0 }}>再确认一下</span>
                <span style={{ flex: 1, minWidth: 0, textAlign: 'left', fontSize: 13 }}>
                  再点一次「不认识」才会记录；点「认识」可以撤回。
                </span>
              </div>
            )}
            <div className="grade-row">
              <button
                className={`grade-btn grade-again ${confirmUnknown ? 'confirm' : ''}`}
                onClick={() => gradeStudy('again')}
              >
                {confirmUnknown ? '确认不认识' : '不认识'}
                <small>1</small>
              </button>
              <button className="grade-btn grade-good" onClick={() => gradeStudy('good')}>
                认识<small>2</small>
              </button>
            </div>
          </div>
        ) : (
          <div className="grade-row">
            <button className="btn btn-primary btn-lg" style={{ flex: 1 }} onClick={() => setRevealed(true)}>
              显示释义
            </button>
          </div>
        )}
      </div>
    )
  }

  // 第二关
  if (stage === 'choice') {
    if (finishedChoice || !choiceQ) {
      const total = session.choiceRight + session.choiceWrong
      const rate = total ? Math.round((session.choiceRight / total) * 100) : 0
      return (
        <div className="study-wrap">
          {header}
          <div className="card" style={{ padding: 36, textAlign: 'center', maxWidth: 680, width: '100%' }}>
            <div style={{ fontSize: 48, marginBottom: 8 }}>{rate >= 80 ? '🏆' : '👍'}</div>
            <h3 style={{ margin: '0 0 8px' }}>选择题完成</h3>
            <p className="muted" style={{ margin: '0 0 22px' }}>
              答对 {session.choiceRight} / {total}，正确率 <b>{rate}%</b>
              {session.choiceWrong > 0 && ` · ${session.choiceWrong} 个进了错词本`}
              <br />
              本组共 {choiceQuestions.length} 题
            </p>
            <div className="row" style={{ justifyContent: 'center', gap: 10, flexWrap: 'wrap' }}>
              <button className="btn btn-primary btn-lg" onClick={() => goStage('spell')}>
                进入第三关 · 拼写 →
              </button>
              <button
                className="btn btn-ghost btn-lg"
                onClick={() => changeDirection(direction === 'en2cn' ? 'cn2en' : 'en2cn')}
              >
                换个方向重做
              </button>
            </div>
          </div>
        </div>
      )
    }

    return (
      <div className="study-wrap">
        {header}
        <div className="progress-bar" style={{ width: '100%', maxWidth: 680 }}>
          <span style={{ width: `${((iChoice + (choiceAnswered ? 1 : 0)) / choiceQuestions.length) * 100}%` }} />
        </div>

        <div className="card quiz-card">
          <div className="row" style={{ justifyContent: 'center', gap: 8, marginBottom: 4 }}>
            {(
              [
                ['en2cn', '英 → 中'],
                ['cn2en', '中 → 英'],
              ] as [ChoiceDirection, string][]
            ).map(([k, label]) => (
              <button
                key={k}
                className={`chip ${direction === k ? 'active' : ''}`}
                onClick={() => switchDirection(k)}
              >
                {label}
              </button>
            ))}
          </div>

          {direction === 'en2cn' ? (
            <>
              <div className="row" style={{ justifyContent: 'center', gap: 10 }}>
                <div className="quiz-prompt">{choiceQ.word.word}</div>
                <button
                  className="btn btn-icon btn-ghost"
                  onClick={() => speakWord(choiceQ.word)}
                >
                  🔊
                </button>
              </div>
              <div className="quiz-prompt-sub">
                {choiceQ.word.phonetic && `/${choiceQ.word.phonetic}/ · `}
                {choiceQ.word.pos && <b>{choiceQ.word.pos} </b>}
                选出正确的中文意思（{iChoice + 1}/{choiceQuestions.length}）
              </div>
            </>
          ) : (
            <>
              <div className="quiz-prompt" style={{ fontSize: 28 }}>
                {choiceQ.word.trans}
              </div>
              <div className="quiz-prompt-sub">
                {choiceQ.word.pos && <b>{choiceQ.word.pos} </b>}
                选出对应的英文单词（{iChoice + 1}/{choiceQuestions.length}）
              </div>
            </>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {choiceQ.options.map((o, i) => {
              const isAnswer = i === choiceQ.answerIndex
              const isPicked = i === session.choicePicked
              const isMissed = i === choiceFirstWrong
              let cls = 'option'
              if (isMissed) cls += ' missed'
              if (choiceAnswered) {
                if (isAnswer) cls += ' correct'
                else if (isPicked && !isMissed) cls += ' wrong'
              }
              return (
                <button
                  key={o.id}
                  className={cls}
                  onClick={() => pickOption(i)}
                  disabled={choiceAnswered || isMissed}
                >
                  <span className="option-key">{i + 1}</span>
                  {direction === 'en2cn' ? (
                    <span style={{ flex: 1 }}>
                      {o.pos && <span className="dim" style={{ fontSize: 12 }}>{o.pos} </span>}
                      {o.trans}
                    </span>
                  ) : (
                    <span style={{ flex: 1 }}>
                      <span style={{ fontWeight: 600 }}>{o.word}</span>
                      {o.phonetic && (
                        <span className="dim" style={{ fontSize: 12, marginLeft: 8 }}>
                          /{o.phonetic}/
                        </span>
                      )}
                    </span>
                  )}
                  {choiceAnswered && isAnswer && <span style={{ color: 'var(--green)' }}>✓</span>}
                  {((choiceAnswered && isPicked && !isAnswer) || (!choiceAnswered && isMissed)) && (
                    <span style={{ color: 'var(--red)' }}>✗</span>
                  )}
                  {!choiceAnswered && isMissed && (
                    <span className="dim" style={{ fontSize: 12, flexShrink: 0 }}>
                      已排除
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          {choiceRetrying && (
            <div className="feedback retry">
              <span style={{ flexShrink: 0 }}>还有一次机会</span>
              <span style={{ flex: 1, minWidth: 0, textAlign: 'left', fontSize: 13 }}>
                刚才那个选项不对，已排除；换一个再选。
              </span>
            </div>
          )}

          {choiceAnswered && (
            <div className={`feedback ${choiceOk ? 'ok' : 'no'}`}>
              <span style={{ flexShrink: 0 }}>{choiceOk ? '✓ 回答正确' : '✗ 答错了'}</span>
              <span style={{ flex: 1, minWidth: 0, textAlign: 'left', fontSize: 13 }}>
                <b>{choiceQ.word.word}</b>
                {choiceQ.word.phonetic && ` /${choiceQ.word.phonetic}/`}
                {choiceQ.word.pos && ` ${choiceQ.word.pos}`} · {choiceQ.word.trans}
              </span>
              <button
                className="btn btn-sm btn-ghost"
                style={{ flexShrink: 0 }}
                onClick={() => speakWord(choiceQ.word)}
              >
                🔊
              </button>
            </div>
          )}

          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="dim" style={{ fontSize: 12 }}>
              ✅ {session.choiceRight} · ❌ {session.choiceWrong}
            </span>
            {choiceAnswered ? (
              <button className="btn btn-primary" onClick={advanceChoice}>
                {iChoice + 1 >= choiceQuestions.length ? '查看结果' : '下一题（回车）'}
              </button>
            ) : (
              <span className="dim" style={{ fontSize: 12 }}>
                {choiceRetrying ? '第一次选错不计数，已排除该选项' : '键盘 1-4 作答'}
              </span>
            )}
          </div>
        </div>
      </div>
    )
  }

  // 第三关
  if (stage === 'spell') {
    if (finishedSpell || !spellWord) {
      const total = session.spellRight + session.spellWrong
      const rate = total ? Math.round((session.spellRight / total) * 100) : 0
      return (
        <div className="study-wrap">
          {header}
          <div className="card" style={{ padding: 36, textAlign: 'center', maxWidth: 680, width: '100%' }}>
            <div style={{ fontSize: 48, marginBottom: 8 }}>{rate >= 80 ? '🎯' : '💪'}</div>
            <h3 style={{ margin: '0 0 8px' }}>拼写完成</h3>
            <p className="muted" style={{ margin: '0 0 22px' }}>
              拼对 {session.spellRight} / {total}，正确率 <b>{rate}%</b>
              <br />
              本组共 {spellQuestions.length} 题
            </p>
            <button className="btn btn-primary btn-lg" onClick={() => goStage('done')}>
              查看今日总结 →
            </button>
          </div>
        </div>
      )
    }

    return (
      <div className="study-wrap">
        {header}
        <div className="progress-bar" style={{ width: '100%', maxWidth: 680 }}>
          <span style={{ width: `${((iSpell + (spellAnswered ? 1 : 0)) / spellQuestions.length) * 100}%` }} />
        </div>

        <div className="card quiz-card">
          <div className="row" style={{ justifyContent: 'center', gap: 8, fontSize: 12 }}>
            <span className="dim">
              {iSpell + 1} / {spellQuestions.length}
            </span>
            <span className={`tag ${spellWord.level === 'core' ? 'tag-core' : 'tag-ext'}`}>
              {spellWord.level === 'core' ? '核心' : '拓展'}
            </span>
          </div>

          <div className="quiz-prompt" style={{ fontSize: 28 }}>
            {spellWord.trans}
          </div>
          <div className="quiz-prompt-sub">
            {spellWord.pos && `${spellWord.pos} · `}
            {spellWord.word.replace(/[^a-zA-Z]/g, '').length} 个字母
            {spellWord.word.includes(' ') && ` · ${spellWord.word.split(' ').length} 个单词`}
            {spellWord.word.includes('-') && ' · 含连字符'}
          </div>

          <input
            className={`spell-input ${spellAnswered ? (spellOk ? 'correct' : 'wrong') : spellRetrying ? 'retry' : ''}`}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={spellRetrying ? '改一下拼写，再按回车' : '输入英文后按回车'}
            autoFocus
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            disabled={spellAnswered}
          />

          {spellRetrying && (
            <div className="feedback retry">
              <span style={{ flexShrink: 0 }}>还有一次机会</span>
              <span style={{ flex: 1, minWidth: 0, textAlign: 'left', fontSize: 13 }}>
                拼写不对，再检查一下；改一个答案再提交，同一个答案不能重复提交。
              </span>
            </div>
          )}

          {spellAnswered && (
            <div className={`feedback ${spellOk ? 'ok' : 'no'}`}>
              <span style={{ flexShrink: 0 }}>{spellOk ? '✓ 拼写正确' : '✗ 拼错了'}</span>
              <span style={{ flex: 1, minWidth: 0, textAlign: 'left', fontSize: 13 }}>
                {!spellOk && spellFirstTyped && spellFirstTyped !== session.spellTyped && (
                  <span style={{ opacity: 0.75 }}>第一次「{spellFirstTyped}」 · </span>
                )}
                {!spellOk && (
                  <span style={{ opacity: 0.75 }}>你写的「{session.spellTyped || '（空）'}」· </span>
                )}
                正确：<b>{spellWord.word}</b>
                {spellWord.phonetic && ` /${spellWord.phonetic}/`}
              </span>
              <button className="btn btn-sm btn-ghost" onClick={() => speakWord(spellWord)}>
                🔊
              </button>
            </div>
          )}

          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="dim" style={{ fontSize: 12 }}>
              ✅ {session.spellRight} · ❌ {session.spellWrong}
            </span>
            {spellAnswered ? (
              <button className="btn btn-primary" onClick={nextSpell}>
                {iSpell + 1 >= spellQuestions.length ? '查看结果' : '下一个（回车）'}
              </button>
            ) : (
              <button className="btn btn-primary" onClick={submitSpell} disabled={!canSubmitSpell}>
                {spellRetrying ? (canSubmitSpell ? '再提交一次（回车）' : '改一下再提交') : '提交（回车）'}
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  // 完成
  const choiceTotal = session.choiceRight + session.choiceWrong
  const spellTotal = session.spellRight + session.spellWrong
  return (
    <div className="study-wrap">
      {header}
      <div className="card" style={{ padding: 32, maxWidth: 680, width: '100%' }}>
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <div style={{ fontSize: 52 }}>🎉</div>
          <h2 style={{ margin: '8px 0 4px', fontSize: 22 }}>今天的 {words.length} 个词全部完成</h2>
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>
            背单词 → 选择题 → 拼写，三关都过了
            {testWords.length < words.length && ` · 选择题 / 拼写各抽了 ${testWords.length} 题`}
          </p>
        </div>

        <div className="stat-grid" style={{ marginBottom: 20 }}>
          <div className="stat">
            <div className="stat-value">{words.length}</div>
            <div className="stat-label">本批词数</div>
          </div>
          <div className="stat">
            <div className="stat-value" style={{ color: 'var(--brand-text)' }}>
              {choiceTotal ? Math.round((session.choiceRight / choiceTotal) * 100) : 0}%
            </div>
            <div className="stat-label">选择题正确率</div>
          </div>
          <div className="stat">
            <div className="stat-value" style={{ color: 'var(--green)' }}>
              {spellTotal ? Math.round((session.spellRight / spellTotal) * 100) : 0}%
            </div>
            <div className="stat-label">拼写正确率</div>
          </div>
          <div className="stat">
            <div className="stat-value" style={{ color: 'var(--red)' }}>
              {session.choiceWrong + session.spellWrong}
            </div>
            <div className="stat-label">错题（已进错词本）</div>
          </div>
        </div>

        <div className="row" style={{ justifyContent: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button className="btn btn-primary" onClick={begin}>
            再来一批
          </button>
          <button
            className="btn btn-ghost"
            onClick={() => {
              reset()
              window.scrollTo({ top: 0 })
            }}
          >
            换个范围
          </button>
        </div>
      </div>
    </div>
  )
}
