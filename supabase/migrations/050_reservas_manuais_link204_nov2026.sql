-- Migration 050: duas reservas manuais de R$ 4.000 no LINK 204 em novembro/2026
--
-- Na Amenitiz, novembro do LINK 204 existe só como dois BLOQUEIOS rotulados
-- "4.000" (01–14/11 e 15–30/11). O hóspede não confirmou a reserva, mas se
-- hospedou. Bloqueio não vem na API de reservas, então o sync não gravou
-- diária de novembro e o portal da proprietária mostrava "Nenhuma diária".
-- Confirmado pelo usuário em 07/12/2026: duas reservas de R$ 4.000 cada, feitas
-- pela AlugEasy.
--
-- Datas: "1 até 14" e "15 até 30" = última noite no dia 14 e no dia 30, então a
-- saída é em 15/11 e em 01/12. A competência é novembro nas duas (mês do
-- check-in, mesma regra do sync).
--
-- Sem taxa AlugEasy: reserva que vem de bloqueio não paga os 10% (regra do
-- usuário, 07/12/2026) → líquido = bruto = R$ 4.000 cada, R$ 8.000 no mês.
-- A 1ª aplicação (mesmo dia) gravou 10% / R$ 3.600 / diária R$ 7.200. O
-- ON CONFLICT abaixo e o UPDATE da diária levam ao estado final.
--
-- A diária de nov/2026 é mantida pelo sync a partir do commit que soma
-- lançamentos manuais (LANCAMENTOS_MANUAIS_DESDE em lib/sync-amenitiz-core.ts).
-- O INSERT de diária abaixo só cobre o intervalo até esse deploy: o cron
-- diário com o código antigo apaga a linha. Mesmo assim o portal continua certo,
-- porque sem diária ele usa as reservas como fonte.
--
-- Idempotente: pode rodar mais de uma vez.
-- Aplicação: scripts/add-reservas-manuais-link204-nov2026.ts (service role) ou
-- este arquivo no SQL Editor do Supabase.

INSERT INTO amenitiz_reservas (
  booking_id, hotel_uuid, status, source, plataforma_normalizada,
  checkin, checkout, individual_room_number, individual_room_name,
  valor_bruto, taxa_aplicada, valor_liquido, nome_hospede,
  mes_competencia, ano_competencia, apartamento_id, raw_data
)
SELECT v.booking_id,
       (SELECT hotel_uuid FROM amenitiz_reservas
         WHERE apartamento_id = '60c336ad-cecc-423e-8864-281fb09149a7'
           AND booking_id NOT LIKE 'manual%' LIMIT 1),
       'confirmed', 'manual', 'Alugueasy',
       v.checkin, v.checkout, '204', 'Link Noroeste - 204',
       4000.00, 0, 4000.00,
       'Reserva direta AlugEasy — bloqueio "4.000"',
       11, 2026,
       '60c336ad-cecc-423e-8864-281fb09149a7',  -- LINK 204
       jsonb_build_object(
         'origem', 'lancamento_manual',
         'motivo', v.motivo,
         'criado_em', '2026-12-07'
       )
FROM (VALUES
  ('manual-link204-01nov2026', DATE '2026-11-01', DATE '2026-11-15', 'bloqueio Amenitiz "4.000" 01-14/11/2026 (hóspede não confirmou a reserva, mas se hospedou; sem taxa AlugEasy)'),
  ('manual-link204-15nov2026', DATE '2026-11-15', DATE '2026-12-01', 'bloqueio Amenitiz "4.000" 15-30/11/2026 (hóspede não confirmou a reserva, mas se hospedou; sem taxa AlugEasy)')
) AS v(booking_id, checkin, checkout, motivo)
ON CONFLICT (booking_id) DO UPDATE
  SET taxa_aplicada = EXCLUDED.taxa_aplicada, valor_liquido = EXCLUDED.valor_liquido;

-- Diária de nov/2026 (depois do deploy, quem mantém é o sync).
UPDATE diarias SET valor = 8000.00
 WHERE apartamento_id = '60c336ad-cecc-423e-8864-281fb09149a7'
   AND data = DATE '2026-11-01' AND valor = 7200.00;

INSERT INTO diarias (apartamento_id, data, valor, tipo_gestao)
SELECT '60c336ad-cecc-423e-8864-281fb09149a7', DATE '2026-11-01', 8000.00, 'adm'
WHERE NOT EXISTS (
  SELECT 1 FROM diarias
   WHERE apartamento_id = '60c336ad-cecc-423e-8864-281fb09149a7'
     AND data = DATE '2026-11-01'
);

-- Conferência:
-- SELECT booking_id, checkin, checkout, valor_bruto, valor_liquido FROM amenitiz_reservas
--  WHERE booking_id LIKE 'manual-link204-%nov2026';
-- SELECT data, valor FROM diarias
--  WHERE apartamento_id = '60c336ad-cecc-423e-8864-281fb09149a7' AND data = '2026-11-01';

-- Rollback (se necessário):
-- DELETE FROM amenitiz_reservas WHERE booking_id IN ('manual-link204-01nov2026', 'manual-link204-15nov2026');
-- DELETE FROM diarias
--  WHERE apartamento_id = '60c336ad-cecc-423e-8864-281fb09149a7' AND data = '2026-11-01' AND valor = 8000.00;
