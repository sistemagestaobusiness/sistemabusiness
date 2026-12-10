-- Sistema Business · 0009 · transferência para o sócio vai sozinha para o controle pessoal dele
-- Pedido do Alexandre (10/12/2026): Pix da Business para ele, depois de CONCILIADO com o extrato do banco,
-- entra no controle pessoal dele na mesma data em que saiu da conta da Business.
--
-- Como funciona:
--  * espelhos diz qual linha do fluxo de origem (ex.: Business > Prolabore Ale) vira qual entrada no outro espaço
--    (ex.: Pessoal > Ale, conta Mercado Pago). Só o banco grava nela (SQL Editor): ninguém configura pela tela,
--    então um sócio da Business não consegue mandar nada para o espaço de outra pessoa.
--  * Só conta o que está CONCILIADO e ligado a uma linha do extrato que seja transferência (Pix/TED/DOC/TRANSF).
--    Previsto, realizado sem extrato e pagamento de cartão/boleto na mesma linha do fluxo NÃO vão.
--  * A entrada no pessoal fica REALIZADO (falta conferir com o extrato do pessoal). Se já existe um PREVISTO
--    do mesmo valor até 7 dias de distância na linha de destino, ele é usado (vira realizado) em vez de criar outro.
--    Quando o extrato do pessoal chega, a Conciliação acha a entrada como sugestão certeira: não duplica.
--  * Ligados por lancamentos.espelho_de. Mudou na Business (valor, data, desconciliou, foi para a lixeira,
--    trocou de linha) → o pessoal acompanha. Se o pessoal já estiver conciliado com o extrato dele, não é mexido
--    (o banco dele confirmou), só é desligado. Se a pessoa mandar a entrada do pessoal para a lixeira, ela não volta.

create table public.espelhos (
  id                   bigint generated always as identity primary key,
  categoria_origem_id  bigint not null unique references public.categorias(id),
  categoria_destino_id bigint not null references public.categorias(id),
  conta_destino_id     bigint references public.contas(id),
  ativo                boolean not null default true,
  check (categoria_origem_id <> categoria_destino_id)
);
alter table public.espelhos enable row level security;
revoke all on public.espelhos from anon, authenticated;   -- nenhuma tela lê nem grava
create trigger espelhos_auditoria after insert or update or delete on public.espelhos
  for each row execute function public.tg_auditoria();

alter table public.lancamentos add column espelho_de bigint unique references public.lancamentos(id);

-- é transferência conciliada? (CONCILIADO + linha do extrato de transferência)
create or replace function public.fn_eh_transferencia_conciliada(p_id bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.lancamentos l
      join public.extrato_linhas e on e.lancamento_id = l.id or e.id = l.extrato_linha_id
     where l.id = p_id and l.excluido_em is null and l.status = 'CONCILIADO'
       and e.valor < 0 and e.descricao ~* '(pix|transf|\mted\M|\mdoc\M)')
$$;

-- cria, atualiza ou tira a entrada espelho de um lançamento de origem
create or replace function public.fn_sincronizar_espelho(p_origem bigint) returns void
language plpgsql security definer set search_path = public as $$
declare o public.lancamentos; m public.lancamentos; x public.espelhos; e_desc text; prev bigint; vale boolean;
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

-- gatilhos: lançamento mudou (status, valor, data, linha, lixeira) ou a ligação com o extrato mudou
create or replace function public.tg_espelho_lancamento() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.espelhos x where x.categoria_origem_id in (new.categoria_id, coalesce(old.categoria_id, new.categoria_id)))
     or (tg_op = 'UPDATE' and exists (select 1 from public.lancamentos m where m.espelho_de = new.id)) then
    perform public.fn_sincronizar_espelho(new.id);
  end if;
  return null;
end $$;
create trigger lancamentos_espelho after insert or update of data, valor, categoria_id, status, excluido_em, extrato_linha_id
  on public.lancamentos for each row when (new.espelho_de is null) execute function public.tg_espelho_lancamento();

create or replace function public.tg_espelho_extrato() returns trigger
language plpgsql security definer set search_path = public as $$
declare i bigint;
begin
  for i in select unnest(array[old.lancamento_id, new.lancamento_id])
           union select l.id from public.lancamentos l where l.extrato_linha_id = new.id loop
    if i is not null then perform public.fn_sincronizar_espelho(i); end if;
  end loop;
  return null;
end $$;
create trigger extrato_linhas_espelho after update of lancamento_id, dividida on public.extrato_linhas
  for each row execute function public.tg_espelho_extrato();

revoke execute on function public.fn_eh_transferencia_conciliada(bigint), public.fn_sincronizar_espelho(bigint),
  public.tg_espelho_lancamento(), public.tg_espelho_extrato() from public, anon, authenticated;
