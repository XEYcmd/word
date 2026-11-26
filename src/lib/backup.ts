import { Capacitor } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'

/** 导出学习进度：App 端走系统分享/保存，浏览器端走下载或分享 */
export async function exportProgress(state: unknown): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const json = JSON.stringify(state, null, 2)
  const filename = `word-progress-${new Date().toISOString().slice(0, 10)}.json`

  if (Capacitor.isNativePlatform()) {
    const file = await Filesystem.writeFile({
      path: filename,
      data: json,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    })
    try {
      await Share.share({
        title: '导出背单词进度',
        text: '备份文件可保存到文件管理器或发送到其他设备。',
        files: [file.uri],
        dialogTitle: '保存或分享进度',
      })
    } catch (err) {
      // 用户取消系统分享面板不算失败
      if (err instanceof Error && /cancel/i.test(err.message)) return 'cancelled'
      throw err
    }
    return 'shared'
  }

  // 手机浏览器支持文件分享时优先用系统分享面板（可直接存到“文件”）
  try {
    const file = new File([json], filename, { type: 'application/json' })
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: '导出背单词进度' })
      return 'shared'
    }
  } catch (err) {
    // 用户取消分享不算失败；其他错误继续走下载
    if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled'
  }

  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  // 立即 revoke 在部分浏览器会取消下载，延迟释放
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  return 'downloaded'
}
