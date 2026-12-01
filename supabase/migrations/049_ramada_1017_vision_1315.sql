-- Migration 049: reservas do quarto "Ramada 1017" (Amenitiz 067f1b17) com
-- check-in ANTES de 01/12/2026 pertencem ao VISION 1315 — não ao RAMADA 1017
--
-- COMO APLICAR: Supabase → SQL Editor → colar este arquivo inteiro → Run.
-- Pode rodar mais de uma vez sem efeito colateral (os WHERE deixam de casar
-- depois da primeira execução). Ordem ideal: deploy do sync (regra em
-- TRANSFERENCIAS_ANUNCIO) primeiro, depois este arquivo.
--
-- O quarto 067f1b17 era o "Vision 1315" (sublocação) e foi renomeado
-- "Ramada 1017" na Amenitiz. O RAMADA 1017 (cadastrado em 01/12/2026) só
-- começou no check-in de 01/12/2026: a reserva 8944011725 é a primeira cobrada
-- como "Hotel Ramada - 1017"; a 9529339808 (22/10) ainda cobra "Hotel Vision
-- 1315" (prints da Amenitiz enviados pelo usuário em 01/12/2026). Novembro não
-- teve reserva (calendário bloqueado).
--
-- Estado encontrado em 01/12/2026 (antes do deploy da regra):
--   · as 10 reservas de set–out/2026 já estavam ligadas ao VISION 1315 (vínculo
--     antigo preservado pelo sync), mas com individual_room_number '1017';
--   · as 2 reservas diretas de setembro estavam com 10% de taxa AlugEasy — o
--     sync não achava o imóvel e caía na regra de administração; o VISION 1315
--     é sublocação, isento (regra de 16/10/2026);
--   · o VISION 1315 estava SEM diária de set e out/2026: o sync diário apaga as
--     diárias do mês e só regrava os imóveis que encontra, e "Ramada 1017" não
--     casava com nenhum cadastro até hoje;
--   · o RAMADA 1017 tinha só as 6 reservas de dezembro (correto).
--
-- Efeito: VISION 1315 ganha set/2026 = 2.723,63 e out/2026 = 1.190,69.
-- Outubro também converge sozinho no sync diário depois do deploy (janela =
-- mês corrente + 2); setembro só por aqui. Os blocos 2 e 4 são proteção: se o
-- sync diário de 02/12 rodar ANTES do deploy, ele leva out/2026 para o RAMADA
-- 1017 — este arquivo devolve as reservas e apaga a diária errada.
--
-- Trigger trg_telegram_reserva não dispara: só reage a cancelamento ou troca
-- de datas, e aqui mudam apartamento_id, taxa, valor e número do quarto.
--
-- IDs: VISION 1315 = e89fa132-b7f1-4bde-8323-c0e568951456
--      RAMADA 1017 = 48735f9d-7f4b-427e-a271-4b68b090ca9e
--      quarto Amenitiz = 067f1b17-1a3d-42ed-b6b7-939e80f7cb94

-- 1) Reserva direta (Alugueasy) de setembro: sublocação é isenta → taxa 0
--    (2 linhas: 6740406814 e 6070070352)
UPDATE amenitiz_reservas
SET taxa_aplicada = 0,
    valor_liquido = valor_bruto
WHERE raw_data->'rooms'->0->>'individual_room_id' = '067f1b17-1a3d-42ed-b6b7-939e80f7cb94'
  AND checkin < '2026-12-01'
  AND plataforma_normalizada = 'Alugueasy'
  AND taxa_aplicada <> 0;

-- 2) Vínculo: tudo antes de 01/12 é do VISION 1315 (0 linhas hoje; proteção)
UPDATE amenitiz_reservas
SET apartamento_id = 'e89fa132-b7f1-4bde-8323-c0e568951456'
WHERE raw_data->'rooms'->0->>'individual_room_id' = '067f1b17-1a3d-42ed-b6b7-939e80f7cb94'
  AND checkin < '2026-12-01'
  AND apartamento_id IS DISTINCT FROM 'e89fa132-b7f1-4bde-8323-c0e568951456';

-- 3) Número do quarto como o sync grava depois da regra (10 linhas)
UPDATE amenitiz_reservas
SET individual_room_number = '1315'
WHERE raw_data->'rooms'->0->>'individual_room_id' = '067f1b17-1a3d-42ed-b6b7-939e80f7cb94'
  AND checkin < '2026-12-01'
  AND individual_room_number = '1017';

-- 4) Diária do RAMADA 1017 antes de dezembro não existe (0 linhas hoje; proteção)
DELETE FROM diarias
WHERE apartamento_id = '48735f9d-7f4b-427e-a271-4b68b090ca9e'
  AND data < '2026-12-01';

-- 5) Diárias de set e out/2026 do VISION 1315, recalculadas das reservas
INSERT INTO diarias (apartamento_id, data, valor, tipo_gestao)
SELECT apartamento_id, date_trunc('month', checkin)::date, round(sum(valor_liquido)::numeric, 2), 'sub'
FROM amenitiz_reservas
WHERE apartamento_id = 'e89fa132-b7f1-4bde-8323-c0e568951456'
  AND checkin >= '2026-09-01' AND checkin < '2026-11-01'
  AND status NOT IN ('cancelled', 'canceled', 'no_show')
GROUP BY 1, 2
ON CONFLICT (apartamento_id, data, tipo_gestao) DO UPDATE SET valor = EXCLUDED.valor;

-- CONFERÊNCIA (esperado: VISION 1315 com set 2723.63 e out 1190.69; RAMADA
-- 1017 só a partir de 2026-12)
-- SELECT e.nome, a.numero, to_char(d.data,'YYYY-MM') mes, d.valor
-- FROM diarias d JOIN apartamentos a ON a.id = d.apartamento_id JOIN empreendimentos e ON e.id = a.empreendimento_id
-- WHERE a.id IN ('e89fa132-b7f1-4bde-8323-c0e568951456','48735f9d-7f4b-427e-a271-4b68b090ca9e')
--   AND d.data >= '2026-08-01' ORDER BY 1,2,3;

-- ─── ROLLBACK (valores originais, para reverter à mão se preciso) ───────────
-- set–out/2026, todas no VISION 1315 com individual_room_number '1017':
--   6740406814 423.00 | 6070070352 180.00 (Alugueasy 0.10)
--   5540433250 388.756 | 4792712817 837.7345 | 7342588016 827.135
--   5438654407 224.40 | 9529339808 377.40 (Booking 0.15)
--   693241626 176.6664 | 6953137371 225.7404 | 7553329392 186.4812 (Airbnb 0.1821)
-- diárias: VISION 1315 não tinha set nem out/2026 (apagar as duas para reverter)
