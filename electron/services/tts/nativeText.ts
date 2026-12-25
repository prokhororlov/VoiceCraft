// Boson AI's Higgs TTS 3 control vocabulary. Never forward arbitrary model
// tokens (for example chat delimiters), even when they look like controls.
const controls = {
  emotion: ['elation', 'amusement', 'enthusiasm', 'determination', 'pride', 'contentment',
    'affection', 'relief', 'contemplation', 'confusion', 'surprise', 'awe', 'longing',
    'arousal', 'anger', 'fear', 'disgust', 'bitterness', 'sadness', 'shame', 'helplessness'],
  style: ['singing', 'shouting', 'whispering'],
  sfx: ['cough', 'laughter', 'crying', 'screaming', 'burping', 'humming', 'sigh', 'sniff', 'sneeze'],
  prosody: ['speed_very_slow', 'speed_slow', 'speed_fast', 'speed_very_fast', 'pause',
    'long_pause', 'pitch_low', 'pitch_high', 'expressive_low', 'expressive_high']
}
const allowed = new Set(Object.entries(controls).flatMap(([category, values]) =>
  values.map(value => '<|' + category + ':' + value + '|>')))

export function cleanNativeTags(text: string, higgs: boolean) {
  return text.replace(/<[^<>]*>/gu, tag => higgs && allowed.has(tag) ? tag : ' ')
}

export function spokenText(text: string) {
  return cleanNativeTags(text, false).replace(/\s+/gu, ' ').trim()
}

export function higgsLine(text: string, emotion?: string) {
  // An explicit choice in the text takes precedence over the UI's default.
  if (!emotion || !controls.emotion.includes(emotion) || /^(?:<\|[^>]+\|>\s*)*<\|emotion:/.test(text)) return text
  return '<|emotion:' + emotion + '|>' + text
}

// Keep inline controls whole. When a control would have no following speech
// in this chunk, keep it attached to the beginning of the next one.
export function nativeChunks(text: string, limit = 220): string[] {
  if (!Number.isInteger(limit) || limit < 2) throw new RangeError('Invalid chunk length')
  const lines: string[] = []
  let rest = text.replace(/\s+/gu, ' ').trim()
  while (rest.length > limit) {
    // Whitespace between leading controls and the first word is not a
    // usable word boundary. Always include a full code point of speech.
    const leading = rest.match(/^(?:<\|[a-z]+:[a-z_]+\|>\s*)+/u)?.[0].length || 0
    const first = leading + ((rest.codePointAt(leading) || 0) > 0xffff ? 2 : 1)
    if (first >= rest.length) break
    const prefix = rest.slice(0, limit + 1)
    const stop = Math.max(prefix.lastIndexOf('. '), prefix.lastIndexOf('! '), prefix.lastIndexOf('? '))
    let cut = stop >= 35 ? stop + 1 : prefix.lastIndexOf(' ')
    if (cut < first) cut = Math.max(first, /[\uD800-\uDBFF]/.test(rest[limit - 1]) ? limit - 1 : limit)
    const opening = prefix.lastIndexOf('<|', cut - 1)
    if (opening >= first && rest.indexOf('|>', opening) + 2 > cut) cut = opening
    const line = rest.slice(0, cut).replace(/(?:<\|[a-z]+:[a-z_]+\|>\s*)+$/u, '').trimEnd()
    lines.push(line)
    rest = rest.slice(line.length).trimStart()
  }
  if (rest) lines.push(rest)
  return lines
}
