// Conciliação lê o PDF do extrato de conta do Mercado Pago (que não oferece OFX): monta um PDF de exemplo no mesmo
// formato (nomes fictícios), sobe na Conciliação e confere: movimentos, descrição em várias linhas e partida na virada
// da página, saldo final gravado como "saldo no app do banco", PDF repetido não duplica, soma errada é recusada,
// e a outra janela vê as linhas novas sem recarregar.
// Uso: npx vite build -c vite.config.teste.ts && node testes/extrato-pdf.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const srv = spawn('npx', ['vite', 'preview', '-c', 'vite.config.teste.ts', '--port', '4186', '--strictPort'], { stdio: 'ignore' })
await new Promise((r) => setTimeout(r, 2500))
const base = 'http://localhost:4186/'
const falhas = []
const ok = (cond, txt) => { console.log((cond ? '✓ ' : '✗ ') + txt); if (!cond) falhas.push(txt) }
const pasta = mkdtempSync(join(tmpdir(), 'extrato-pdf-'))

// Monta o HTML do extrato com posições em pt (como o do Mercado Pago) e imprime em PDF pelo Chromium.
// movimentos: [data, [linhas da descrição], id, valor, saldo]; quebra = índice do movimento cuja descrição começa
// no fim da página 1 e termina na página 2.
const reais = (v) => 'R$ ' + v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
function htmlExtrato(movs, saldoIni, saldoFim, quebra) {
  const t = (x, y, s) => `<div style="position:absolute;left:${x}pt;top:${y}pt">${s}</div>`
  const cab = (y) => t(40, y, 'Data') + t(89, y, 'Descrição') + t(197, y, 'ID da operação') + t(312, y, 'Valor') + t(384, y, 'Saldo')
  let pg1 = t(300, 20, 'EXTRATO DE CONTA') + t(290, 40, 'Periodo: De 01-12-2026 al 09-12-2026')
    + t(44, 80, 'Saldo inicial:') + t(100, 80, reais(saldoIni)) + t(330, 80, 'Saldo final:') + t(380, 80, reais(saldoFim)) + cab(150)
  let pg2 = cab(30)
  let y = 185
  movs.forEach(([data, desc, id, valor, saldo], i) => {
    if (i === quebra) {
      // começo da descrição no pé da página 1, resto e a linha do movimento no topo da página 2
      desc.slice(0, -1).forEach((d, k) => { pg1 += t(89, 520 + k * 12, d) })
      pg2 += t(40, 60, data) + t(89, 60, desc.at(-1)) + t(197, 60, id) + t(300, 60, reais(valor)) + t(370, 60, reais(saldo))
      y = 95
      return
    }
    const alvo = i > quebra ? (s) => { pg2 += s } : (s) => { pg1 += s }
    alvo(t(40, y, data) + t(197, y, id) + t(300, y, reais(valor)) + t(370, y, reais(saldo)))
    desc.forEach((d, k) => alvo(t(89, y + (k - (desc.length - 1) / 2) * 12, d)))
    y += 35
  })
  const pagina = (s) => `<div style="position:relative;width:420pt;height:595pt;page-break-after:always;font:7.5pt sans-serif">${s}</div>`
  return `<html><body style="margin:0">${pagina(pg1)}${pagina(pg2 + t(30, 540, 'Data de geração: 10-12-2026'))}</body></html>`
}
const movs = [
  ['03-12-2026', ['Rendimentos'], '1754000000001', 0.01, 8.35],
  ['04-12-2026', ['Pix recebido EMPRESA', 'EXEMPLO'], '190000000001', 300, 308.35],
  ['06-12-2026', ['Pagamento com Pix PADARIA', 'DO BAIRRO DE EXEMPLO', 'LTDA'], '190000000002', -20, 288.35],
  ['07-12-2026', ['Pagamento de conta BANCO', 'FICTICIO', 'HABITACAO'], '190000000003', -100, 188.35],
  ['08-12-2026', ['Pix enviado Fulano de', 'Tal'], '190000000004', -88.35, 100],
]
async function gerarPdf(browser, nome, lista, saldoIni, saldoFim) {
  const p = await browser.newPage()
  await p.setContent(htmlExtrato(lista, saldoIni, saldoFim, 3))
  const arq = join(pasta, nome)
  writeFileSync(arq, await p.pdf({ width: '560px', height: '794px', printBackground: false }))
  await p.close()
  return arq
}

