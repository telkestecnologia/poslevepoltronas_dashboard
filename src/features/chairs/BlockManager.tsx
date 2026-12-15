import { useState, type FormEvent } from 'react'
import type { Branch, ChairOption, ManualBlock } from '../../api'
import { DateField } from '../../components/DateField'
import { dateLabel } from '../../data/orders'
import { branchLabel, chairName } from '../../utils/branches'
import { getMessage } from '../../utils/errors'

export function BlockManager({
  chairs: allChairs,
  blocks: allBlocks,
  branches,
  branchId,
  onCreate,
  onDelete,
}: {
  chairs: ChairOption[]
  blocks: ManualBlock[]
  branches: Branch[]
  /** Filial escolhida no filtro da tela; 'ALL' mostra todas. */
  branchId: string
  onCreate: (data: { chairId: string; start: string; end: string; reason: string }) => Promise<void>
  onDelete: (id: string) => Promise<void>
}) {
  const chairs = branchId === 'ALL' ? allChairs : allChairs.filter(chair => chair.branchId === branchId)
  const blocks = branchId === 'ALL' ? allBlocks : allBlocks.filter(block => chairs.some(chair => chair.id === block.chairId))
  const branch = branches.find(item => item.id === branchId)
  const nameOf = (chair: ChairOption) => chairName(chair.code, branches.find(item => item.id === chair.branchId)?.name)
  const [chosenChairId, setChairId] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Trocou a filial do filtro: a poltrona escolhida antes não vale mais.
  const chairId = chairs.some(chair => chair.id === chosenChairId) ? chosenChairId : ''

  /** Bloqueio de um dia só: o fim acompanha o início até a equipe escolher outro. */
  function changeStart(next: string) {
    setStart(next)
    setError('')
    if (next && (!end || end === start || end < next)) setEnd(next)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!start || !end) { setError('Informe o início e o fim do bloqueio.'); return }
    setBusy(true)
    setError('')
    try {
      await onCreate({ chairId, start, end, reason: reason.trim() })
      setStart('')
      setEnd('')
      setReason('')
    } catch (failure) {
      setError(getMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: string) {
    setBusy(true)
    setError('')
    try {
      await onDelete(id)
    } catch (failure) {
      setError(getMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel block-panel">
      <h2>Bloqueios por período{branch ? ` • ${branchLabel(branch.name)}` : ''}</h2>
      <p>Registre aluguéis já combinados fora do site, manutenção ou transporte. Para um dia só, use a mesma data no início e no fim.</p>
      <form onSubmit={submit} className="block-form admin-only">
        <label>
          Poltrona
          <select value={chairId} onChange={(event) => setChairId(event.target.value)} required>
            <option value="">Selecione</option>
            {chairs.map((chair) => (
              <option key={chair.id} value={chair.id}>
                {nameOf(chair)} · {chair.model}
              </option>
            ))}
          </select>
        </label>
        <label>
          Início
          <DateField label="Início do bloqueio" value={start} onChange={changeStart} />
        </label>
        <label>
          Fim
          <DateField label="Fim do bloqueio" value={end} min={start || undefined} onChange={setEnd} />
        </label>
        <label>
          Motivo
          <input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={200}
            placeholder="Ex.: aluguel por WhatsApp"
            required
          />
        </label>
        <button className="button primary" disabled={busy || chairs.length === 0} type="submit">
          Bloquear período
        </button>
      </form>
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {blocks.length > 0 && (
        <div className="block-list">
          {blocks.map((block) => {
            const chair = allChairs.find(item => item.id === block.chairId)
            return <div key={block.id}>
              <span>
                <strong>
                  {chair ? nameOf(chair) : 'Poltrona removida'}
                </strong>{' '}
                · {block.start === block.end ? dateLabel(block.start) : `${dateLabel(block.start)} a ${dateLabel(block.end)}`} · {block.reason}
              </span>
              <button
                className="table-action admin-only"
                type="button"
                disabled={busy}
                onClick={() => void remove(block.id)}
              >
                Remover
              </button>
            </div>
          })}
        </div>
      )}
    </section>
  )
}
