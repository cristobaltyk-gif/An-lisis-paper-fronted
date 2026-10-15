const BASE = import.meta.env.VITE_API_URL || '/api'
const KEY  = import.meta.env.VITE_API_KEY  || ''

const headers = () => ({
  'Content-Type': 'application/json',
  'X-API-Key': KEY,
})

export async function analyzeByDoi(doi) {
  const r = await fetch(`${BASE}/analyze/doi`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ doi }),
  })
  if (!r.ok) {
    const err = await r.json().catch(() => ({}))
    throw new Error(err.detail || `Error ${r.status}`)
  }
  return r.json()
}

export async function analyzeByText(text, doi = null) {
  const r = await fetch(`${BASE}/analyze/text`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ text, doi }),
  })
  if (!r.ok) {
    const err = await r.json().catch(() => ({}))
    throw new Error(err.detail || `Error ${r.status}`)
  }
  return r.json()
}

// ── Revisión crítica de manuscrito subido (modo "Subir archivo") ──

async function errorDe(r) {
  const err = await r.json().catch(() => ({}))
  return new Error(err.detail || `Error ${r.status}`)
}

// Sube el archivo y sigue el progreso por etapas (streaming SSE).
// onProgress recibe { stage, pct, message }. Devuelve el informe en español.
export async function reviewFile(file, { onProgress } = {}) {
  const form = new FormData()
  form.append('file', file)

  // Sin Content-Type: el navegador arma el multipart con su boundary
  const r = await fetch(`${BASE}/review/file`, {
    method: 'POST',
    headers: { 'X-API-Key': KEY },
    body: form,
  })
  if (!r.ok) throw await errorDe(r)

  const reader = r.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let review = null

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop()

    for (const line of lines) {
      if (!line.startsWith('data: ')) continue   // ignora latidos (": latido") y líneas vacías
      const raw = line.slice(6).trim()
      if (raw === '[DONE]') continue
      let evt
      try { evt = JSON.parse(raw) } catch { continue }
      if (evt.type === 'progress') onProgress?.(evt)
      else if (evt.type === 'result') review = evt.review
      else if (evt.type === 'error') throw new Error(evt.message || 'Error en la revisión')
    }
  }

  if (!review) throw new Error('La conexión se cortó antes de terminar el informe. Intenta de nuevo.')
  return review
}

// Traduce al inglés un informe ya aprobado
export async function translateReview(review) {
  const r = await fetch(`${BASE}/review/translate`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ review }),
  })
  if (!r.ok) throw await errorDe(r)
  const data = await r.json()
  return data.review
}

// Genera el PDF del informe y lo descarga ('es' | 'en')
export async function downloadReviewPdf(review, lang = 'es') {
  const r = await fetch(`${BASE}/review/pdf`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ review, lang }),
  })
  if (!r.ok) throw await errorDe(r)

  const blob = await r.blob()
  const disp = r.headers.get('Content-Disposition') || ''
  const match = disp.match(/filename="?([^"]+)"?/)
  const nombre = match ? match[1] : `revision_${lang}.pdf`

  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = nombre
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

export async function pacientesQuery(query, { onPapersMeta, onText, onSearching, onAnalyzing } = {}) {
  onSearching?.()

  const r = await fetch(`${BASE}/pacientes/chat`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ query }),
  })

  if (!r.ok) {
    const err = await r.json().catch(() => ({}))
    throw new Error(err.detail || `Error ${r.status}`)
  }

  const reader = r.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break

    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop()

    for (const line of lines) {
      if (!line.startsWith('data: ')) continue
      const raw = line.slice(6).trim()
      if (raw === '[DONE]') return

      try {
        const parsed = JSON.parse(raw)
        if (parsed.type === 'papers_meta') {
          onAnalyzing?.()
          onPapersMeta?.(parsed.papers, parsed.score_ponderado ?? null)
        } else if (parsed.type === 'text') {
          onText?.(parsed.text)
        }
      } catch {
        // chunk inválido, ignorar
      }
    }
  }
}
  
