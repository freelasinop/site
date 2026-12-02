-- =====================================================================
-- freelaSinop – dados de exemplo. SÓ PARA TESTE LOCAL / PROJETO DE TESTE.
-- NÃO rode no banco de produção.
-- Pré-requisito: schema.sql já aplicado. No Supabase, crie antes as contas
-- (Authentication > Users) e troque os UUIDs abaixo pelos ids delas.
-- =====================================================================
begin;

-- contas (no Supabase real, estas linhas vêm do cadastro pelo site)
insert into profiles (id, tipo) values
  ('22222222-2222-2222-2222-222222222222', 'contratante'),
  ('11111111-1111-1111-1111-111111111111', 'trabalhador')
on conflict (id) do nothing;

insert into contratantes (id, tipo_doc, nome, documento, responsavel, whatsapp, endereco, lgpd_aceite_em)
values ('22222222-2222-2222-2222-222222222222', 'pj', 'Construtora Exemplo', '11.444.777/0001-61', 'Ana',
        '66999000001', 'Av. das Indústrias, 1200 – Setor Industrial, Sinop-MT', now())
on conflict (id) do nothing;

insert into trabalhadores (id, nome, nascimento, foto_path, whatsapp, cpf, cep, rua, numero, bairro, cidade,
  apresentacao, lgpd_aceite_em)
values ('11111111-1111-1111-1111-111111111111', 'João Exemplo', '1999-03-12', null, '66999991111',
        '529.982.247-25', '78550-000', 'Rua das Castanheiras', '215', 'Jardim Botânico', 'Sinop-MT',
        'Trabalhei 3 anos como servente de obra. Sei fazer massa, carregar laje e montar andaime.', now())
on conflict (id) do nothing;

insert into vagas (contratante_id, funcao, dias, valor_diaria, hora_inicio, hora_fim, endereco, bairro, qtd,
  pagamento, extras, info)
values ('22222222-2222-2222-2222-222222222222', 'Servente de obra',
        array[current_date + 1, current_date + 2], 150, '07:00', '17:00',
        'Av. das Indústrias, 1200', 'Setor Industrial', 3, 'PIX no fim do dia',
        array['EPI fornecido', 'Almoço incluso'], 'Levar bota de segurança.');

commit;
