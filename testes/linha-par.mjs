// Linhas com par (migração 0012): no pessoal, o Pix da Business que foi para a Cora passa para a entrada "Cora" e a
// saída "Cora" (Custo Consultoria) do mesmo valor e data aparece sozinha. As duas não passam pelo extrato do Mercado Pago.
// Três janelas ao vivo: A em Lançamentos, B em Conciliação, C no Fluxo.
// Uso: npx vite build -c vite.config.teste.ts && node testes/linha-par.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import { spawn } from 'node:child_process'

const srv = spawn('npx', ['vite', 'preview', '-c', 'vite.config.teste.ts', '--port', '4188', '--strictPort'], { stdio: 'ignore' })
await new Promise((r) => setTimeout(r, 2500))
const base = 'http://localhost:4188/'
const falhas = []
const ok = (cond, txt) => { console.log((cond ? '✓ ' : '✗ ') + txt); if (!cond) falhas.push(txt) }
const espera = (p, fn, arg) => p.waitForFunction(fn, arg, { timeout: 4000 }).then(() => true).catch(() => false)
const browser = await chromium.launch()
try {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 900 } })
  const a = await ctx.newPage(), b = await ctx.newPage(), c = await ctx.newPage()
  await a.goto(base + '#lancamentos')
  const d0 = new Date().toISOString().slice(0, 10)
  await a.evaluate((d0) => {
    localStorage.clear()
    const s = {
      contas: [{ id: 1, nome: 'Mercado Pago', ativa: true, ordem: 1, saldo_banco: null, saldo_banco_em: null }],
      categorias: [
        { id: 1, nome: 'Ale', tipo: 'ENTRADA', secao: 'Receitas', ordem: 20, arquivada: false, cor: null },
        { id: 2, nome: 'Cora', tipo: 'ENTRADA', secao: 'Receitas', ordem: 25, arquivada: false, cor: null, sem_extrato: true, par_categoria_id: 3 },
        { id: 3, nome: 'Cora', tipo: 'SAIDA', secao: 'Custo Consultoria', ordem: 420, arquivada: false, cor: null, sem_extrato: true },
        { id: 4, nome: 'Alimentação', tipo: 'SAIDA', secao: 'Custo Consultoria', ordem: 400, arquivada: false, cor: null }],
      lancamentos: [{ id: 1, data: d0, valor: 500, categoria_id: 1, descricao: 'Business: TRANSF ENVIADA PIX', status: 'REALIZADO', versao: 1, excluido_em: null, recorrencia_id: null, conta_id: 1, espelho_de: 99 }],
      extrato_linhas: [{ id: 1, conta_id: 1, fitid: 'e1', data: d0, valor: -10, descricao: 'Padaria', lancamento_id: null, ignorada: false, dividida: false }],
    }
    for (const [t, v] of Object.entries(s)) localStorage.setItem('sim_' + t, JSON.stringify(v))
    localStorage.setItem('business_fluxo_modo', 'dias')
  }, d0)
  await a.reload()
  await b.goto(base + '#conciliacao'); await c.goto(base + '#fluxo')
  await b.locator('h3', { hasText: 'Lançamentos que o extrato não mostra' }).waitFor()
  ok(await b.locator('tr', { hasText: 'Business: TRANSF ENVIADA PIX' }).count() === 1, 'B: Pix em "Ale" que o extrato não mostra aparece embaixo')

  // A muda a linha do fluxo para a entrada "Cora"
  await a.locator('tbody tr', { hasText: 'Business: TRANSF ENVIADA PIX' }).locator('td').nth(3).click()
  await a.selectOption('.janela label:has-text("Linha do fluxo") select', '2')
  await a.click('.janela >> text=Salvar')
  ok(await espera(a, () => document.querySelectorAll('tbody tr').length >= 2 && [...document.querySelectorAll('tbody tr')].filter((t) => t.textContent.includes('Cora')).length === 2),
    'A: aparecem a entrada e a saída "Cora" na hora')
  const ls = await a.evaluate(() => JSON.parse(localStorage.getItem('sim_lancamentos')))
  const par = ls.find((l) => l.par_de === 1)
  ok(par && par.categoria_id === 3 && par.valor === 500 && par.data === d0, 'saída Cora com o mesmo valor e data')
  ok(await espera(b, () => !document.body.innerText.includes('Business: TRANSF ENVIADA PIX')), 'B: sai de "Lançamentos que o extrato não mostra" (Cora não passa pelo extrato do Mercado Pago)')
  ok(await espera(c, () => [...document.querySelectorAll('th')].filter((t) => t.textContent.trim() === 'Cora').length === 2), 'C: Fluxo mostra as duas linhas Cora')
  await c.screenshot({ path: 'testes/linha-par.png' })

  // A exclui a entrada Cora → a saída vai junto
  b.on('dialog', (d) => d.accept()); a.on('dialog', (d) => d.accept())
  await a.locator('tbody tr', { hasText: 'Business: TRANSF ENVIADA PIX' }).filter({ hasText: 'crédito' }).locator('td').nth(3).click()
  await a.click('.janela >> text=Excluir')
  ok(await espera(a, () => ![...document.querySelectorAll('tbody tr')].some((t) => t.textContent.includes('Cora'))), 'A: excluiu a entrada Cora → a saída some junto')
} catch (e) { falhas.push(String(e)); console.log('✗ ' + e) } finally { await browser.close(); srv.kill() }
console.log(falhas.length ? `\n${falhas.length} falha(s)` : '\nTudo certo.')
process.exit(falhas.length ? 1 : 0)