const browser = await chromium.launch()
try {
  const certo = await gerarPdf(browser, 'certo.pdf', movs, 8.34, 100)
  const errado = await gerarPdf(browser, 'errado.pdf', movs.map((m, i) => i === 2 ? [m[0], m[1], '190000000099', -21, m[4]] : m), 8.34, 100)

  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } })
  const a = await ctx.newPage()
  await a.goto(base + '#conciliacao')
  await a.evaluate(() => {
    localStorage.clear()
    const s = {
      contas: [{ id: 2, nome: 'Mercado Pago', ativa: true, ordem: 1, saldo_banco: 344.83, saldo_banco_em: '2026-12-07' }],
      categorias: [{ id: 5, nome: 'Mercado', tipo: 'SAIDA', secao: 'Pagamentos', ordem: 1, arquivada: false, cor: null }],
      lancamentos: [],
      // um movimento do PDF já estava no sistema (mesmo ID da operação): não pode duplicar
      extrato_linhas: [{ id: 1, conta_id: 2, fitid: '1754000000001', data: '2026-12-03', valor: 0.01, descricao: 'Rendimentos', lancamento_id: null, ignorada: false, dividida: false }],
    }
    for (const [t, v] of Object.entries(s)) localStorage.setItem('sim_' + t, JSON.stringify(v))
    sessionStorage.clear()
  })
  await a.reload()
  await a.locator('input[type=date]').first().fill('2026-12-01')
  const b = await ctx.newPage()
  await b.goto(base + '#conciliacao')
  await b.locator('text=Rendimentos').first().waitFor()

  await a.setInputFiles('input[type=file]', errado)
  await a.locator('p.sub', { hasText: 'Não consegui ler' }).waitFor({ timeout: 15000 })
  ok(await a.locator('p.sub', { hasText: 'a soma não bate em 06/12/2026' }).count() === 1, 'PDF com soma errada é recusado e diz onde')
  ok(await a.locator('td', { hasText: 'PADARIA' }).count() === 0, 'nada do PDF errado foi gravado')

  await a.setInputFiles('input[type=file]', certo)
  await a.locator('p.sub', { hasText: 'movimentos no arquivo' }).waitFor({ timeout: 15000 })
  const msg = await a.locator('p.sub', { hasText: 'movimentos no arquivo' }).textContent()
  ok(msg.includes('5 movimentos no arquivo (até 09/12/2026): 4 novos, 1 já estavam'), `mensagem da importação (${msg})`)
  await a.locator('td', { hasText: 'Pix enviado Fulano de Tal' }).waitFor({ timeout: 4000 }).catch(() => {})
  ok(msg.includes('Saldo do banco: 100,00 no fim de 09/12/2026'), 'mensagem diz o saldo final gravado')
  ok(await a.locator('td', { hasText: 'Pagamento com Pix PADARIA DO BAIRRO DE EXEMPLO LTDA' }).count() === 1, 'descrição de três linhas junta')
  ok(await a.locator('td', { hasText: 'Pagamento de conta BANCO FICTICIO HABITACAO' }).count() === 1, 'descrição partida na virada da página junta')
  ok(await a.locator('td', { hasText: 'Pix enviado Fulano de Tal' }).count() === 1, 'movimento depois da virada da página')
  ok(await a.locator('text=no fim de 09/12/2026').count() >= 1, 'saldo no app do banco passa a 09/12/2026')
  const linhas = await a.evaluate(() => JSON.parse(localStorage.getItem('sim_extrato_linhas')))
  ok(linhas.length === 5 && linhas.filter((l) => l.fitid === '1754000000001').length === 1, `5 linhas no extrato, sem repetir o que já estava (${linhas.length})`)
  ok(linhas.find((l) => l.fitid === '190000000004')?.valor === -88.35, 'valor negativo com centavos')

  await b.locator('td', { hasText: 'Pix enviado Fulano de Tal' }).waitFor({ timeout: 4000 }).catch(() => {})
  ok(await b.locator('td', { hasText: 'Pix enviado Fulano de Tal' }).count() === 1, 'a outra janela vê as linhas novas sem recarregar')

  await a.setInputFiles('input[type=file]', certo)
  await a.locator('p.sub', { hasText: '0 novos' }).waitFor({ timeout: 15000 })
  ok((await a.evaluate(() => JSON.parse(localStorage.getItem('sim_extrato_linhas')).length)) === 5, 'subir o mesmo PDF de novo não duplica')
  await a.screenshot({ path: 'testes/extrato-pdf.png' })
} catch (e) { falhas.push(String(e)); console.log('✗ ' + e) } finally { await browser.close(); srv.kill() }
console.log(falhas.length ? `\n${falhas.length} falha(s)` : '\nTudo certo.')
process.exit(falhas.length ? 1 : 0)
