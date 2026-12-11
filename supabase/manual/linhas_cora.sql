-- Sistema Business · linhas "Cora" no controle pessoal do Alexandre (rodar DEPOIS da migração 0012)
-- Entrada "Cora" em Receitas (retirada que foi para a conta PJ da Cora) com par na saída "Cora" em Custo Consultoria.
with esp as (select d.espaco_id from public.espelhos x join public.categorias d on d.id = x.categoria_destino_id limit 1),
sai as (
  insert into public.categorias (nome, tipo, secao, ordem, espaco_id, sem_extrato)
  select 'Cora', 'SAIDA', 'Custo Consultoria', 420, esp.espaco_id, true from esp
   where not exists (select 1 from public.categorias c where c.nome = 'Cora' and c.espaco_id = esp.espaco_id)
  returning id, espaco_id)
insert into public.categorias (nome, tipo, secao, ordem, espaco_id, sem_extrato, par_categoria_id)
select 'Cora', 'ENTRADA', 'Receitas', 25, sai.espaco_id, true, sai.id from sai;

-- Pix da Business que o extrato do Mercado Pago (importado até a última linha) não mostra = foi para a Cora
update public.lancamentos l set categoria_id = (select c.id from public.categorias c where c.nome = 'Cora' and c.tipo = 'ENTRADA' and c.espaco_id = l.espaco_id),
       status = 'REALIZADO'
 where l.espelho_de is not null and l.excluido_em is null and l.extrato_linha_id is null
   and not exists (select 1 from public.extrato_linhas e where e.lancamento_id = l.id)
   and l.data <= (select max(e.data) from public.extrato_linhas e where e.espaco_id = l.espaco_id);

-- conferência
select k.nome, k.tipo, k.secao, count(l.id) as lancamentos, coalesce(sum(l.valor), 0) as total
  from public.categorias k left join public.lancamentos l on l.categoria_id = k.id and l.excluido_em is null
 where k.nome = 'Cora' group by 1, 2, 3 order by 2;
