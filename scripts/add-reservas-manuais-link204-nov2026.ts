// Duas reservas diretas AlugEasy de R$ 4.000 no LINK Noroeste 204 em
// novembro/2026 (pedido do usuário em 07/12/2026). Detalhes e rollback na
// migration 050_reservas_manuais_link204_nov2026.sql.
//
// Na Amenitiz, novembro existe só como dois BLOQUEIOS "4.000" (01–14/11 e
// 15–30/11): o hóspede não confirmou a reserva, mas se hospedou. Bloqueio não vem
// na API, então o portal da proprietária mostrava "Nenhuma diária".
//
// O script:
//   1. Insere as duas reservas (source 'manual', taxa AlugEasy 10% porque o
//      imóvel é adm, líquido R$ 3.600 cada) vinculadas ao LINK 204.
//   2. Cria a diária de nov/2026 (R$ 7.200) se ela ainda não existir. Depois do
//      deploy de LANCAMENTOS_MANUAIS_DESDE, quem mantém essa diária é o sync.
//
// Idempotente. Rodar da raiz do repo: npx tsx scripts/add-reservas-manuais-link204-nov2026.ts

import { readFileSync } from 'node:fs'

for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}

const LINK204_ID  = '60c336ad-cecc-423e-8864-281fb09149a7'
const VALOR_BRUTO = 4000.00
const TAXA        = 0.10 // reserva direta AlugEasy em imóvel adm
const VALOR_LIQ   = 3600.00

const RESERVAS = [
  { booking_id: 'manual-link204-01nov2026', checkin: '2026-11-01', checkout: '2026-11-15', periodo: '01-14/11/2026' },
  { booking_id: 'manual-link204-15nov2026', checkin: '2026-11-15', checkout: '2026-12-01', periodo: '15-30/11/2026' },
]

async function main() {
  const { createClient } = await import('@supabase/supabase-js')
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )

  const { data: apt, error: aptErr } = await supabase
    .from('apartamentos').select('id, numero, tipo_gestao').eq('id', LINK204_ID).single()
  if (aptErr || !apt) { console.error('LINK 204 não encontrado:', aptErr?.message); process.exit(1) }
  if (apt.tipo_gestao !== 'adm') {
    console.error(`LINK 204 está como '${apt.tipo_gestao}': a taxa AlugEasy de 10% só vale para adm. Nada gravado.`)
    process.exit(1)
  }

  for (const r of RESERVAS) {
    const { data: existente } = await supabase
      .from('amenitiz_reservas').select('booking_id').eq('booking_id', r.booking_id).maybeSingle()
    if (existente) { console.log(`${r.booking_id}: já existe, nada a fazer`); continue }

    const { error } = await supabase.from('amenitiz_reservas').insert({
      booking_id: r.booking_id,
      hotel_uuid: process.env.AMENITIZ_HOTEL_UUID!,
      status: 'confirmed',
      source: 'manual',
      plataforma_normalizada: 'Alugueasy',
      checkin: r.checkin,
      checkout: r.checkout,
      individual_room_number: '204',
      individual_room_name: 'Link Noroeste - 204',
      valor_bruto: VALOR_BRUTO,
      taxa_aplicada: TAXA,
      valor_liquido: VALOR_LIQ,
      nome_hospede: 'Reserva direta AlugEasy — bloqueio "4.000"',
      mes_competencia: 11,
      ano_competencia: 2026,
      apartamento_id: LINK204_ID,
      raw_data: {
        origem: 'lancamento_manual',
        motivo: `bloqueio Amenitiz "4.000" ${r.periodo} (hóspede não confirmou a reserva, mas se hospedou)`,
        criado_em: '2026-12-07',
      },
    })
    if (error) { console.error(`Erro ao inserir ${r.booking_id}:`, error.message); process.exit(1) }
    console.log(`${r.booking_id}: inserida (${r.checkin} → ${r.checkout}, bruto ${VALOR_BRUTO}, líquido ${VALOR_LIQ})`)
  }

  const { data: diaria, error: diaErr } = await supabase
    .from('diarias').select('id, valor').eq('apartamento_id', LINK204_ID).eq('data', '2026-11-01').maybeSingle()
  if (diaErr) { console.error('Erro ao buscar diária:', diaErr.message); process.exit(1) }
  if (diaria) {
    console.log(`Diária nov/2026 já existe (R$ ${diaria.valor}): mantida, quem ajusta é o sync`)
  } else {
    const total = VALOR_LIQ * RESERVAS.length
    const { error } = await supabase.from('diarias').insert({
      apartamento_id: LINK204_ID, data: '2026-11-01', valor: total, tipo_gestao: 'adm',
    })
    if (error) { console.error('Erro ao criar diária:', error.message); process.exit(1) }
    console.log(`Diária nov/2026 LINK 204: criada com R$ ${total}`)
  }
}

main().catch(e => { console.error(e); process.exit(1) })
