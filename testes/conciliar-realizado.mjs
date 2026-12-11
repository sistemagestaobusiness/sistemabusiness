// Realizado na tela de Lançamentos = conciliado: a linha do extrato com o mesmo valor (até 3 dias) se liga sozinha
// e sai da Conciliação, sem criar outro lançamento (migração 0010). O contrário também aparece: realizado no sistema
// que o extrato não mostra. Duas janelas: A em Lançamentos, B em Conciliação, tudo ao vivo.
// Uso: npx vite build -c vite.config.teste.ts && node testes/conciliar-realizado.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import { spawn } from 'node:child_process'

const srv = spawn('npx', ['vite', 'preview', '-c', 'vite.config.teste.ts', '--port', '4187', '--strictPort'], { stdio: 'ignore' })
await new Promise((r) => setTimeout(r, 2500))
const base = 'http://localhost:4187/'
const falhas = []
const ok = (cond, txt) => { console.log((cond ? '✓ ' : '✗ ') + txt); if (!cond) falhas.push(txt) }
const espera = (p, fn, arg) => p.waitForFunction(fn, arg, { timeout: 4000 }).then(() => true).catch(() => false)
const browser = await chromium.launch()
try {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 900 } })
  const a = await ctx.newPage(), b = await ctx.newPage()
  await a.goto(base + '#lancamentos')
  const dia = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
  await a.evaluate(({ d0, d1, d2 }) => {
    localStorage.clear()
    const L = (id, data, valor, categoria_id, descricao, status) => ({ id, data, valor, categoria_id, descricao, status, versao: 1, excluido_em: null, recorrencia_id: null, conta_id: null })
    const s = {
      contas: [{ id: 1, nome: 'Mercado Pago', ativa: true, ordem: 1, saldo_banco: null, saldo_banco_em: null }],
      categorias: [
        { id: 1, nome: 'Luz', tipo: 'SAIDA', secao: 'Casa', ordem: 1, arquivada: false, cor: null },
        { id: 2, nome: 'Transporte', tipo: 'SAIDA', secao: 'Casa', ordem: 2, arquivada: false, cor: null },
        { id: 3, nome: 'Mercado', tipo: 'SAIDA', secao: 'Casa', ordem: 3, arquivada: false, cor: null }],
      lancamentos: [
        L(1, d0, 333.11, 1, 'luz parte 1', 'PREVISTO'),
        L(2, d1, 80, 2, 'transporte', 'PREVISTO'),
        L(3, d0, 45.9, 3, 'mercado sem extrato', 'REALIZADO'),
        L(4, d1, 999, 3, 'previsto vencido', 'PREVISTO')],
      extrato_linhas: [
        { id: 1, conta_id: 1, fitid: 'e1', data: d0, valor: -333.11, descricao: 'Pagamento com Pix EDP', lancamento_id: null, ignorada: false, dividida: false },
        { id: 2, conta_id: 1, fitid: 'e2', data: d0, valor: -80, descricao: 'Pagamento Newcarespaco', lancamento_id: null, ignorada: false, dividida: false },
        { id: 3, conta_id: 1, fitid: 'e3', data: d2, valor: -12, descricao: 'Padaria', lancamento_id: null, ignorada: false, dividida: false }],
    }
    for (const [t, v] of Object.entries(s)) localStorage.setItem('sim_' + t, JSON.stringify(v))
  }, { d0: dia(0), d1: dia(1), d2: dia(2) })
  await a.reload()
  await b.goto(base + '#conciliacao')
  await b.locator('text=Pagamento com Pix EDP').waitFor()
  ok(await b.locator('tr', { hasText: 'Pagamento com Pix EDP' }).count() === 1, 'B: linha da luz pendente no começo')
  ok(await b.locator('h3', { hasText: 'Lançamentos que o extrato não mostra' }).count() === 1
    && (await b.locator('tr', { hasText: 'mercado sem extrato' }).textContent()).includes('marcado como pago e o banco não mostrou'), 'B: realizado que o extrato não mostra aparece embaixo')
  ok((await b.locator('tr', { hasText: 'previsto vencido' }).textContent()).includes('em aberto e o banco não mostrou'), 'B: previsto no período do extrato que o banco não mostrou também aparece')
  ok((await b.locator('tr', { hasText: 'Pagamento com Pix EDP' }).textContent()).includes('tem lançamento em aberto: conciliar'), 'B: linha do extrato com previsto diz "tem lançamento em aberto: conciliar"')
  ok((await b.locator('tr', { hasText: 'Padaria' }).textContent()).includes('falta criar o lançamento'), 'B: linha do extrato sem lançamento diz "falta criar o lançamento"')
  ok(await b.locator('tr', { hasText: 'luz parte 1' }).count() === 0, 'B: previsto que já é opção de uma linha do extrato não se repete embaixo')

  await b.screenshot({ path: 'testes/conciliar-realizado-antes.png' })
  // A marca a luz como realizado em Lançamentos → em B a linha some sozinha (ligada), sem duplicar
  await a.locator('tbody tr', { hasText: 'luz parte 1' }).locator('td').nth(3).click()
  await a.selectOption('.janela label:has-text("Situação") select', 'REALIZADO')
  await a.click('.janela >> text=Salvar')
  ok(await espera(b, () => ![...document.querySelectorAll('tr')].some((t) => t.textContent.includes('Pagamento com Pix EDP'))), 'B: marcou realizado em A → a linha do extrato sai da Conciliação na hora')
  ok(await espera(a, () => [...document.querySelectorAll('tbody tr')].some((t) => t.textContent.includes('luz parte 1') && t.textContent.includes('conciliado'))), 'A: o lançamento vira "conciliado" sozinho')
  const ls = await a.evaluate(() => JSON.parse(localStorage.getItem('sim_lancamentos')))
  ok(ls.filter((l) => Number(l.valor) === 333.11 && !l.excluido_em).length === 1, 'um lançamento só de 333,11 (não duplicou)')

  // A marca o transporte (1 dia depois) como CONCILIADO à mão → liga com a linha de 80,00 e fica com a data do banco
  await a.locator('tbody tr', { hasText: 'transporte' }).locator('td').nth(3).click()
  await a.selectOption('.janela label:has-text("Situação") select', 'CONCILIADO')
  await a.click('.janela >> text=Salvar')
  ok(await espera(b, () => ![...document.querySelectorAll('tr')].some((t) => t.textContent.includes('Pagamento Newcarespaco'))), 'B: conciliado à mão em A → linha de 80,00 sai da Conciliação')
  const ex = await a.evaluate(() => JSON.parse(localStorage.getItem('sim_extrato_linhas')))
  ok(ex.find((e) => e.fitid === 'e2').lancamento_id === 2, 'linha de 80,00 ligada ao lançamento que já existia')

  // o contrário, ao vivo: A cria um realizado de 12,00 → liga com a padaria; B tira a padaria da lista
  await a.click('text=+ Novo lançamento')
  await a.selectOption('.janela label:has-text("Linha do fluxo") select', '3')
  await a.fill('.janela input[placeholder^="1.234,56"]', '12')
  await a.fill('.janela label:has-text("Descrição") input', 'padaria')
  await a.fill('.janela input[type=date]', dia(2))
  await a.selectOption('.janela label:has-text("Situação") select', 'REALIZADO')
  await a.click('.janela >> text=Salvar')
  ok(await espera(b, () => ![...document.querySelectorAll('tr')].some((t) => t.textContent.includes('Padaria'))), 'B: lançamento novo realizado em A liga com o extrato e a linha sai')
  ok(await b.locator('text=Nada pendente').count() === 1, 'B: nada pendente')

  // B abre o que não aconteceu e exclui → some nas duas telas
  b.on('dialog', (d) => d.accept())
  await b.locator('tr', { hasText: 'mercado sem extrato' }).click()
  await b.click('.janela >> text=Excluir')
  ok(await espera(b, () => !document.body.innerText.includes('mercado sem extrato')), 'B: abrir e excluir tira da lista')
  ok(await espera(a, () => !document.body.innerText.includes('mercado sem extrato')), 'A: some da tela de Lançamentos na hora')
  await b.screenshot({ path: 'testes/conciliar-realizado.png' })
} catch (e) { falhas.push(String(e)); console.log('✗ ' + e) } finally { await browser.close(); srv.kill() }
console.log(falhas.length ? `\n${falhas.length} falha(s)` : '\nTudo certo.')
process.exit(falhas.length ? 1 : 0)
