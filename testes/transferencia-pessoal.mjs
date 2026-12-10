// Transferência da Business para o Alexandre, conciliada com o extrato, entra sozinha no controle pessoal dele
// na mesma data (migração 0009). Duas janelas: A na Conciliação da Business, B nos Lançamentos do Pessoal,
// e C no Fluxo do Pessoal. B e C mudam na hora, sem recarregar. Desfazer a conciliação tira a entrada do pessoal.
// (As regras de acesso de verdade são do banco, testadas no Postgres local.)
// Uso: npx vite build -c vite.config.teste.ts && node testes/transferencia-pessoal.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import { spawn } from 'node:child_process'

const srv = spawn('npx', ['vite', 'preview', '-c', 'vite.config.teste.ts', '--port', '4186', '--strictPort'], { stdio: 'ignore' })
await new Promise((r) => setTimeout(r, 2500))
const base = 'http://localhost:4186/'
const falhas = []
const ok = (cond, txt) => { console.log((cond ? '✓ ' : '✗ ') + txt); if (!cond) falhas.push(txt) }
const espera = (p, fn, arg) => p.waitForFunction(fn, arg, { timeout: 4000 }).then(() => true).catch(() => false)
const browser = await chromium.launch()
try {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 900 } })
  const a = await ctx.newPage(), b = await ctx.newPage(), c = await ctx.newPage()
  await a.goto(base + '#conciliacao')
  const dia = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
  const hoje = dia(0)
  await a.evaluate(({ hoje, depois }) => {
    localStorage.clear()
    const s = {
      espacos: [{ id: 1, nome: 'Business' }, { id: 2, nome: 'Pessoal Alexandre' }],
      contas: [{ id: 1, nome: 'C6', ativa: true, ordem: 1, espaco_id: 1, saldo_banco: null, saldo_banco_em: null },
        { id: 2, nome: 'Mercado Pago', ativa: true, ordem: 1, espaco_id: 2, saldo_inicial: 0, data_inicial: '2019-01-01' }],
      categorias: [
        { id: 1, nome: 'Prolabore Ale', tipo: 'SAIDA', secao: 'Pagamentos', ordem: 1, arquivada: false, cor: '#f4b183', espaco_id: 1 },
        { id: 2, nome: 'Prolabore Rodrigo', tipo: 'SAIDA', secao: 'Pagamentos', ordem: 2, arquivada: false, cor: '#ffe699', espaco_id: 1 },
        { id: 3, nome: 'Ale', tipo: 'ENTRADA', secao: 'Receitas', ordem: 1, arquivada: false, cor: null, espaco_id: 2 }],
      espelhos: [{ id: 1, categoria_origem_id: 1, categoria_destino_id: 3, conta_destino_id: 2, ativo: true }],
      // previsto da planilha pessoal, mesmo valor, 3 dias depois: deve virar o realizado (sem duplicar)
      lancamentos: [{ id: 1, data: depois, valor: 2500, categoria_id: 3, descricao: null, status: 'PREVISTO', versao: 1, excluido_em: null, espaco_id: 2 }],
      extrato_linhas: [
        { id: 1, conta_id: 1, fitid: 'p1', data: hoje, valor: -2500, descricao: 'TRANSF ENVIADA PIX', lancamento_id: null, ignorada: false, dividida: false, espaco_id: 1 },
        { id: 2, conta_id: 1, fitid: 'p2', data: hoje, valor: -400, descricao: 'TRANSF ENVIADA PIX', lancamento_id: null, ignorada: false, dividida: false, espaco_id: 1 }],
    }
    for (const [t, v] of Object.entries(s)) localStorage.setItem('sim_' + t, JSON.stringify(v))
    localStorage.setItem('business_fluxo_modo', 'dias')
    localStorage.setItem('business_espaco', '1')
  }, { hoje, depois: dia(3) })
  await a.reload()
  await a.locator('text=TRANSF ENVIADA PIX').first().waitFor()
  // B e C abrem no Pessoal (o espaço é lido ao abrir a janela)
  await a.evaluate(() => localStorage.setItem('business_espaco', '2'))
  await b.goto(base + '#lancamentos')
  await c.goto(base + '#fluxo')
  await b.locator('td', { hasText: 'previsto' }).first().waitFor()
  await c.locator('th', { hasText: 'Ale' }).first().waitFor()
  const linhasB = () => b.locator('tbody tr', { has: b.locator('td', { hasText: '2.500,00' }) }).count()
  ok(await linhasB() === 1, 'Pessoal começa com 1 previsto de 2.500,00')

  // A: o Pix de 400 vai para o Rodrigo → nada no pessoal
  const linha400 = a.locator('tr', { has: a.locator('td', { hasText: '400,00' }) })
  await linha400.locator('button.chip', { hasText: 'Prolabore Rodrigo' }).click()
  await a.waitForTimeout(600)
  ok(await b.locator('text=Business: TRANSF').count() === 0, 'pró-labore do Rodrigo não vai para o pessoal')

  // A: o Pix de 2.500 é do Alexandre → entra no pessoal na data de hoje, sem recarregar B
  const linha2500 = a.locator('tr', { has: a.locator('td', { hasText: '2.500,00' }) })
  await linha2500.locator('button.chip', { hasText: 'Prolabore Ale' }).click()
  ok(await espera(b, () => document.body.innerText.includes('Business: TRANSF ENVIADA PIX')), 'B (Lançamentos do Pessoal) mostra a entrada na hora')
  const hojeBR = hoje.split('-').reverse().join('/')
  const linhaB = b.locator('tbody tr', { hasText: 'Business: TRANSF ENVIADA PIX' })
  ok((await linhaB.textContent()).includes(hojeBR), `entrada com a data em que saiu da Business (${hojeBR})`)
  ok(/realizado/i.test(await linhaB.textContent()), 'entrada fica "realizado" (falta conferir com o extrato do pessoal)')
  ok(await linhasB() === 1, 'usou o previsto de 2.500,00: não duplicou')
  const sim = await b.evaluate(() => JSON.parse(localStorage.getItem('sim_lancamentos')))
  ok(sim.filter((l) => l.espaco_id === 2 && !l.excluido_em).length === 1, 'um lançamento só no pessoal')
  ok(await espera(c, () => document.body.innerText.includes('2.500,00')), 'C (Fluxo do Pessoal) mostra o valor na hora')
  await b.screenshot({ path: 'testes/transferencia-pessoal.png' })

  // A desfaz a conciliação → a entrada sai do pessoal na hora
  await a.locator('label.check input').check()
  await a.locator('tr', { hasText: 'conciliada · Prolabore Ale' }).locator('button', { hasText: 'desfazer' }).click()
  ok(await espera(b, () => !document.body.innerText.includes('Business: TRANSF ENVIADA PIX')), 'desfazer na Business tira a entrada do pessoal na hora')
} catch (e) { falhas.push(String(e)); console.log('✗ ' + e) } finally { await browser.close(); srv.kill() }
console.log(falhas.length ? `\n${falhas.length} falha(s)` : '\nTudo certo.')
process.exit(falhas.length ? 1 : 0)
