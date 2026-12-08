// Duas reservas diretas AlugEasy de R$ 4.000 no LINK Noroeste 204 em
// novembro/2026 (pedido do usuário em 07/12/2026). Detalhes e rollback na
// migration 050_reservas_manuais_link204_nov2026.sql.
//
// Na Amenitiz, novembro existe só como dois BLOQUEIOS "4.000" (01–14/11 e
// 15–30/11): o hóspede não confirmou a reserva, mas se hospedou. Bloqueio não vem
// na API, então o portal da proprietária mostrava "Nenhuma diária".
//
// Reserva que vem de bloqueio NÃO paga a taxa AlugEasy de 10% (regra do usuário,
// 07/12/2026): taxa 0, líquido = valor do bloqueio.
//
// O script deixa o banco neste estado, criando ou corrigindo:
//   1. As duas reservas (source 'manual', plataforma Alugueasy, taxa 0,
//      líquido R$ 4.000 cada) vinculadas ao LINK 204.
//   2. A diária de nov/2026 = R$ 8.000. Depois do deploy de
//      LANCAMENTOS_MANUAIS_DESDE, quem mantém essa diária é o sync.
//
// Idempotente. Rodar da raiz do repo: npx tsx scripts/add-reservas-manuais-link204-nov2026.ts

import { readFileSync } from 'node:fs'

for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}

const LINK204_ID  = '60c336ad-cecc-423e-8864-281fb09149a7'
const VALOR_BRUTO = 4000.00
const TAXA        = 0 // bloqueio com valor: sem taxa AlugEasy
const VALOR_LIQ   = 4000.00
// Diária gravada na 1ª versão deste script (com 10%); é a única que ele corrige.
const DIARIA_ANTERIOR = 7200.00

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

  for (const r of RESERVAS) {
    const { data: existente, error: selErr } = await supabase
      .from('amenitiz_reservas').select('booking_id, taxa_aplicada, valor_liquido').eq('booking_id', r.booking_id).maybeSingle()
    if (selErr) { console.error(`Erro ao ler ${r.booking_id}:`, selErr.message); process.exit(1) }

    if (existente) {
      if (Number(existente.taxa_aplicada) === TAXA && Number(existente.valor_liquido) === VALOR_LIQ) {
        console.log(`${r.booking_id}: já está certa, nada a fazer`)
        continue
      }
      const { error } = await supabase.from('amenitiz_reservas')
        .update({ taxa_aplicada: TAXA, valor_liquido: VALOR_LIQ })
        .eq('booking_id', r.booking_id)
      if (error) { console.error(`Erro ao corrigir ${r.booking_id}:`, error.message); process.exit(1) }
      console.log(`${r.booking_id}: taxa ${existente.taxa_aplicada} → ${TAXA}, líquido ${existente.valor_liquido} → ${VALOR_LIQ}`)
      continue
    }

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
        motivo: `bloqueio Amenitiz "4.000" ${r.periodo} (hóspede não confirmou a reserva, mas se hospedou; sem taxa AlugEasy)`,
        criado_em: '2026-12-07',
      },
    })
    if (error) { console.error(`Erro ao inserir ${r.booking_id}:`, error.message); process.exit(1) }
    console.log(`${r.booking_id}: inserida (${r.checkin} → ${r.checkout}, bruto ${VALOR_BRUTO}, líquido ${VALOR_LIQ})`)
  }

  const total = VALOR_LIQ * RESERVAS.length
  const { data: diaria, error: diaErr } = await supabase
    .from('diarias').select('id, valor').eq('apartamento_id', LINK204_ID).eq('data', '2026-11-01').maybeSingle()
  if (diaErr) { console.error('Erro ao buscar diária:', diaErr.message); process.exit(1) }
  if (!diaria) {
    const { error } = await supabase.from('diarias').insert({
      apartamento_id: LINK204_ID, data: '2026-11-01', valor: total, tipo_gestao: 'adm',
    })
    if (error) { console.error('Erro ao criar diária:', error.message); process.exit(1) }
    console.log(`Diária nov/2026 LINK 204: criada com R$ ${total}`)
  } else if (Number(diaria.valor) === total) {
    console.log(`Diária nov/2026 já está em R$ ${total}`)
  } else if (Number(diaria.valor) === DIARIA_ANTERIOR) {
    const { error } = await supabase.from('diarias').update({ valor: total }).eq('id', diaria.id)
    if (error) { console.error('Erro ao corrigir diária:', error.message); process.exit(1) }
    console.log(`Diária nov/2026 LINK 204: R$ ${DIARIA_ANTERIOR} → R$ ${total}`)
  } else {
    console.log(`Diária nov/2026 está em R$ ${diaria.valor} (nem ${DIARIA_ANTERIOR} nem ${total}): mantida, confira à mão`)
  }
}

main().catch(e => { console.error(e); process.exit(1) })
