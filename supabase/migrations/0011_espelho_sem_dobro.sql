-- Sistema Business · 0011 · Pix da Business não duplica o que já foi lançado à mão no pessoal
-- Visto ao rodar o SQL 16 (10/12/2026): o Pix de 2.500,00 de 01/10 já estava no pessoal, marcado conciliado à mão
-- (sem extrato), e o SQL criou outro. Agora, antes de usar um previsto ou criar, procura na linha de destino um
-- lançamento REALIZADO/CONCILIADO do mesmo valor até 3 dias de distância e só liga a ele.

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
           conta_id = coalesce(x.conta_destino_id, conta_id),
           descricao = coalesce(descricao || ' · ', '') || 'Business: ' || coalesce(e_desc, o.descricao, 'transferência')
     where id = prev;
  else
    insert into public.lancamentos (data, valor, categoria_id, conta_id, descricao, status, espelho_de)
    values (o.data, o.valor, x.categoria_destino_id, x.conta_destino_id,
            'Business: ' || coalesce(e_desc, o.descricao, 'transferência'), 'REALIZADO', o.id);
  end if;
end $$;
revoke execute on function public.fn_sincronizar_espelho(bigint) from public, anon, authenticated;

-- corrige o que o SQL 16 criou em dobro: a entrada criada vai para a lixeira e a lançada à mão fica ligada à Business
do $$
declare m record; man bigint; n int := 0;
begin
  for m in select l.id, l.espelho_de, l.valor, l.data, l.categoria_id from public.lancamentos l
            where l.espelho_de is not null and l.excluido_em is null and l.status <> 'CONCILIADO'
              and l.descricao like 'Business: %' order by l.data, l.id loop
    select x.id into man from public.lancamentos x
     where x.categoria_id = m.categoria_id and x.status in ('REALIZADO', 'CONCILIADO') and x.excluido_em is null
       and x.espelho_de is null and x.valor = m.valor and abs(x.data - m.data) <= 3
     order by abs(x.data - m.data), x.id limit 1;
    if man is not null then
      update public.lancamentos set espelho_de = null, excluido_em = now() where id = m.id;
      update public.lancamentos set espelho_de = m.espelho_de where id = man;
      perform public.fn_auto_conciliar(null, man);
      n := n + 1;
    end if;
  end loop;
  raise notice 'entradas em dobro corrigidas: %', n;
end $$;
