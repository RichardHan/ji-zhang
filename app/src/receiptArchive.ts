import { Capacitor } from '@capacitor/core'
import { nativeReceipts, receiptPlugin } from './receiptInput'

/**
 * Original receipt photos, kept only in this app's private storage on the phone (never uploaded,
 * removed when the app is uninstalled). See ReceiptArchive.java for the file layout.
 */
export const receiptArchive = {
  available: nativeReceipts,
  /** URL the WebView can show for a file path returned by the native side. */
  url: (path: string) => Capacitor.convertFileSrc(path),
  async list(): Promise<{ kept: Map<string, string>; pending: Map<string, string> }> {
    const kept = new Map<string, string>()
    const pending = new Map<string, string>()
    if (!nativeReceipts) return { kept, pending }
    const result = await receiptPlugin.listReceipts()
    for (const item of result.kept ?? []) kept.set(item.id, Capacitor.convertFileSrc(item.path))
    for (const item of result.pending ?? []) pending.set(item.token, Capacitor.convertFileSrc(item.path))
    return { kept, pending }
  },
  async keep(token: string, id: string): Promise<string | undefined> {
    if (!nativeReceipts) return
    const result = await receiptPlugin.keepReceipt({ token, id })
    return result.kept && result.path ? Capacitor.convertFileSrc(result.path) : undefined
  },
  async discard(token: string): Promise<void> {
    if (nativeReceipts) await receiptPlugin.discardReceipt({ token })
  },
  async remove(id: string): Promise<void> {
    if (nativeReceipts) await receiptPlugin.deleteReceipt({ id })
  },
  async prune(keep: string[]): Promise<void> {
    if (nativeReceipts) await receiptPlugin.pruneReceipts({ keep })
  },
}
