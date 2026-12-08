import { useCallback, useRef, useState } from 'react'

// Botão de gravar responde na hora: no clique já mostra "Salvando…" e trava, até o banco responder.
// Sem isso o clique parecia não ter funcionado (cada gravação leva meio segundo ou mais pela internet),
// e o segundo clique mandava a mesma gravação de novo (visto no log de 08/12/2026: duas gravações iguais no mesmo instante).
// A trava fica num ref para valer já no clique seguinte, antes de a tela redesenhar.
export function useGravando() {
  const [gravando, setGravando] = useState(false)
  const trava = useRef(false)
  const gravar = useCallback(async (fn: () => Promise<unknown>) => {
    if (trava.current) return
    trava.current = true
    setGravando(true)
    try { await fn() } finally { trava.current = false; setGravando(false) }
  }, [])
  return { gravando, gravar }
}
