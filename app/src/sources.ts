import type { ReviewSource } from './types'

/** Display names of where a record came from (ReviewSource kind, sheet column I). */
export const sourceLabels = {
  manual: '手動輸入',
  'ai-text': 'AI 文字解析',
  voice: '語音輸入',
  location: '停留建議',
  video: '影片記帳',
  photo: '收據照片',
  invoice: '電子發票／收據',
  'mail-invoice': '郵件發票',
  'mail-card': '信用卡通知',
  notification: '推播通知',
} satisfies Record<ReviewSource['kind'], string>
