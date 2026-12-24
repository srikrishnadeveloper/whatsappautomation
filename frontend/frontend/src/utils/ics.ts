// Minimal RFC 5545 ICS generator for action items (all-day events).

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n')
}

function foldLine(line: string): string {
  // RFC 5545 limits lines to 75 OCTETS, not characters — non-ASCII content
  // (em-dashes, Indian scripts, emoji, all common in WhatsApp-derived text)
  // is multi-byte in UTF-8, so char-count folding produces non-compliant
  // lines (verified live: 75 chars with one em-dash = 77 octets). Fold by
  // encoded octets and never split inside a multi-byte code point.
  const encoder = new TextEncoder()
  if (encoder.encode(line).length <= 75) return line
  const parts: string[] = []
  let current = ''
  let currentBytes = 0
  let budget = 75 // first line may use all 75 octets
  for (const ch of line) { // for..of iterates by code point, never splitting surrogate pairs
    const chBytes = encoder.encode(ch).length
    if (currentBytes + chBytes > budget) {
      parts.push(current)
      current = ''
      currentBytes = 0
      budget = 74 // continuation lines carry a 1-octet space prefix
    }
    current += ch
    currentBytes += chBytes
  }
  if (current) parts.push(current)
  return parts.map((p, i) => (i === 0 ? p : ' ' + p)).join('\r\n')
}

export interface IcsEventInput {
  id: string
  title: string
  description?: string
  dueDate: string // YYYY-MM-DD or ISO
  priority?: string
  status?: string
}

export function actionItemsToIcs(items: IcsEventInput[], productName = 'MindLine'): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//${productName}//Action Items//EN`,
    'CALSCALE:GREGORIAN',
  ]
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  for (const item of items) {
    const day = String(item.dueDate).slice(0, 10).replace(/-/g, '')
    if (!/^\d{8}$/.test(day)) continue
    const uid = `${item.id}@mindline-action-items`
    const descParts: string[] = []
    if (item.description) descParts.push(item.description)
    if (item.priority) descParts.push(`Priority: ${item.priority}`)
    if (item.status) descParts.push(`Status: ${item.status}`)
    lines.push(
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${day}`,
      `SUMMARY:${escapeIcsText(item.title)}`,
    )
    if (descParts.length) lines.push(`DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`)
    if (item.status === 'completed') lines.push('STATUS:COMPLETED')
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return lines.map(foldLine).join('\r\n') + '\r\n'
}

export function downloadIcs(items: IcsEventInput[], filename = 'action-items.ics'): void {
  const ics = actionItemsToIcs(items)
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
