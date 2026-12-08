import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { supabase } from '../lib/supabase'
import { useAoVivo } from '../lib/vivo'
import { espacoId } from '../lib/espaco'
import { dataBR, diasDoMes, isoDia, lerValor, moeda } from '../lib/formato'

import { dados, todas, type Categoria, type Lancamento } from '../lib/tipos'
import { feriado, fimDeSemana, proximoDiaUtil, siglaDia } from '../lib/feriados'
import { useFundo } from '../lib/fundo'
import { useGravando } from '../lib/gravando'

// sábado, domingo e feriado ficam com a coluna cinza (o banco não compensa nesses dias)
const classeDia = (d: string) => (feriado(d) ? 'feriado' : fimDeSemana(d) ? 'fds' : '')

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']

type Modo = 'dias' | 'meses'
const CHAVE_MODO = 'business_fluxo_modo'
const lerModo = (): Modo => { try { return localStorage.getItem(CHAVE_MODO) === 'meses' ? 'meses' : 'dias' } catch { return 'dias' } }

// Duas visões da mesma grade: dia a dia de um mês, ou o ano fechado por mês (para olhar a projeção).
export function Fluxo() {
  const hoje = new Date()
  const [modo, setModoBruto] = useState<Modo>(lerModo)
  const [ano, setAno] = useState(hoje.getFullYear())
  const [mes, setMes] = useState(hoje.getMonth() + 1)
  const [mostrarArquivadas, setMostrarArquivadas] = useState(false)
  const setModo = (m: Modo) => { setModoBruto(m); try { localStorage.setItem(CHAVE_MODO, m) } catch { /* só não lembra */ } }
  const alternar = (
    <span className="alternar">
      <button className={modo === 'dias' ? 'ativo' : ''} onClick={() => setModo('dias')}>Dias</button>
      <button className={modo === 'meses' ? 'ativo' : ''} onClick={() => setModo('meses')}>Meses</button>
    </span>
  )
  const arquivadas = <label className="check"><input type="checkbox" checked={mostrarArquivadas} onChange={(e) => setMostrarArquivadas(e.target.checked)} /> mostrar arquivadas</label>
  return modo === 'dias'
    ? <FluxoDias {...{ ano, setAno, mes, setMes, mostrarArquivadas }} topo={<>{alternar}{arquivadas}</>} />
    : <FluxoMeses mostrarArquivadas={mostrarArquivadas} topo={<>{alternar}{arquivadas}</>}
        abrirMes={(a, m) => { setAno(a); setMes(m); setModo('dias') }} />
}

type PropsDias = { ano: number; setAno: (n: number) => void; mes: number; setMes: (n: number) => void; mostrarArquivadas: boolean; topo: ReactNode }

