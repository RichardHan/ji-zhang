import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { shallowRef } from 'vue'
import type { InvoiceInput } from './invoice'

export interface InvoiceShare { mail?: boolean; eml?: string; subject?: string; text?: string; error?: string }
export const sharedInvoice = shallowRef<InvoiceShare>()
// Share sheet (#13): free-form text that is neither a mail nor a receipt, and screenshots/photos.
/** original: token of the untouched image kept on the phone; sha256: hash of the shared file. */
export interface SharedImage { preview?: string; text?: string; error?: string; original?: string; sha256?: string }
export interface ImageShare { images: SharedImage[]; skipped?: number }
export const sharedText = shallowRef<InvoiceShare>()
export const sharedImages = shallowRef<ImageShare>()
export const sharedMail = shallowRef<InvoiceShare>()
export const nativeReceipts = Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('ReceiptPhoto')
export const receiptPlugin = registerPlugin<{
  /** original: token of the untouched photo kept on the phone until the record is confirmed or discarded. */
  select(options: { camera: boolean }): Promise<{ preview?: string; text?: string; original?: string } | undefined>
  select(options: { invoice: true; camera: boolean }): Promise<InvoiceInput | undefined>
  keepReceipt(options: { token: string; id: string }): Promise<{ kept: boolean; path?: string }>
  discardReceipt(options: { token: string }): Promise<{ removed: boolean }>
  deleteReceipt(options: { id: string }): Promise<{ removed: boolean }>
  listReceipts(): Promise<{ kept: { id: string; path: string }[]; pending: { token: string; path: string }[] }>
  pruneReceipts(options: { keep: string[] }): Promise<{ removed: number }>
  exportCsv(options: { csv: string; fileName: string; mode: 'share' | 'save' }): Promise<{ shared?: boolean; saved?: boolean }>
  readMailAttachment(options: { data: string; mimeType: string }): Promise<InvoiceInput>
  addListener(name: 'sharedInvoice', callback: (share: InvoiceShare) => void): Promise<PluginListenerHandle>
  addListener(name: 'sharedImages', callback: (share: ImageShare) => void): Promise<PluginListenerHandle>
}>('ReceiptPhoto')
