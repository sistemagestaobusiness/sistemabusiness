-- Sistema Business · conta Cora (PJ da consultoria) no controle pessoal do Alexandre
-- Rodar DEPOIS da migração 0012. Troque SALDO_CORA pelo saldo da Cora no FIM de 30/09/2026 (ex.: 1234.56).
insert into public.contas (nome, saldo_inicial, data_inicial, espaco_id, ordem)
select 'Cora', SALDO_CORA, date '2026-10-01', d.espaco_id, 2
  from public.categorias d join public.espelhos x on x.categoria_destino_id = d.id
 where not exists (select 1 from public.contas c where c.nome = 'Cora' and c.espaco_id = d.espaco_id)
 limit 1;

-- o Pix da Business entra sem conta: o extrato (Mercado Pago ou Cora) decide
update public.espelhos set conta_destino_id = null;

-- os que o extrato ainda não confirmou ficam sem conta e voltam a "realizado" (o de 02/10 estava como previsto)
update public.lancamentos l set conta_id = null, status = 'REALIZADO'
 where l.espelho_de is not null and l.excluido_em is null and l.extrato_linha_id is null
   and not exists (select 1 from public.extrato_linhas e where e.lancamento_id = l.id);

-- conferência
select c.id, c.nome, c.saldo_inicial, c.data_inicial from public.contas c join public.espelhos x on true
  join public.categorias d on d.id = x.categoria_destino_id where c.espaco_id = d.espaco_id order by c.ordem;
select count(*) as pix_sem_conta_ainda from public.lancamentos where espelho_de is not null and excluido_em is null and conta_id is null;