function FluxoDias({ ano, setAno, mes, setMes, mostrarArquivadas, topo }: PropsDias) {
  const hoje = new Date()
  const [celula, setCelula] = useState<{ categoria: Categoria; dia: string } | null>(null)

  const dias = useMemo(() => diasDoMes(ano, mes), [ano, mes])
  const ini = dias[0], fim = dias[dias.length - 1]

  const cats = useAoVivo(['categorias'], () =>
    dados<Categoria[]>(supabase.from('categorias').select('*').eq('espaco_id', espacoId()).order('ordem')))
  const lancs = useAoVivo(['lancamentos'], () =>
    todas<Lancamento>((de, ate) => supabase.from('lancamentos').select('id,data,valor,categoria_id,descricao,status,versao,recorrencia_id').eq('espaco_id', espacoId())
      .is('excluido_em', null).gte('data', ini).lte('data', fim).order('id').range(de, ate)), [ini, fim])
  // saldo vem do banco: tudo que aconteceu antes do dia 1 do mês, de todas as contas
  const saldoIni = useAoVivo(['lancamentos', 'contas', 'categorias'], () =>
    dados<number>(supabase.rpc('fn_saldo_ate', { p_data: ini, p_espaco: espacoId() })), [ini])

  // saldo do banco no fim de cada dia, calculado no banco a partir do saldo informado e das linhas do extrato
  const banco = useAoVivo(['extrato_linhas', 'contas'], () =>
    dados<{ data: string; saldo: number }[]>(supabase.rpc('fn_saldo_banco', { p_ini: ini, p_fim: fim, p_espaco: espacoId() })), [ini, fim])
  const saldoBanco = useMemo(() => new Map((banco.dados ?? []).map((b) => [b.data, Number(b.saldo)])), [banco.dados])

  const porCelula = useMemo(() => {
    const m = new Map<string, Lancamento[]>()
    for (const l of lancs.dados ?? []) {
      const k = `${l.categoria_id}|${l.data}`
      m.set(k, [...(m.get(k) ?? []), l])
    }
    return m
  }, [lancs.dados])

  // arquivada some da grade; o que ela movimentou no período aparece somado numa linha só ("Arquivadas"),
  // para o total e o saldo continuarem batendo com o que está na tela
  const visiveis = (cats.dados ?? []).filter((c) => mostrarArquivadas || !c.arquivada)
  const arquivadaDe = useMemo(() => new Map((cats.dados ?? []).map((c) => [c.id, c.arquivada])), [cats.dados])
  const somaArquivadas = (dia: string, tipo: 'ENTRADA' | 'SAIDA') => mostrarArquivadas ? 0
    : (lancs.dados ?? []).filter((l) => l.data === dia && arquivadaDe.get(l.categoria_id) && tipoDe.get(l.categoria_id) === tipo).reduce((a, l) => a + Number(l.valor), 0)
  const tipoDe = useMemo(() => new Map((cats.dados ?? []).map((c) => [c.id, c.tipo])), [cats.dados])

  const totalDia = (dia: string, tipo: 'ENTRADA' | 'SAIDA') =>
    (lancs.dados ?? []).filter((l) => l.data === dia && tipoDe.get(l.categoria_id) === tipo).reduce((a, l) => a + Number(l.valor), 0)
  const saldos = useMemo(() => {
    let s = Number(saldoIni.dados ?? 0)
    return dias.map((d) => (s += totalDia(d, 'ENTRADA') - totalDia(d, 'SAIDA')))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dias, lancs.dados, saldoIni.dados, tipoDe])

  const secoes = (tipo: 'ENTRADA' | 'SAIDA') => {
    const lista = visiveis.filter((c) => c.tipo === tipo)
    return [...new Set(lista.map((c) => c.secao))].map((s) => ({ secao: s, cats: lista.filter((c) => c.secao === s) }))
  }
  const hojeIso = isoDia(hoje)
  const erro = cats.erro || lancs.erro || saldoIni.erro || banco.erro

  const linha = (c: Categoria) => {
    const total = dias.reduce((a, d) => a + (porCelula.get(`${c.id}|${d}`) ?? []).reduce((x, l) => x + Number(l.valor), 0), 0)
    return (
      <tr key={c.id} className={c.arquivada ? 'arquivada' : ''} style={c.cor ? { background: c.cor } : undefined}>
        <th className="fixa" style={c.cor ? { background: c.cor } : undefined}>{c.nome}{c.arquivada && <span className="tag">arquivada</span>}</th>
        {dias.map((d) => {
          const ls = porCelula.get(`${c.id}|${d}`) ?? []
          const v = ls.reduce((x, l) => x + Number(l.valor), 0)
          const previsto = ls.length > 0 && ls.every((l) => l.status === 'PREVISTO')
          return (
            <td key={d} className={`cel ${previsto ? 'previsto' : ''} ${d === hojeIso ? 'hoje' : ''} ${classeDia(d)}`}
                onClick={() => setCelula({ categoria: c, dia: d })} title={ls.map((l) => l.descricao).filter(Boolean).join('\n')}>
              {v ? moeda(v) : ''}
            </td>
          )
        })}
        <td className="total">{total ? moeda(total) : ''}</td>
      </tr>
    )
  }

  const blocoTipo = (tipo: 'ENTRADA' | 'SAIDA', titulo: string) => (
    <>
      {secoes(tipo).map(({ secao, cats: cs }) => (
        <tbody key={tipo + secao}>
          <tr className="secao"><th className="fixa" colSpan={1}>{secao}</th><td colSpan={dias.length + 1} /></tr>
          {cs.map(linha)}
        </tbody>
      ))}
      {dias.some((d) => somaArquivadas(d, tipo)) && (
        <tbody>
          <tr className="arquivada">
            <th className="fixa" title="Linhas arquivadas que tiveram movimento no mês. Marque 'mostrar arquivadas' para ver uma a uma.">Arquivadas (somadas)</th>
            {dias.map((d) => { const v = somaArquivadas(d, tipo); return <td key={d} className={classeDia(d)}>{v ? moeda(v) : ''}</td> })}
            <td className="total">{moeda(dias.reduce((a, d) => a + somaArquivadas(d, tipo), 0))}</td>
          </tr>
        </tbody>
      )}
      <tbody>
        <tr className="soma">
          <th className="fixa">{titulo}</th>
          {dias.map((d) => { const v = totalDia(d, tipo); return <td key={d} className={classeDia(d)}>{v ? moeda(v) : ''}</td> })}
          <td className="total">{moeda(dias.reduce((a, d) => a + totalDia(d, tipo), 0))}</td>
        </tr>
      </tbody>
    </>
  )

  return (
    <section>
      <div className="barra">
        <button onClick={() => { if (mes === 1) { setMes(12); setAno(ano - 1) } else setMes(mes - 1) }}>‹</button>
        <strong>{MESES[mes - 1]} / {ano}</strong>
        <button onClick={() => { if (mes === 12) { setMes(1); setAno(ano + 1) } else setMes(mes + 1) }}>›</button>
        <button onClick={() => { setMes(hoje.getMonth() + 1); setAno(hoje.getFullYear()) }}>Hoje</button>
        {topo}
        <span className="legenda"><i className="previsto" /> previsto (projeção) · clique na célula para lançar</span>
      </div>
      {erro && <p className="aviso">Não consegui carregar: {erro}</p>}
      <div className="grade">
        <table>
          <thead>
            <tr><th className="fixa">Saldo inicial: {moeda(Number(saldoIni.dados ?? 0))}</th>
              {dias.map((d) => (
                <th key={d} className={`${d === hojeIso ? 'hoje' : ''} ${classeDia(d)}`} title={feriado(d) ?? undefined}>
                  {d.slice(8)}<small>{feriado(d) ? 'feriado' : siglaDia(d)}</small>
                </th>
              ))}
              <th>Total</th></tr>
          </thead>
          {blocoTipo('ENTRADA', 'Total entradas')}
          {blocoTipo('SAIDA', 'Total pagamentos')}
          <tbody>
            <tr className="saldo">
              <th className="fixa">Saldo</th>
              {saldos.map((s, i) => <td key={dias[i]} className={`${s < 0 ? 'neg' : ''} ${classeDia(dias[i])}`}>{moeda(s)}</td>)}
              <td className="total">{moeda(saldos[saldos.length - 1] ?? 0)}</td>
            </tr>
            <tr className="banco">
              <th className="fixa" title="Saldo do extrato no fim do dia. Informe o saldo do app do banco na Conciliação.">Saldo no banco</th>
              {dias.map((d) => { const b = saldoBanco.get(d); return <td key={d} className={classeDia(d)}>{b === undefined ? '' : moeda(b)}</td> })}
              <td className="total">{(() => { const ult = [...dias].reverse().find((d) => saldoBanco.has(d)); return ult ? moeda(saldoBanco.get(ult)!) : '' })()}</td>
            </tr>
            <tr className="diferenca">
              <th className="fixa" title="Saldo do sistema menos saldo do banco. Diferente de zero: falta, sobra ou valor errado em algum lançamento até esse dia.">Diferença</th>
              {dias.map((d, i) => {
                const b = saldoBanco.get(d)
                if (b === undefined) return <td key={d} className={classeDia(d)} />
                const dif = Math.round((saldos[i] - b) * 100) / 100
                return <td key={d} className={`${classeDia(d)} ${dif !== 0 ? 'dif' : 'ok'}`}>{dif === 0 ? 'ok' : moeda(dif)}</td>
              })}
              <td className="total" />
            </tr>
          </tbody>
        </table>
      </div>
      {celula && (
        <JanelaCelula categoria={celula.categoria} dia={celula.dia}
          lancamentos={porCelula.get(`${celula.categoria.id}|${celula.dia}`) ?? []} fechar={() => setCelula(null)} />
      )}
    </section>
  )
}

