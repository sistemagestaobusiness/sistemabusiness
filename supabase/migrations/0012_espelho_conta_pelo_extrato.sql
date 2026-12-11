-- Sistema Business · 0012 · Pix da Business para o sócio: o extrato decide em qual conta caiu
-- Pedido do Alexandre (10/12/2026): o Pix da Business vai para o Mercado Pago OU para a conta PJ da Cora (que ele usa
-- para as despesas da consultoria). O extrato do C6 não diz para qual. Com espelhos.conta_destino_id vazio, a entrada
-- no pessoal nasce SEM conta e se liga sozinha (0010) à linha do extrato da conta em que apareceu (Mercado Pago ou Cora),
-- ficando com a conta dela. O previsto aproveitado também fica sem conta até o extrato confirmar.

create or replace function public.fn_sincronizar_espelho(p_origem bigint) returns void
language plpgsql security definer set search_path = public as $$
declare o public.lancamentos; m public.lancamentos; x public.espelhos; e_desc text; prev bigint; vale boolean; man bigint;
begin
  select * into o from public.lancamentos where id = p_origem;
  if not found then return; end if;
  select * into m from public.lancamentos where espelho_de = p_origem;
  select * into x from public.espelhos where categoria_origem_id = o.categoria_id and ativo;
  vale := x.id is not null and public.fn_eh_transferencia_conciliada(o.id);

  if not vale then
    if m.id is not null then
      if m.excluido_em is null and m.status <> 'CONCILIADO' then
        update public.lancamentos set excluido_em = now(), espelho_de = null where id = m.id;
      else
        update public.lancamentos set espelho_de = null where id = m.id;
      end if;
    end if;
    return;
  end if;

  if m.id is not null then
    -- já existe: acompanha a origem, a não ser que o pessoal já tenha conferido com o extrato dele
    -- ou que a pessoa tenha mandado a entrada para a lixeira
    if m.excluido_em is null and m.status <> 'CONCILIADO'
       and (m.data, m.valor, m.categoria_id, m.conta_id) is distinct from (o.data, o.valor, x.categoria_destino_id, coalesce(x.conta_destino_id, m.conta_id)) then
      update public.lancamentos set data = o.data, valor = o.valor, categoria_id = x.categoria_destino_id,
             conta_id = coalesce(x.conta_destino_id, conta_id)
       where id = m.id;
    end if;
    return;
  end if;

  select e.descricao into e_desc from public.extrato_linhas e
   where e.lancamento_id = o.id or e.id = o.extrato_linha_id limit 1;

  -- já lançado à mão no pessoal (realizado/conciliado, mesmo valor, até 3 dias): é esse, só liga
  select l.id into man from public.lancamentos l
   where l.categoria_id = x.categoria_destino_id and l.status in ('REALIZADO', 'CONCILIADO') and l.excluido_em is null
     and l.espelho_de is null and l.valor = o.valor and abs(l.data - o.data) <= 3
   order by abs(l.data - o.data), l.id limit 1;
  if man is not null then
    update public.lancamentos set espelho_de = o.id where id = man;
    return;
  end if;

  -- previsto do mesmo valor na linha de destino, perto da data: vira o realizado
  select l.id into prev from public.lancamentos l
   where l.categoria_id = x.categoria_destino_id and l.status = 'PREVISTO' and l.excluido_em is null
     and l.espelho_de is null and l.valor = o.valor and abs(l.data - o.data) <= 7
   order by abs(l.data - o.data), l.id limit 1;

  if prev is not null then
    update public.lancamentos set data = o.data, status = 'REALIZADO', espelho_de = o.id,
           conta_id = x.conta_destino_id,
           descricao = coalesce(descricao || ' · ', '') || 'Business: ' || coalesce(e_desc, o.descricao, 'transferência')
     where id = prev;
  else
    insert into public.lancamentos (data, valor, categoria_id, conta_id, descricao, status, espelho_de)
    values (o.data, o.valor, x.categoria_destino_id, x.conta_destino_id,
            'Business: ' || coalesce(e_desc, o.descricao, 'transferência'), 'REALIZADO', o.id);
  end if;
end $$;
revoke execute on function public.fn_sincronizar_espelho(bigint) from public, anon, authenticated;
