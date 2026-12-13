import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { shallowRef } from 'vue'
import type { InvoiceInput } from './invoice'

export interface InvoiceShare { mail?: boolean; eml?: string; subject?: string; text?: string; error?: string }
export const sharedInvoice = shallowRef<InvoiceShare>()
// Share sheet (#13): free-form text that is neither a mail nor a receipt, and screenshots/photos.
export interface SharedImage { preview?: string; text?: string; error?: string }
export interface ImageShare { images: SharedImage[]; skipped?: number }
export const sharedText = shallowRef<InvoiceShare>()
export const sharedImages = shallowRef<ImageShare>()
export const sharedMail = shallowRef<InvoiceShare>()
export const nativeReceipts = Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('ReceiptPhoto')
export const receiptPlugin = registerPlugin<{
  select(options: { camera: boolean }): Promise<{ preview?: string; text?: string } | undefined>
  select(options: { invoice: true; camera: boolean }): Promise<InvoiceInput | undefined>
  readMailAttachment(options: { data: string; mimeType: string }): Promise<InvoiceInput>
  addListener(name: 'sharedInvoice', callback: (share: InvoiceShare) => void): Promise<PluginListenerHandle>
  addListener(name: 'sharedImages', callback: (share: ImageShare) => void): Promise<PluginListenerHandle>
}>('ReceiptPhoto')
