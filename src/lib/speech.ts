/** 发音：App 用内置音频，浏览器用 Web Speech API（离线可用） */

/** 只有 App 构建会额外打包 audio/words-us.zip 并解压到 dist-app/audio */
const BUNDLED = import.meta.env.MODE === 'app'
const AUDIO_BASE = `${import.meta.env.BASE_URL}audio/`

let voicesCache: SpeechSynthesisVoice[] = []
let audioIndex: Promise<Map<string, number> | null> | null = null
let currentAudio: HTMLAudioElement | null = null

function refreshVoices() {
  if (typeof window === 'undefined' || !window.speechSynthesis) return
  voicesCache = window.speechSynthesis.getVoices()
}

if (typeof window !== 'undefined' && window.speechSynthesis) {
  refreshVoices()
  window.speechSynthesis.onvoiceschanged = refreshVoices
}

export function hasBundledAudio(): boolean {
  return BUNDLED
}

export function isSpeechSupported(): boolean {
  return BUNDLED || (typeof window !== 'undefined' && 'speechSynthesis' in window)
}

function pickVoice(accent: 'us' | 'uk'): SpeechSynthesisVoice | undefined {
  if (!voicesCache.length) refreshVoices()
  const want = accent === 'uk' ? ['en-GB', 'en_GB'] : ['en-US', 'en_US']
  const other = accent === 'uk' ? ['en-US', 'en_US'] : ['en-GB', 'en_GB']

  const byLang = (langs: string[]) =>
    voicesCache.find((v) => langs.some((l) => v.lang.replace('-', '_').startsWith(l.replace('-', '_'))))

  return byLang(want) ?? byLang(other) ?? voicesCache.find((v) => v.lang.toLowerCase().startsWith('en'))
}

export interface SpeakOptions {
  accent?: 'us' | 'uk'
  rate?: number
  onEnd?: () => void
}

function normalize(text: string) {
  return text.trim().toLowerCase()
}

/** 读取内置音频索引：词 -> 音频下标 */
function loadAudioIndex(): Promise<Map<string, number> | null> {
  if (!BUNDLED) return Promise.resolve(null)
  if (audioIndex) return audioIndex
  audioIndex = fetch(`${AUDIO_BASE}index.json`)
    .then((r) => (r.ok ? r.json() : null))
    .then((list: string[] | null) => {
      if (!Array.isArray(list)) return null
      const map = new Map<string, number>()
      list.forEach((word, i) => {
        const key = normalize(word)
        if (!map.has(key)) map.set(key, i)
      })
      return map
    })
    .catch(() => null)
  return audioIndex
}

async function playBundled(text: string, opts: SpeakOptions): Promise<boolean> {
  const index = await loadAudioIndex()
  const i = index?.get(normalize(text))
  if (i === undefined) return speakWeb(text, opts)

  stopSpeaking()
  const file = `${String(i).padStart(4, '0')}.mp3`
  const audio = new Audio(new URL(AUDIO_BASE + file, document.baseURI).href)
  audio.preload = 'auto'
  audio.playbackRate = Math.min(1.5, Math.max(0.5, opts.rate ?? 0.9))
  ;(audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true
  currentAudio = audio
  audio.onended = () => {
    if (currentAudio === audio) currentAudio = null
    opts.onEnd?.()
  }
  try {
    await audio.play()
    return true
  } catch {
    if (currentAudio === audio) currentAudio = null
    return false
  }
}

/** 浏览器 Web Speech 朗读 */
function speakWeb(text: string, opts: SpeakOptions = {}): boolean {
  if (typeof window === 'undefined' || !window.speechSynthesis || !text) return false
  const { accent = 'us', rate = 0.9, onEnd } = opts
  try {
    window.speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(text)
    const v = pickVoice(accent)
    if (v) u.voice = v
    u.lang = v?.lang ?? (accent === 'uk' ? 'en-GB' : 'en-US')
    u.rate = Math.min(2, Math.max(0.5, rate))
    u.pitch = 1
    if (onEnd) u.onend = () => onEnd()
    window.speechSynthesis.speak(u)
    return true
  } catch {
    return false
  }
}

/** 朗读一个单词/句子。返回是否已发起（内置音频为异步加载）。 */
export function speak(text: string, opts: SpeakOptions = {}): boolean {
  if (!text) return false
  if (BUNDLED) {
    void playBundled(text, opts)
    return true
  }
  return speakWeb(text, opts)
}

export function stopSpeaking() {
  if (currentAudio) {
    currentAudio.pause()
    currentAudio.currentTime = 0
    currentAudio = null
  }
  if (typeof window !== 'undefined' && window.speechSynthesis) window.speechSynthesis.cancel()
}
