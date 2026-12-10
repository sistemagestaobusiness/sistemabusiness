-- Sistema Business · leva para o pessoal as transferências já conciliadas desde uma data (uma vez só)
-- Rodar DEPOIS de 0009 e de espelho_prolabore_ale.sql. Rodar 2x não duplica (cada uma fica ligada à sua origem).
select count(*) as levadas from (
  select public.fn_sincronizar_espelho(l.id)
    from public.lancamentos l join public.espelhos x on x.categoria_origem_id = l.categoria_id and x.ativo
   where l.status = 'CONCILIADO' and l.excluido_em is null and l.data >= date '2026-10-01'
     and public.fn_eh_transferencia_conciliada(l.id)
   order by l.data, l.id) s;
