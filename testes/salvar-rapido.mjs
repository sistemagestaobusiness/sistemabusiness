// Botão Salvar responde no clique: mostra "Salvando…", trava e não grava em dobro com clique repetido,
// mesmo com o servidor demorando (atraso simulado de 1,5 s). Duas janelas, como o Realtime.
// Uso: npx vite build -c vite.config.teste.ts && node testes/salvar-rapido.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import { spawn } from 'node:child_process'

const srv = spawn('npx', ['vite', 'preview', '-c', 'vite.config.teste.ts', '--port', '4181', '--strictPort'], { stdio: 'ignore' })
await new Promise((r) => setTimeout(r, 2500))
const base = 'http://localhost:4181/'
const falhas = []
const ok = (cond, txt) => { console.log((cond ? '✓ ' : '✗ ') + txt); if (!cond) falhas.push(txt) }
const browser = await chromium.launch()
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  const a = await ctx.newPage()
  await a.goto(base + '#lancamentos')
  const hoje = new Date().toISOString().slice(0, 10)
  await a.evaluate((hoje) => {
    localStorage.clear()
    localStorage.setItem('sim_categorias', JSON.stringify([
      { id: 1, nome: 'Cliente Teste', tipo: 'ENTRADA', secao: 'Clientes', ordem: 1, arquivada: false, cor: null },
      { id: 3, nome: 'Aluguel', tipo: 'SAIDA', secao: 'Pagamentos', ordem: 3, arquivada: false, cor: null },
    ]))
    localStorage.setItem('sim_lancamentos', JSON.stringify([
      { id: 900, data: hoje, valor: 100, categoria_id: 1, descricao: 'receita teste', status: 'PREVISTO', versao: 1, recorrencia_id: null, excluido_em: null },
    ]))
  }, hoje)
  await a.reload()
  const b = await ctx.newPage(); await b.goto(base + '#lancamentos')
  await a.waitForSelector('text=+ Novo lançamento')
  await a.evaluate(() => localStorage.setItem('sim_atraso', '1500'))
  const qtd = () => a.evaluate(() => JSON.parse(localStorage.getItem('sim_lancamentos')).filter((l) => l.descricao === 'aluguel sala').length)

  // 1. lançamento novo, dois cliques seguidos no Salvar
  await a.click('text=+ Novo lançamento')
  await a.selectOption('.janela select >> nth=0', { label: 'Aluguel' })
  await a.fill('.janela input[placeholder^="1.234,56"]', '1.000,00')
  await a.fill('.janela label:has-text("Descrição") input', 'aluguel sala')
  const botao = a.locator('.janela .acoes button:not(.link)')
  const t0 = Date.now()
  await botao.click()
  await botao.click({ force: true, timeout: 500 }).catch(() => {})
  const texto = await botao.textContent().catch(() => '')
  ok(texto === 'Salvando…' && Date.now() - t0 < 1000, `no clique o botão já mostra "${texto}"`)
  ok(await botao.isDisabled().catch(() => false), 'botão travado enquanto grava')
  await a.locator('.janela').waitFor({ state: 'detached', timeout: 6000 }).catch(() => {})
  ok(await a.locator('.janela').count() === 0, 'gravou e fechou a janela')
  await new Promise((r) => setTimeout(r, 2000))
  ok(await qtd() === 1, `clique repetido não grava em dobro (${await qtd()} gravado)`)
  await b.locator('tr', { hasText: 'aluguel sala' }).waitFor({ timeout: 6000 }).catch(() => {})
  ok(await b.locator('tr', { hasText: 'aluguel sala' }).count() === 1, 'apareceu sozinho na outra janela')

  // 2. edição com dois cliques: não dá o aviso falso de "alterado por outra pessoa"
  await a.locator('tr', { hasText: 'receita teste' }).locator('td').nth(3).click()
  await a.fill('.janela input[placeholder^="1.234,56"]', '250')
  await botao.click()
  await botao.click({ force: true, timeout: 500 }).catch(() => {})
  await a.locator('.janela').waitFor({ state: 'detached', timeout: 6000 }).catch(() => {})
  ok(await a.locator('.janela').count() === 0 && await a.locator('text=alterado por outra pessoa').count() === 0, 'edição com clique repetido grava uma vez, sem aviso falso')
  await b.waitForFunction(() => [...document.querySelectorAll('tbody tr')].some((t) => t.textContent.includes('receita teste') && t.textContent.includes('250,00')), null, { timeout: 6000 }).catch(() => {})
  ok((await b.locator('tbody tr', { hasText: 'receita teste' }).textContent()).includes('250,00'), 'edição apareceu sozinha na outra janela')

  // 3. Fluxo e Cadastros: mesmo botão "Salvando…"
  await a.goto(base + '#fluxo'); await a.waitForSelector('.grade')
  await a.locator('.grade td.cel').first().click()
  await a.fill('.janela input[placeholder^="1.234,56"]', '10')
  await botao.click()
  ok(await botao.textContent() === 'Salvando…', 'Fluxo: botão mostra "Salvando…"')
  await a.locator('.janela').waitFor({ state: 'detached', timeout: 6000 }).catch(() => {})
  await a.goto(base + '#cadastros'); await a.waitForSelector('text=Clientes')
  const form = a.locator('form.bloco')
  await form.locator('input').first().fill('Cliente Novo')
  const bc = form.locator('.acoes button:not(.link)')
  await bc.click()
  ok(await bc.textContent() === 'Salvando…', 'Cadastros: botão mostra "Salvando…"')
  await a.screenshot({ path: 'testes/salvar-rapido.png' })
} catch (e) { falhas.push(String(e)); console.log('✗ ' + e) } finally { await browser.close(); srv.kill() }
console.log(falhas.length ? `\n${falhas.length} falha(s)` : '\nTudo certo.')
process.exit(falhas.length ? 1 : 0)
