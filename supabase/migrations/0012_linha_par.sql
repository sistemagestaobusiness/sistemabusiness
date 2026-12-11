-- Sistema Business · 0012 · linha do fluxo com par (ex.: Cora) e linha que não passa pelo extrato
-- Pedido do Alexandre (10/12/2026): o Pix da Business que vai para a conta PJ da Cora (usada para as despesas da
-- consultoria) é retirada dele e também despesa da consultoria. No pessoal ficam duas linhas "Cora": uma de entrada
-- (Receitas) e uma de saída (Custo Consultoria). Lançou na entrada Cora → a saída Cora do mesmo valor e data aparece
-- sozinha (o saldo do Mercado Pago não muda). As duas não passam pelo extrato do Mercado Pago (sem_extrato): não se
-- ligam sozinhas a ele e não aparecem em "Lançamentos que o extrato não mostra".
--  * categorias.par_categoria_id: a linha par (só no mesmo controle); lancamentos.par_de: o lançamento que gerou o par.
--  * Mudou data, valor, situação ou lixeira no lançamento → o par acompanha. Saiu da linha com par → o par vai para a lixeira.

alter table public.categorias add column par_categoria_id bigint references public.categorias(id),
                              add column sem_extrato boolean not null default false;
alter table public.lancamentos add column par_de bigint unique references public.lancamentos(id);

create or replace function public.tg_par_lancamento() returns trigger
language plpgsql security definer set search_path = public as $$
declare pc bigint; p public.lancamentos;
begin
  select k.par_categoria_id into pc from public.categorias k join public.categorias q on q.id = k.par_categoria_id
   where k.id = new.categoria_id and q.espaco_id = new.espaco_id and q.tipo <> k.tipo;
  select * into p from public.lancamentos where par_de = new.id;
  if pc is null or new.excluido_em is not null then
    if p.id is not null and p.excluido_em is null then update public.lancamentos set excluido_em = now() where id = p.id; end if;
    return null;
  end if;
  if p.id is null then
    insert into public.lancamentos (data, valor, categoria_id, conta_id, descricao, status, par_de)
    values (new.data, new.valor, pc, new.conta_id, coalesce(new.descricao, 'par de lançamento'), new.status, new.id);
  elsif (p.data, p.valor, p.categoria_id, p.status, p.excluido_em) is distinct from (new.data, new.valor, pc, new.status, null) then
    update public.lancamentos set data = new.data, valor = new.valor, categoria_id = pc, status = new.status, excluido_em = null where id = p.id;
  end if;
  return null;
end $$;
create trigger lancamentos_par after insert or update of data, valor, categoria_id, status, excluido_em on public.lancamentos
  for each row when (new.par_de is null) execute function public.tg_par_lancamento();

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
    -- a linha do fluxo fica a que a pessoa escolheu (ex.: passou de "Ale" para "Cora")
    if m.excluido_em is null and m.status <> 'CONCILIADO' and (m.data, m.valor) is distinct from (o.data, o.valor) then
      update public.lancamentos set data = o.data, valor = o.valor where id = m.id;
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

create or replace function public.fn_pares_da_linha(p_linha bigint) returns setof bigint
language sql stable security definer set search_path = public as $$
  select l.id
    from public.extrato_linhas e
    join public.lancamentos l on l.espaco_id = e.espaco_id
    join public.categorias k on k.id = l.categoria_id
   where e.id = p_linha and e.lancamento_id is null and not e.dividida and not e.ignorada and e.conciliar_auto
     and l.excluido_em is null and l.status in ('REALIZADO', 'CONCILIADO') and l.extrato_linha_id is null
     and (l.conta_id is null or l.conta_id = e.conta_id)
     and l.valor = abs(e.valor) and (k.tipo = 'ENTRADA') = (e.valor > 0)
     and abs(l.data - e.data) <= 3 and not k.sem_extrato
     and not exists (select 1 from public.extrato_linhas x where x.lancamento_id = l.id)
$$;

create or replace function public.fn_pares_do_lancamento(p_lanc bigint) returns setof bigint
language sql stable security definer set search_path = public as $$
  select e.id
    from public.lancamentos l
    join public.categorias k on k.id = l.categoria_id
    join public.extrato_linhas e on e.espaco_id = l.espaco_id
   where l.id = p_lanc and l.excluido_em is null and l.status in ('REALIZADO', 'CONCILIADO') and l.extrato_linha_id is null
     and not exists (select 1 from public.extrato_linhas x where x.lancamento_id = l.id)
     and e.lancamento_id is null and not e.dividida and not e.ignorada and e.conciliar_auto
     and (l.conta_id is null or l.conta_id = e.conta_id)
     and l.valor = abs(e.valor) and (k.tipo = 'ENTRADA') = (e.valor > 0)
     and abs(l.data - e.data) <= 3 and not k.sem_extrato
$$;

revoke execute on function public.tg_par_lancamento(), public.fn_sincronizar_espelho(bigint),
  public.fn_pares_da_linha(bigint), public.fn_pares_do_lancamento(bigint) from public, anon, authenticated;
