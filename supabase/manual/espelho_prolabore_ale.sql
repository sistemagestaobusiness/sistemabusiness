-- Sistema Business · liga "Prolabore Ale" (Business) à entrada "Ale" do controle pessoal, conta Mercado Pago
-- Rodar DEPOIS da migração 0009_transferencia_pessoal. Rodar 2x não duplica.
-- Para outro sócio/outra linha: troque os nomes abaixo (o espaço de destino precisa ser da própria pessoa).
insert into public.espelhos (categoria_origem_id, categoria_destino_id, conta_destino_id)
select o.id, d.id, c.id
  from public.categorias o
  join public.categorias d on d.nome = 'Ale' and d.tipo = 'ENTRADA' and d.espaco_id <> o.espaco_id
  join public.contas c on c.nome = 'Mercado Pago' and c.espaco_id = d.espaco_id
 where o.espaco_id = 1 and o.nome = 'Prolabore Ale' and o.tipo = 'SAIDA'
on conflict (categoria_origem_id) do nothing;

-- conferência: uma linha, Business > Prolabore Ale → Pessoal > Ale (Mercado Pago)
select eo.nome as de_espaco, o.nome as de_linha, ed.nome as para_espaco, d.nome as para_linha, c.nome as conta, x.ativo
  from public.espelhos x
  join public.categorias o on o.id = x.categoria_origem_id join public.espacos eo on eo.id = o.espaco_id
  join public.categorias d on d.id = x.categoria_destino_id join public.espacos ed on ed.id = d.espaco_id
  left join public.contas c on c.id = x.conta_destino_id;
