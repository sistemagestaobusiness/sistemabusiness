-- Sistema Business · 0010 · lançamento já realizado/conciliado se liga sozinho à linha do extrato
-- Pedido do Alexandre (10/12/2026): ele confirma o realizado pela tela de Lançamentos, mas a linha do extrato
-- continuava solta na Conciliação e, ao clicar lá, era criado outro lançamento (duplicado).
-- Agora "realizado" também vale como "o banco mostra": se existe UM lançamento REALIZADO ou CONCILIADO ainda sem
-- extrato, com o mesmo valor, o mesmo tipo (entrada/saída), a mesma conta (ou sem conta) e até 3 dias de diferença,
-- e ele é o único par possível dos dois lados, os dois são ligados sozinhos (o lançamento fica CONCILIADO, com a
-- data e o valor do banco). Vale ao importar o extrato e ao marcar o lançamento como realizado/conciliado.
-- Se houver dúvida (dois iguais), nada é ligado sozinho: a Conciliação mostra as opções.
-- "Desfazer" na Conciliação desliga essa linha da ligação automática (conciliar_auto = false), senão ela voltaria.

alter table public.extrato_linhas add column conciliar_auto boolean not null default true;

-- lançamentos que podem ser o par da linha do extrato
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
     and abs(l.data - e.data) <= 3
     and not exists (select 1 from public.extrato_linhas x where x.lancamento_id = l.id)
$$;

-- linhas do extrato que podem ser o par do lançamento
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
     and abs(l.data - e.data) <= 3
$$;

-- liga a linha ao lançamento se o par for único dos dois lados; devolve true se ligou
create or replace function public.fn_auto_conciliar(p_linha bigint, p_lanc bigint default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare l bigint; e public.extrato_linhas;
begin
  if p_linha is null then
    if (select count(*) from public.fn_pares_do_lancamento(p_lanc)) <> 1 then return false; end if;
    p_linha := (select public.fn_pares_do_lancamento(p_lanc) limit 1);
  end if;
  select * into e from public.extrato_linhas where id = p_linha for update;
  if (select count(*) from public.fn_pares_da_linha(p_linha)) <> 1 then return false; end if;
  l := (select public.fn_pares_da_linha(p_linha) limit 1);
  if (select count(*) from public.fn_pares_do_lancamento(l)) <> 1 then return false; end if;
  update public.lancamentos set data = e.data, valor = abs(e.valor), status = 'CONCILIADO', conta_id = e.conta_id where id = l;
  update public.extrato_linhas set lancamento_id = l where id = p_linha;
  return true;
end $$;

-- os gatilhos rodam no fim da transação (deferred): a conciliação feita na mão (fn_conciliar,
-- "criar e conciliar", dividir) já terminou e não é atrapalhada
create or replace function public.tg_auto_conciliar_extrato() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.fn_auto_conciliar(new.id);
  return null;
end $$;
create constraint trigger extrato_linhas_auto_conciliar after insert on public.extrato_linhas
  deferrable initially deferred for each row execute function public.tg_auto_conciliar_extrato();

create or replace function public.tg_auto_conciliar_lancamento() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.fn_auto_conciliar(null, new.id);
  return null;
end $$;
create constraint trigger lancamentos_auto_conciliar after insert or update on public.lancamentos
  deferrable initially deferred for each row
  when (new.status in ('REALIZADO', 'CONCILIADO') and new.excluido_em is null and new.extrato_linha_id is null)
  execute function public.tg_auto_conciliar_lancamento();

-- conciliar na mão o par que já foi ligado sozinho não dá erro
create or replace function public.fn_conciliar(p_linha bigint, p_lancamento bigint) returns void
language plpgsql security invoker set search_path = public as $$
declare e public.extrato_linhas; k text;
begin
  if not public.eh_socio() then raise exception 'Sem permissão'; end if;
  select * into e from public.extrato_linhas where id = p_linha for update;
  if not found then raise exception 'Linha do extrato não existe'; end if;
  if e.lancamento_id = p_lancamento then return; end if;
  if e.lancamento_id is not null or e.dividida then raise exception 'Essa linha do extrato já foi conciliada'; end if;
  if exists (select 1 from public.extrato_linhas x where x.lancamento_id = p_lancamento)
     or exists (select 1 from public.lancamentos l where l.id = p_lancamento and l.extrato_linha_id is not null) then
    raise exception 'Esse lançamento já está ligado a outra linha do extrato';
  end if;
  select c.tipo into k from public.lancamentos l join public.categorias c on c.id = l.categoria_id
   where l.id = p_lancamento and l.excluido_em is null;
  if k is null then raise exception 'Lançamento não existe'; end if;
  if (k = 'ENTRADA') <> (e.valor > 0) then
    raise exception 'O extrato é % e o lançamento é %', case when e.valor > 0 then 'crédito' else 'débito' end,
      case when k = 'ENTRADA' then 'entrada' else 'pagamento' end;
  end if;
  update public.lancamentos set data = e.data, valor = abs(e.valor), status = 'CONCILIADO', conta_id = e.conta_id
   where id = p_lancamento;
  update public.extrato_linhas set lancamento_id = p_lancamento, ignorada = false where id = p_linha;
end $$;

-- desfazer: a linha não volta a ser ligada sozinha
create or replace function public.fn_desconciliar(p_linha bigint) returns void
language plpgsql security invoker set search_path = public as $$
declare l bigint;
begin
  if not public.eh_socio() then raise exception 'Sem permissão'; end if;
  select lancamento_id into l from public.extrato_linhas where id = p_linha;
  update public.extrato_linhas set lancamento_id = null, dividida = false, conciliar_auto = false where id = p_linha;
  if l is not null then update public.lancamentos set status = 'REALIZADO' where id = l; end if;
  update public.lancamentos set status = 'REALIZADO', extrato_linha_id = null where extrato_linha_id = p_linha;
end $$;

revoke execute on function public.fn_conciliar(bigint, bigint), public.fn_desconciliar(bigint) from public, anon;
grant execute on function public.fn_conciliar(bigint, bigint), public.fn_desconciliar(bigint) to authenticated;
revoke execute on function public.fn_pares_da_linha(bigint), public.fn_pares_do_lancamento(bigint), public.fn_auto_conciliar(bigint, bigint),
  public.tg_auto_conciliar_extrato(), public.tg_auto_conciliar_lancamento() from public, anon, authenticated;

-- o que já está no sistema: liga as linhas soltas cujo par é único (das mais antigas para as mais novas)
do $$
declare n int := 0; i bigint;
begin
  for i in select id from public.extrato_linhas where lancamento_id is null and not dividida and not ignorada order by data, id loop
    if public.fn_auto_conciliar(i) then n := n + 1; end if;
  end loop;
  raise notice 'linhas do extrato ligadas sozinhas: %', n;
end $$;
