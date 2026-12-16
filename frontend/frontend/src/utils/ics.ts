// Minimal RFC 5545 ICS generator for action items (all-day events).

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n')
}

function foldLine(line: string): string {
  // Fold lines longer than 75 octets per RFC 5545 (approximate with chars)
  if (line.length <= 75) return line
  const parts: string[] = [line.slice(0, 75)]
  let rest = line.slice(75)
  while (rest.length > 0) {
    parts.push(' ' + rest.slice(0, 74))
    rest = rest.slice(74)
  }
  return parts.join('\r\n')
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
