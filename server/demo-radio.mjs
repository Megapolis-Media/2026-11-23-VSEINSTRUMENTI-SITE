const sampleRate = 22050
const melody = [
  [64, 0.5], [64, 0.5], [64, 1], [64, 0.5], [64, 0.5], [64, 1],
  [64, 0.5], [67, 0.5], [60, 0.75], [62, 0.25], [64, 2],
  [65, 0.5], [65, 0.5], [65, 0.75], [65, 0.25], [65, 0.5],
  [64, 0.5], [64, 0.5], [64, 0.25], [64, 0.25], [67, 0.5], [67, 0.5], [65, 0.5], [62, 0.5], [60, 2]
]

let recording

export function demoRadio() {
  if (recording) return recording
  const tempo = 0.55
  const samples = melody.reduce((total, [, beats]) => total + Math.round(beats * tempo * sampleRate), 0)
  recording = Buffer.alloc(44 + samples * 2)
  recording.write('RIFF', 0)
  recording.writeUInt32LE(recording.length - 8, 4)
  recording.write('WAVEfmt ', 8)
  recording.writeUInt32LE(16, 16)
  recording.writeUInt16LE(1, 20)
  recording.writeUInt16LE(1, 22)
  recording.writeUInt32LE(sampleRate, 24)
  recording.writeUInt32LE(sampleRate * 2, 28)
  recording.writeUInt16LE(2, 32)
  recording.writeUInt16LE(16, 34)
  recording.write('data', 36)
  recording.writeUInt32LE(samples * 2, 40)
  let offset = 44
  for (const [note, beats] of melody) {
    const frequency = 440 * 2 ** ((note - 69) / 12)
    const duration = Math.round(beats * tempo * sampleRate)
    for (let index = 0; index < duration; index++, offset += 2) {
      const time = index / sampleRate
      const angle = 2 * Math.PI * time * frequency
      const envelope = Math.min(1, index / 250, (duration - index) / 1400) * Math.exp(-time * 5)
      const tone = Math.sin(angle) + 0.28 * Math.sin(angle * 2.02) + 0.1 * Math.sin(angle * 3.5)
      recording.writeInt16LE(Math.round(tone * 5500 * envelope), offset)
    }
  }
  return recording
}
