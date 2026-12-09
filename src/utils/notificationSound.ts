// Som curto tocado junto com cada notificação do painel (o navegador nem sempre toca o som do sistema).
let context: AudioContext | null = null

export function playNotificationSound() {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return
    context ??= new Ctor()
    if (context.state === 'suspended') void context.resume()
    const start = context.currentTime
    // Dois toques (880 Hz e 1320 Hz), como um "plim".
    ;[[880, 0], [1320, 0.16]].forEach(([frequency, offset]) => {
      const osc = context!.createOscillator()
      const gain = context!.createGain()
      osc.type = 'sine'
      osc.frequency.value = frequency
      gain.gain.setValueAtTime(0.0001, start + offset)
      gain.gain.exponentialRampToValueAtTime(0.35, start + offset + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.35)
      osc.connect(gain).connect(context!.destination)
      osc.start(start + offset)
      osc.stop(start + offset + 0.4)
    })
  } catch {
    // Sem áudio liberado pelo navegador: a notificação aparece mesmo assim.
  }
}
