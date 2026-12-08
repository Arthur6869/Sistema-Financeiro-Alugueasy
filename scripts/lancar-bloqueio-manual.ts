// Lança como reserva AlugEasy uma estadia que na Amenitiz existe só como
// BLOQUEIO com o valor no nome (hóspede não confirmou a reserva, mas se
// hospedou). Bloqueio não vem na API, então o sync não enxerga sozinho.
//
// Regras (usuário, 07/12/2026): sem taxa AlugEasy (líquido = valor do
// bloqueio, também em adm); competência = mês do check-in. Bloqueio sem valor
// no nome não é lançado.
//
// Uso (da raiz do repo):
//   npx tsx scripts/lancar-bloqueio-manual.ts <EMPREENDIMENTO> <NUMERO> <checkin AAAA-MM-DD> <checkout AAAA-MM-DD> <valor>
//   ex.: npx tsx scripts/lancar-bloqueio-manual.ts LINK 204 2026-12-01 2026-12-05 4000
//
// O script:
//   1. Insere a reserva em amenitiz_reservas (booking_id manual-…,
//      raw_data.origem 'lancamento_manual').
//   2. Soma o valor na diária do mês do check-in, só quando a reserva acabou de
//      ser inserida. O sync completo (LANCAMENTOS_MANUAIS_DESDE em
//      lib/sync-amenitiz-core.ts) recalcula a diária do zero e chega ao mesmo
//      total, então o ajuste não conta em dobro.
//
// Idempotente: se o booking_id já existir, não faz nada.

import { readFileSync } from 'node:fs'

for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}

// Igual a LANCAMENTOS_MANUAIS_DESDE no sync: antes disso o sync não mantém o lançamento.
const DESDE = '2026-11-01'

const [empArg, numArg, checkin, checkout, valorArg] = process.argv.slice(2)
const dataOk = (s: string | undefined) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`))
const valor = Math.round(Number(String(valorArg ?? '').replace(',', '.')) * 100) / 100

if (!empArg || !numArg || !dataOk(checkin) || !dataOk(checkout) || !(valor > 0)) {
  console.error('Uso: npx tsx scripts/lancar-bloqueio-manual.ts <EMPREENDIMENTO> <NUMERO> <checkin AAAA-MM-DD> <checkout AAAA-MM-DD> <valor>')
  process.exit(1)
}
if (checkout <= checkin) { console.error('A saída precisa ser depois da entrada.'); process.exit(1) }
if (checkin < DESDE) {
  console.error(`Check-in antes de ${DESDE}: o sync não mantém lançamentos desses meses. Nada gravado.`)
  process.exit(1)
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const fmt = (iso: string) => iso.split('-').reverse().join('/')

async function main() {
  const { createClient } = await import('@supabase/supabase-js')
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )

  const emp = empArg.toUpperCase().trim()
  const num = numArg.toUpperCase().trim()
  const { data: apts, error: aptErr } = await supabase
    .from('apartamentos').select('id, numero, tipo_gestao, empreendimentos!inner(nome)')
    .eq('empreendimentos.nome', emp).eq('numero', num)
  if (aptErr) { console.error('Erro ao buscar o imóvel:', aptErr.message); process.exit(1) }
  if (!apts || apts.length !== 1) { console.error(`Imóvel ${emp} ${num} não encontrado (${apts?.length ?? 0} resultados).`); process.exit(1) }
  const apt = apts[0]

  const [ano, mes, dia] = checkin.split('-')
  const bookingId = `manual-${emp}${num}-${dia}${MESES[Number(mes) - 1]}${ano}`.toLowerCase().replace(/[^a-z0-9-]/g, '')

  const { data: existente } = await supabase
    .from('amenitiz_reservas').select('booking_id, valor_liquido').eq('booking_id', bookingId).maybeSingle()
  if (existente) { console.log(`${bookingId} já existe (líquido R$ ${existente.valor_liquido}): nada a fazer`); return }

  // Nome do quarto como a Amenitiz mostra, a partir da reserva mais recente do imóvel.
  const { data: ultima } = await supabase
    .from('amenitiz_reservas').select('individual_room_number, individual_room_name')
    .eq('apartamento_id', apt.id).not('booking_id', 'like', 'manual%')
    .order('checkin', { ascending: false }).limit(1).maybeSingle()

  const { error: insErr } = await supabase.from('amenitiz_reservas').insert({
    booking_id: bookingId,
    hotel_uuid: process.env.AMENITIZ_HOTEL_UUID!,
    status: 'confirmed',
    source: 'manual',
    plataforma_normalizada: 'Alugueasy',
    checkin,
    checkout,
    individual_room_number: ultima?.individual_room_number ?? num,
    individual_room_name: ultima?.individual_room_name ?? `${emp} ${num}`,
    valor_bruto: valor,
    taxa_aplicada: 0,
    valor_liquido: valor,
    nome_hospede: `Reserva direta AlugEasy — bloqueio "${valor.toLocaleString('pt-BR')}"`,
    mes_competencia: Number(mes),
    ano_competencia: Number(ano),
    apartamento_id: apt.id,
    raw_data: {
      origem: 'lancamento_manual',
      motivo: `bloqueio Amenitiz com valor ${fmt(checkin)}→${fmt(checkout)} (hóspede não confirmou a reserva, mas se hospedou; sem taxa AlugEasy)`,
      criado_em: new Date().toISOString().slice(0, 10),
    },
  })
  if (insErr) { console.error('Erro ao inserir a reserva:', insErr.message); process.exit(1) }
  console.log(`${bookingId}: inserida (${emp} ${num}, ${fmt(checkin)} → ${fmt(checkout)}, R$ ${valor}, sem taxa)`)

  const dataDiaria = `${ano}-${mes}-01`
  const { data: diaria, error: diaErr } = await supabase
    .from('diarias').select('id, valor').eq('apartamento_id', apt.id).eq('data', dataDiaria).maybeSingle()
  if (diaErr) { console.error('Reserva gravada, mas erro ao ler a diária (o sync das 05:00 corrige):', diaErr.message); process.exit(1) }
  if (diaria) {
    const novo = Math.round((Number(diaria.valor) + valor) * 100) / 100
    const { error } = await supabase.from('diarias').update({ valor: novo }).eq('id', diaria.id)
    if (error) { console.error('Reserva gravada, mas erro ao atualizar a diária (o sync das 05:00 corrige):', error.message); process.exit(1) }
    console.log(`Diária ${mes}/${ano}: R$ ${diaria.valor} + R$ ${valor} → R$ ${novo}`)
  } else {
    const { error } = await supabase.from('diarias').insert({
      apartamento_id: apt.id, data: dataDiaria, valor, tipo_gestao: apt.tipo_gestao ?? 'adm',
    })
    if (error) { console.error('Reserva gravada, mas erro ao criar a diária (o sync das 05:00 corrige):', error.message); process.exit(1) }
    console.log(`Diária ${mes}/${ano}: criada com R$ ${valor}`)
  }
}

main().catch(e => { console.error(e); process.exit(1) })
