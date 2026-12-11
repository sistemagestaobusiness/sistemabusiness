// Leitura do extrato em PDF do Mercado Pago ("EXTRATO DE CONTA", colunas Data · Descrição · ID da operação · Valor · Saldo).
// O Mercado Pago não oferece OFX para a conta pessoal. Cada movimento tem uma linha com a data, o ID, o valor e o saldo;
// a descrição pode ocupar várias linhas em volta dela e até começar no fim de uma página e terminar na seguinte.
// O ID da operação vira o fitid (o mesmo que a importação da planilha usou), então subir o mesmo PDF duas vezes não duplica.
// Confere a soma: saldo inicial + cada valor tem de dar o saldo impresso em cada linha; se não der, recusa o arquivo.
import type { Movimento } from './ofx'

export type ItemPdf = { pagina: number; x: number; y: number; texto: string }
export type ExtratoPdf = { movimentos: Movimento[]; de: string | null; ate: string | null; saldoInicial: number | null; saldoFinal: number | null }

const DATA = /^(\d{2})-(\d{2})-(\d{4})$/
const iso = (d: string) => { const m = d.match(DATA)!; return `${m[3]}-${m[2]}-${m[1]}` }
const reais = (s: string): number | null => {
  const m = s.replace(/\s/g, '').match(/^R\$(-?)([\d.]+,\d{2})$/)
  return m ? Number((m[1] + m[2].replace(/\./g, '').replace(',', '.'))) : null
}
const centavos = (v: number) => Math.round(v * 100)

// Abre o PDF no navegador e devolve os pedaços de texto com a posição (pdf.js só é baixado quando alguém sobe um PDF).
export async function itensDoPdf(bytes: ArrayBuffer): Promise<ItemPdf[]> {
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise
  const itens: ItemPdf[] = []
  for (let p = 1; p <= doc.numPages; p++) {
    const conteudo = await (await doc.getPage(p)).getTextContent()
    for (const i of conteudo.items) {
      if (!('str' in i) || !i.str.trim()) continue
      itens.push({ pagina: p, x: i.transform[4], y: i.transform[5], texto: i.str.trim() })
    }
  }
  return itens
}

export function lerMercadoPago(itens: ItemPdf[]): ExtratoPdf {
  const tudo = itens.map((i) => i.texto).join(' ')
  const periodo = tudo.match(/De (\d{2}-\d{2}-\d{4}) al (\d{2}-\d{2}-\d{4})/)
  const depoisDe = (rotulo: string) => {
    const i = itens.findIndex((x) => x.texto.startsWith(rotulo))
    if (i < 0) return null
    const r = reais(itens[i].texto.slice(rotulo.length))
    if (r !== null) return r
    const viz = itens.filter((x) => x.pagina === itens[i].pagina && Math.abs(x.y - itens[i].y) < 2 && x.x > itens[i].x).sort((a, b) => a.x - b.x)[0]
    return viz ? reais(viz.texto) : null
  }
  const saldoInicial = depoisDe('Saldo inicial:')
  const saldoFinal = depoisDe('Saldo final:')

  // cabeçalho da tabela em cada página: posição das colunas
  type Colunas = { y: number; data: number; desc: number; id: number; meioValorSaldo: number }
  const colunas = new Map<number, Colunas>()
  for (const h of itens.filter((i) => i.texto === 'Descrição')) {
    const linha = itens.filter((i) => i.pagina === h.pagina && Math.abs(i.y - h.y) < 2)
    const acha = (t: string) => linha.find((i) => i.texto === t)?.x
    const [data, id, valor, saldo] = [acha('Data'), acha('ID da operação'), acha('Valor'), acha('Saldo')]
    if (data === undefined || id === undefined || valor === undefined || saldo === undefined) continue
    colunas.set(h.pagina, { y: h.y, data, desc: h.x, id, meioValorSaldo: (valor + saldo) / 2 })
  }
  if (!colunas.size) throw new Error('não é o extrato de conta do Mercado Pago (não achei a tabela Data · Descrição · ID da operação · Valor · Saldo)')

  type Ancora = { pagina: number; y: number; data: string; id: string; valor: number; saldo: number; desc: { pagina: number; y: number; texto: string }[] }
  const ancoras: Ancora[] = []
  const descricoes: ItemPdf[] = []
  for (const [pagina, c] of colunas) {
    const daPagina = itens.filter((i) => i.pagina === pagina && i.y < c.y - 2)
    for (const d of daPagina.filter((i) => Math.abs(i.x - c.data) < 4 && DATA.test(i.texto))) {
      const linha = daPagina.filter((i) => Math.abs(i.y - d.y) < 2)
      const id = linha.find((i) => Math.abs(i.x - c.id) < 4 && /^\d+$/.test(i.texto))
      const valores = linha.filter((i) => i.x > c.id + 20 && reais(i.texto) !== null)
      const valor = valores.find((i) => i.x < c.meioValorSaldo)
      const saldo = valores.find((i) => i.x >= c.meioValorSaldo)
      if (!id || !valor || !saldo) throw new Error(`não consegui ler a linha de ${d.texto} na página ${pagina}`)
      ancoras.push({ pagina, y: d.y, data: iso(d.texto), id: id.texto, valor: reais(valor.texto)!, saldo: reais(saldo.texto)!, desc: [] })
    }
    descricoes.push(...daPagina.filter((i) => Math.abs(i.x - c.desc) < 4))
  }
  // ordem do extrato: página e, dentro dela, de cima para baixo
  const ordem = (a: { pagina: number; y: number }, b: { pagina: number; y: number }) => a.pagina - b.pagina || b.y - a.y
  ancoras.sort(ordem)
  if (!ancoras.length) throw new Error('o PDF não tem movimentos')

  // cada pedaço de descrição vai para o movimento da mesma página mais perto na altura; o que fica longe de todos
  // (descrição partida na virada da página) vai para o movimento seguinte, ou o anterior se estiver no topo da página
  for (const t of descricoes.sort(ordem)) {
    const mesmaPagina = ancoras.filter((a) => a.pagina === t.pagina)
    const perto = mesmaPagina.map((a) => ({ a, d: Math.abs(a.y - t.y) })).sort((p, q) => p.d - q.d)[0]
    if (perto && perto.d <= 20) { perto.a.desc.push(t); continue }
    const seguinte = ancoras.find((a) => ordem(t, a) < 0)
    const anterior = [...ancoras].reverse().find((a) => ordem(a, t) < 0)
    const destino = mesmaPagina.length && t.y > mesmaPagina[0].y ? (anterior ?? seguinte) : (seguinte ?? anterior)
    destino?.desc.push(t)
  }

  // confere a soma com o saldo de cada linha
  let saldo = saldoInicial
  for (const a of ancoras) {
    if (saldo !== null && centavos(saldo + a.valor) !== centavos(a.saldo))
      throw new Error(`a soma não bate em ${a.data.split('-').reverse().join('/')} (ID ${a.id}): o arquivo pode estar incompleto`)
    saldo = a.saldo
  }
  if (saldoFinal !== null && saldo !== null && centavos(saldo) !== centavos(saldoFinal))
    throw new Error('o saldo da última linha não bate com o saldo final do extrato')

  const movimentos = ancoras.map((a) => ({
    fitid: a.id, data: a.data, valor: a.valor, documento: null,
    descricao: a.desc.sort(ordem).map((t) => t.texto).join(' ').replace(/\s+/g, ' ').trim(),
  })).filter((m) => m.valor !== 0)
  return { movimentos, de: periodo ? iso(periodo[1]) : null, ate: periodo ? iso(periodo[2]) : null, saldoInicial, saldoFinal }
}