type PropsMeses = { mostrarArquivadas: boolean; topo: ReactNode; abrirMes: (ano: number, mes: number) => void }
type Col = { chave: string; ano: number; mes: number }
const CHAVE_INICIO = 'business_fluxo_meses_inicio'

// 12 meses corridos a partir do mês escolhido (padrão: o mês atual, para olhar a projeção),
// mais o total dos 12 meses e o resultado de cada ano que aparece na janela.
// Cada célula é a soma do mês; saldo no fim de cada mês. Clique na célula abre os lançamentos
// daquela linha no mês (mesma janela da visão Dias); clique no cabeçalho do mês leva para o dia a dia.
function FluxoMeses({ mostrarArquivadas, topo, abrirMes }: PropsMeses) {
  const hoje = new Date()
  const [celula, setCelula] = useState<{ categoria: Categoria; mes: string } | null>(null)
  const atual = hoje.getFullYear() * 12 + hoje.getMonth()
  const [inicio, setInicioBruto] = useState<number>(() => {
    try { const v = Number(sessionStorage.getItem(CHAVE_INICIO)); return v > 0 ? v : atual } catch { return atual }
  })
  const setInicio = (n: number) => { setInicioBruto(n); try { sessionStorage.setItem(CHAVE_INICIO, String(n)) } catch { /* só não lembra */ } }
  const cols: Col[] = useMemo(() => Array.from({ length: 12 }, (_, i) => {
    const n = inicio + i, ano = Math.floor(n / 12), mes = (n % 12) + 1
    return { chave: `${ano}-${String(mes).padStart(2, '0')}`, ano, mes }
  }), [inicio])
  const anos = [...new Set(cols.map((c) => c.ano))]
  const ini = `${anos[0]}-01-01`, fim = `${anos[anos.length - 1]}-12-31`
  const chaveAtual = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`

  const cats = useAoVivo(['categorias'], () =>
    dados<Categoria[]>(supabase.from('categorias').select('*').eq('espaco_id', espacoId()).order('ordem')))
  // busca os anos inteiros da janela: as colunas de resultado anual precisam do ano todo
  const lancs = useAoVivo(['lancamentos'], () =>
    todas<Lancamento>((de, ate) => supabase.from('lancamentos').select('id,data,valor,categoria_id,descricao,status,versao,recorrencia_id').eq('espaco_id', espacoId())
      .is('excluido_em', null).gte('data', ini).lte('data', fim).order('id').range(de, ate)), [ini, fim])
  // saldo vem do banco: tudo antes de 1º de janeiro do primeiro ano da janela, de todas as contas
  const saldoIni = useAoVivo(['lancamentos', 'contas', 'categorias'], () =>
    dados<number>(supabase.rpc('fn_saldo_ate', { p_data: ini, p_espaco: espacoId() })), [ini])

  // soma por linha e mês (chave AAAA-MM) e por linha e ano
  const soma = useMemo(() => {
    const m = new Map<string, { v: number; prev: number; n: number; nPrev: number }>()
    const add = (k: string, l: Lancamento) => {
      const x = m.get(k) ?? { v: 0, prev: 0, n: 0, nPrev: 0 }
      x.v += Number(l.valor); x.n++
      if (l.status === 'PREVISTO') { x.prev += Number(l.valor); x.nPrev++ }
      m.set(k, x)
    }
    for (const l of lancs.dados ?? []) {
      add(`${l.categoria_id}|${l.data.slice(0, 7)}`, l)
      add(`${l.categoria_id}|${l.data.slice(0, 4)}`, l)
    }
    return m
  }, [lancs.dados])
  // arquivada some; o movimento dela fica somado na linha "Arquivadas (somadas)"
  const visiveis = (cats.dados ?? []).filter((c) => mostrarArquivadas || !c.arquivada)
  const arquivadas = useMemo(() => {
    const m = new Map<string, number>()
    if (mostrarArquivadas) return m
    const arq = new Map((cats.dados ?? []).map((c) => [c.id, c]))
    for (const l of lancs.dados ?? []) {
      const c = arq.get(l.categoria_id); if (!c?.arquivada) continue
      for (const k of [`${c.tipo}|${l.data.slice(0, 7)}`, `${c.tipo}|${l.data.slice(0, 4)}`]) m.set(k, (m.get(k) ?? 0) + Number(l.valor))
    }
    return m
  }, [cats.dados, lancs.dados, mostrarArquivadas])
  const tipoDe = useMemo(() => new Map((cats.dados ?? []).map((c) => [c.id, c.tipo])), [cats.dados])

  // totais por mês (todos os meses dos anos buscados) e saldo no fim de cada mês
  const porMes = useMemo(() => {
    const t = new Map<string, { ENTRADA: number; SAIDA: number }>()
    for (const l of lancs.dados ?? []) {
      const tipo = tipoDe.get(l.categoria_id); if (!tipo) continue
      const k = l.data.slice(0, 7)
      const x = t.get(k) ?? { ENTRADA: 0, SAIDA: 0 }
      x[tipo] += Number(l.valor); t.set(k, x)
    }
    const saldo = new Map<string, number>()
    let s = Number(saldoIni.dados ?? 0)
    for (const a of anos) for (let m = 1; m <= 12; m++) {
      const k = `${a}-${String(m).padStart(2, '0')}`, x = t.get(k)
      s += (x?.ENTRADA ?? 0) - (x?.SAIDA ?? 0); saldo.set(k, s)
    }
    return { t, saldo }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lancs.dados, tipoDe, saldoIni.dados, ini, fim])
  const doMes = (k: string, tipo: 'ENTRADA' | 'SAIDA') => porMes.t.get(k)?.[tipo] ?? 0
  const doAno = (a: number, tipo: 'ENTRADA' | 'SAIDA') => [...porMes.t].filter(([k]) => k.startsWith(`${a}-`)).reduce((x, [, v]) => x + v[tipo], 0)
  const dos12 = (tipo: 'ENTRADA' | 'SAIDA') => cols.reduce((x, c) => x + doMes(c.chave, tipo), 0)

  const secoes = (tipo: 'ENTRADA' | 'SAIDA') => {
    const lista = visiveis.filter((c) => c.tipo === tipo)
    return [...new Set(lista.map((c) => c.secao))].map((s) => ({ secao: s, cats: lista.filter((c) => c.secao === s) }))
  }
  const erro = cats.erro || lancs.erro || saldoIni.erro
  const vazio = (v: number) => (v ? moeda(v) : '')
  const nCols = cols.length + 1 + anos.length

  const linha = (c: Categoria) => {
    const total = cols.reduce((x, k) => x + (soma.get(`${c.id}|${k.chave}`)?.v ?? 0), 0)
    return (
      <tr key={c.id} className={c.arquivada ? 'arquivada' : ''} style={c.cor ? { background: c.cor } : undefined}>
        <th className="fixa" style={c.cor ? { background: c.cor } : undefined}>{c.nome}{c.arquivada && <span className="tag">arquivada</span>}</th>
        {cols.map((k) => {
          const x = soma.get(`${c.id}|${k.chave}`)
          const classe = x && x.n === x.nPrev ? 'previsto' : ''
          return (
            <td key={k.chave} className={`cel mes ${classe} ${k.chave === chaveAtual ? 'hoje' : ''}`} onClick={() => setCelula({ categoria: c, mes: k.chave })}
                title={x?.prev && !classe ? `${moeda(x.prev)} ainda previsto` : 'Ver os lançamentos do mês'}>
              {vazio(x?.v ?? 0)}
            </td>
          )
        })}
        <td className="total">{vazio(total)}</td>
        {anos.map((a) => <td key={a} className="total ano">{vazio(soma.get(`${c.id}|${a}`)?.v ?? 0)}</td>)}
      </tr>
    )
  }
  const blocoTipo = (tipo: 'ENTRADA' | 'SAIDA', titulo: string) => (
    <>
      {secoes(tipo).map(({ secao, cats: cs }) => (
        <tbody key={tipo + secao}>
          <tr className="secao"><th className="fixa">{secao}</th><td colSpan={nCols} /></tr>
          {cs.map(linha)}
        </tbody>
      ))}
      {cols.some((k) => arquivadas.get(`${tipo}|${k.chave}`)) && (
        <tbody>
          <tr className="arquivada">
            <th className="fixa" title="Linhas arquivadas que tiveram movimento. Marque 'mostrar arquivadas' para ver uma a uma.">Arquivadas (somadas)</th>
            {cols.map((k) => <td key={k.chave}>{vazio(arquivadas.get(`${tipo}|${k.chave}`) ?? 0)}</td>)}
            <td className="total">{vazio(cols.reduce((x, k) => x + (arquivadas.get(`${tipo}|${k.chave}`) ?? 0), 0))}</td>
            {anos.map((a) => <td key={a} className="total ano">{vazio(arquivadas.get(`${tipo}|${a}`) ?? 0)}</td>)}
          </tr>
        </tbody>
      )}
      <tbody>
        <tr className="soma">
          <th className="fixa">{titulo}</th>
          {cols.map((k) => <td key={k.chave}>{vazio(doMes(k.chave, tipo))}</td>)}
          <td className="total">{moeda(dos12(tipo))}</td>
          {anos.map((a) => <td key={a} className="total ano">{moeda(doAno(a, tipo))}</td>)}
        </tr>
      </tbody>
    </>
  )
  const resultado = (e: number, s: number) => { const r = e - s; return <span className={r < 0 ? 'neg' : ''}>{moeda(r)}</span> }
  const ultimo = cols[cols.length - 1]

  return (
    <section>
      <div className="barra">
        <button onClick={() => setInicio(inicio - 1)} title="Um mês para trás">‹</button>
        <strong>{MESES[cols[0].mes - 1].slice(0, 3)}/{cols[0].ano} a {MESES[ultimo.mes - 1].slice(0, 3)}/{ultimo.ano}</strong>
        <button onClick={() => setInicio(inicio + 1)} title="Um mês para frente">›</button>
        <button onClick={() => setInicio(atual)}>Hoje</button>
        {topo}
        <span className="legenda"><i className="previsto" /> mês todo previsto · clique no valor para ver os lançamentos, no mês para ver dia a dia</span>
      </div>
      {erro && <p className="aviso">Não consegui carregar: {erro}</p>}
      <div className="grade">
        <table className="meses">
          <thead>
            <tr><th className="fixa">Saldo inicial: {moeda(porMes.saldo.get(`${cols[0].ano - (cols[0].mes === 1 ? 1 : 0)}-${String(cols[0].mes === 1 ? 12 : cols[0].mes - 1).padStart(2, '0')}`) ?? Number(saldoIni.dados ?? 0))}</th>
              {cols.map((k) => <th key={k.chave} className={`clicavel ${k.chave === chaveAtual ? 'hoje' : ''}`} onClick={() => abrirMes(k.ano, k.mes)}
                title="Abrir o mês dia a dia">{MESES[k.mes - 1].slice(0, 3)}/{String(k.ano).slice(2)}</th>)}
              <th>12 meses</th>
              {anos.map((a) => <th key={a} className="ano">Ano {a}</th>)}</tr>
          </thead>
          {blocoTipo('ENTRADA', 'Total entradas')}
          {blocoTipo('SAIDA', 'Total pagamentos')}
          <tbody>
            <tr className="soma">
              <th className="fixa">Resultado</th>
              {cols.map((k) => <td key={k.chave}>{resultado(doMes(k.chave, 'ENTRADA'), doMes(k.chave, 'SAIDA'))}</td>)}
              <td className="total">{resultado(dos12('ENTRADA'), dos12('SAIDA'))}</td>
              {anos.map((a) => <td key={a} className="total ano">{resultado(doAno(a, 'ENTRADA'), doAno(a, 'SAIDA'))}</td>)}
            </tr>
            <tr className="saldo">
              <th className="fixa">Saldo no fim do mês</th>
              {cols.map((k) => { const v = porMes.saldo.get(k.chave) ?? 0; return <td key={k.chave} className={v < 0 ? 'neg' : ''}>{moeda(v)}</td> })}
              <td className="total">{moeda(porMes.saldo.get(ultimo.chave) ?? 0)}</td>
              {anos.map((a) => { const v = porMes.saldo.get(`${a}-12`) ?? 0; return <td key={a} className={`total ano ${v < 0 ? 'neg' : ''}`} title={`Saldo em 31/12/${a}`}>{moeda(v)}</td> })}
            </tr>
          </tbody>
        </table>
      </div>
      {celula && (
        <JanelaCelula categoria={celula.categoria} mes={celula.mes}
          lancamentos={(lancs.dados ?? []).filter((l) => l.categoria_id === celula.categoria.id && l.data.startsWith(celula.mes))
            .sort((a, b) => a.data.localeCompare(b.data) || a.id - b.id)}
          fechar={() => setCelula(null)} />
      )}
    </section>
  )
}

// A janela recebe os lançamentos AO VIVO: se o Rodrigo lançar na mesma célula, aparece aqui sem fechar a janela.
// Serve às duas visões: célula de um dia (visão Dias) ou de um mês inteiro (visão Meses, com a data de cada lançamento).
type PropsJanela = { categoria: Categoria; lancamentos: Lancamento[]; fechar: () => void } & ({ dia: string; mes?: never } | { mes: string; dia?: never })
function JanelaCelula({ categoria, dia: diaFixo, mes, lancamentos, fechar }: PropsJanela) {
  const fundo = useFundo(fechar)
  const hojeIso = isoDia(new Date())
  // na visão Meses o lançamento novo começa em hoje (se for este mês) ou no dia 1º
  const diaPadrao = diaFixo ?? (hojeIso.startsWith(mes!) ? hojeIso : `${mes}-01`)
  const [data, setData] = useState(diaPadrao)
  const dia = diaFixo ?? data
  const [editando, setEditando] = useState<Lancamento | null>(null)
  const [valor, setValor] = useState('')
  const [descricao, setDescricao] = useState('')
  const [status, setStatus] = useState<Lancamento['status']>(() => (diaPadrao <= hojeIso ? 'REALIZADO' : 'PREVISTO'))
  const [msg, setMsg] = useState('')

  const editar = (l: Lancamento) => { setEditando(l); setData(l.data); setValor(moeda(Number(l.valor))); setDescricao(l.descricao ?? ''); setStatus(l.status); setMsg('') }
  const limpar = () => { setEditando(null); setData(diaPadrao); setValor(''); setDescricao(''); setMsg('') }
  const [ano, m] = (mes ?? '').split('-').map(Number)

  const { gravando, gravar } = useGravando()
  const salvar = (e: FormEvent) => { e.preventDefault(); gravar(async () => {
    setMsg('')
    const v = lerValor(valor)
    if (!v) { setMsg('Valor inválido.'); return }
    if (editando) {
      // só grava se ninguém alterou esse lançamento enquanto você editava
      const { data: gravados, error } = await supabase.from('lancamentos')
        .update({ valor: v, descricao: descricao || null, status, ...(mes && data !== editando.data ? { data } : {}) }).eq('id', editando.id).eq('versao', editando.versao).select('id')
      if (error) { setMsg(error.message); return }
      if (!gravados?.length) { setMsg('Esse lançamento foi alterado por outra pessoa enquanto você editava. Confira o valor atual na lista e edite de novo.'); return }
    } else {
      const { error } = await supabase.from('lancamentos').insert({ data: dia, valor: v, categoria_id: categoria.id, descricao: descricao || null, status })
      if (error) { setMsg(error.message); return }
    }
    fechar() // salvou: fecha e volta para a grade
  }) }
  const excluir = (l: Lancamento) => {
    if (gravando || !confirm('Mandar este lançamento para a lixeira?')) return
    gravar(async () => {
      const { error } = await supabase.from('lancamentos').update({ excluido_em: new Date().toISOString() }).eq('id', l.id).eq('versao', l.versao)
      if (error) setMsg(error.message)
      if (editando?.id === l.id) limpar()
    })
  }

  return (
    <div className="fundo" {...fundo}>
      <div className="janela">
        <header><div><strong>{categoria.nome}</strong><span>{mes ? `${MESES[m - 1]}/${ano}` : `${dataBR(dia)} · ${siglaDia(dia)}${feriado(dia) ? ` · ${feriado(dia)}` : ''}`} · {categoria.tipo === 'ENTRADA' ? 'Entrada' : 'Pagamento'}</span></div>
          <button className="link" onClick={fechar}>Fechar</button></header>
        {mes && lancamentos.length > 0 && <p className="sub">{lancamentos.length} lançamento{lancamentos.length > 1 ? 's' : ''} · total {moeda(lancamentos.reduce((a, l) => a + Number(l.valor), 0))}</p>}
        {mes && !lancamentos.length && <p className="sub">Nenhum lançamento nesta linha no mês.</p>}
        {lancamentos.length > 0 && (
          <ul className="lista">
            {lancamentos.map((l) => (
              <li key={l.id} className={editando?.id === l.id ? 'ativo' : ''}>
                {mes && <span className="data">{dataBR(l.data).slice(0, 5)}</span>}
                <span className="valor">{moeda(Number(l.valor))}</span>
                <span className="desc">{l.descricao || '—'}</span>
                <span className={`status s-${l.status.toLowerCase()}`}>{l.status.toLowerCase()}</span>
                <button className="link" onClick={() => editar(l)}>editar</button>
                <button className="link" onClick={() => excluir(l)} disabled={gravando}>excluir</button>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={salvar}>
          <h3>{editando ? 'Editar lançamento' : 'Novo lançamento'}</h3>
          {mes && <label>Data<input type="date" value={data} min={`${mes}-01`} max={diasDoMes(ano, m).at(-1)} onChange={(e) => setData(e.target.value)} required
            disabled={editando?.status === 'CONCILIADO'} title={editando?.status === 'CONCILIADO' ? 'Já conciliado: para mudar a data, desfaça a conciliação' : undefined} /></label>}
          <label>Valor<input value={valor} onChange={(e) => setValor(e.target.value)} placeholder="1.234,56 ou =1000+500" autoFocus required /></label>
          <label>Descrição<input value={descricao} onChange={(e) => setDescricao(e.target.value)} /></label>
          <label>Situação
            <select value={status} onChange={(e) => setStatus(e.target.value as Lancamento['status'])}>
              <option value="PREVISTO">Previsto</option><option value="REALIZADO">Realizado</option><option value="CONCILIADO">Conciliado</option>
            </select>
          </label>
          {status === 'PREVISTO' && proximoDiaUtil(dia) !== dia && <p className="sub">Previsto em dia sem compensação: vai para {dataBR(proximoDiaUtil(dia))}, o próximo dia útil.</p>}
          {msg && <p className="aviso">{msg}</p>}
          <div className="acoes">{editando && <button type="button" className="link" onClick={limpar}>Cancelar edição</button>}<button disabled={gravando}>{gravando ? 'Salvando…' : 'Salvar'}</button></div>
        </form>
      </div>
    </div>
  )
}
