// Teste da conferência de reserva do hóspede (lib/reserva-hospede.ts). Roda direto no Node 24:
//   node --test scripts/testar-reserva-hospede.test.mjs
// Hóspedes, prédios e unidades fictícios. Nenhuma chamada à Amenitiz.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  lerPedidoDeReserva, reservasDoHospede, janelasDeBusca, mesmoNome, palavrasDoNome,
  DIAS_ATRAS, DIAS_A_FRENTE,
} from '../lib/reserva-hospede.ts'

const HOJE = '2030-03-10'
const PREDIO_TESTE = 'predio\\s*teste|^PT\\b'
const reserva = (o = {}) => ({
  booking_id: 98765, status: 'confirmed', source: 'airbnb', checkin: '2030-03-12', checkout: '2030-03-15',
  adults: 2, children: 0, total_amount_after_tax: '900.00',
  booker: { first_name: 'Maria Clara', last_name: 'Souza Lima', email: 'maria@exemplo.test', phone: '+55 00 90000-1111', language: 'pt' },
  rooms: [{ room_id: 'r1', individual_room_id: 'ir-1', individual_room_name: 'Predio Teste - 101', individual_room_number: 101 }],
  ...o,
})
const pedido = (nome, predio = PREDIO_TESTE) => {
  const p = lerPedidoDeReserva({ nome, predio })
  assert.equal(p.ok, true, `${nome} / ${predio}`)
  return p
}

test('pedido: precisa de nome e sobrenome e do padrão do prédio; o resto é recusado com 400', () => {
  for (const corpo of [
    {}, null, 'texto', { nome: 'Maria', predio: PREDIO_TESTE }, { nome: 'Maria de', predio: PREDIO_TESTE },
    { nome: 'Maria Souza' }, { nome: 'Maria Souza', predio: '' }, { nome: 'Maria Souza', predio: '   ' },
    { nome: 'Maria Souza', predio: '(' }, { nome: 'Maria Souza', predio: '.*' }, { nome: 'Maria Souza', predio: 'x|' },
    { nome: 'Maria Souza', predio: 'p'.repeat(401) }, { nome: 'M'.repeat(121), predio: PREDIO_TESTE },
    { nome: 'Maria Souza', predio: 101 }, { nome: 'Maria Souza', telefone: '00900001111' },
  ]) {
    const p = lerPedidoDeReserva(corpo)
    assert.equal(p.ok, false, JSON.stringify(corpo))
    assert.equal(p.status, 400)
  }
  const p = lerPedidoDeReserva({ nome: '  Maria  Clara de Souza ', predio: PREDIO_TESTE })
  assert.equal(p.ok, true)
  assert.deepEqual(p.nome, ['maria', 'clara', 'souza'])
})

test('nome: sem acento, sem partículas e sem iniciais; duas palavras em comum, em qualquer ordem', () => {
  assert.deepEqual(palavrasDoNome('JOÃO P. da Conceição'), ['joao', 'conceicao'])
  assert.equal(mesmoNome(['maria', 'souza'], palavrasDoNome('Maria Clara Souza Lima')), true)
  assert.equal(mesmoNome(['souza', 'maria'], palavrasDoNome('Maria Clara Souza Lima')), true)
  assert.equal(mesmoNome(['maria', 'oliveira'], palavrasDoNome('Maria Clara Souza Lima')), false)
  assert.equal(mesmoNome(['ana', 'souza'], palavrasDoNome('Maria Clara Souza Lima')), false)
  // Airbnb com "Ana S.": sobra uma palavra no titular, e uma palavra só nunca confere
  assert.equal(mesmoNome(['ana', 'silva'], palavrasDoNome('Ana S.')), false)
  assert.equal(mesmoNome(['ana'], palavrasDoNome('Ana Silva')), false)
})

test('acha a reserva quando o nome bate e a unidade é do prédio; devolve só datas, plataforma, pessoas e unidade', () => {
  const achadas = reservasDoHospede([reserva()], pedido('Maria Souza'), HOJE)
  assert.deepEqual(achadas, [{
    checkin: '2030-03-12', checkout: '2030-03-15', plataforma: 'Airbnb', hospedes: 2,
    quartos: [{ id: 'ir-1', nome: 'Predio Teste - 101' }],
  }])
  const texto = JSON.stringify(achadas)
  for (const proibido of ['maria@', '1111', 'Lima', '900.00', '98765']) assert.equal(texto.includes(proibido), false, proibido)
  // Reserva do Airbnb chega sem telefone: o prédio basta junto com o nome
  const semTelefone = reserva({ booker: { first_name: 'Maria Clara', last_name: 'Souza Lima', language: 'pt' } })
  assert.equal(reservasDoHospede([semTelefone], pedido('Maria Souza'), HOJE).length, 1)
})

test('nome certo em outro prédio, ou prédio certo com outro nome, não acha nada', () => {
  assert.deepEqual(reservasDoHospede([reserva()], pedido('Maria Souza', 'outro\\s*predio'), HOJE), [])
  assert.deepEqual(reservasDoHospede([reserva()], pedido('Joana Pereira'), HOJE), [])
  // O padrão vale para o nome da unidade, com sigla: "PT 202" é do Prédio Teste
  const sigla = reserva({ rooms: [{ individual_room_id: 'ir-2', individual_room_name: 'PT 202' }] })
  assert.equal(reservasDoHospede([sigla], pedido('Maria Souza'), HOJE).length, 1)
})

test('segunda busca: nome com plataforma e as duas datas, sem o prédio; plataforma ou data diferente não acha', () => {
  const estadia = (plataforma, entrada, saida) => {
    const p = lerPedidoDeReserva({ nome: 'Maria Souza', plataforma, entrada, saida })
    assert.equal(p.ok, true, `${plataforma} ${entrada} ${saida}`)
    return p
  }
  const r = reserva({ rooms: [{ individual_room_id: 'ir-9', individual_room_name: 'Outro Predio 9' }] })
  assert.equal(reservasDoHospede([r], estadia('airbnb', '2030-03-12', '2030-03-15'), HOJE).length, 1)
  assert.equal(reservasDoHospede([r], estadia('Airbnb', '2030-03-12', '2030-03-15'), HOJE).length, 1)
  assert.equal(reservasDoHospede([r], estadia('booking', '2030-03-12', '2030-03-15'), HOJE).length, 0)
  assert.equal(reservasDoHospede([r], estadia('airbnb', '2030-03-13', '2030-03-15'), HOJE).length, 0)
  assert.equal(reservasDoHospede([r], estadia('airbnb', '2030-03-12', '2030-03-16'), HOJE).length, 0)
  // Direta: reserva manual ou do motor, que não é de Airbnb nem de Booking
  assert.equal(reservasDoHospede([reserva({ source: 'manual' })], estadia('direta', '2030-03-12', '2030-03-15'), HOJE).length, 1)
  assert.equal(reservasDoHospede([reserva()], estadia('direta', '2030-03-12', '2030-03-15'), HOJE).length, 0)
  // Nome errado com tudo certo continua sem achar
  const outro = lerPedidoDeReserva({ nome: 'Joana Pereira', plataforma: 'airbnb', entrada: '2030-03-12', saida: '2030-03-15' })
  assert.equal(reservasDoHospede([r], outro, HOJE).length, 0)
  for (const corpo of [
    { nome: 'Maria Souza', plataforma: 'airbnb' }, { nome: 'Maria Souza', plataforma: 'expedia', entrada: '2030-03-12', saida: '2030-03-15' },
    { nome: 'Maria Souza', plataforma: 'airbnb', entrada: '12/03/2030', saida: '15/03/2030' },
    { nome: 'Maria Souza', plataforma: 'airbnb', entrada: '2030-02-30', saida: '2030-03-02' },
    { nome: 'Maria Souza', plataforma: 'airbnb', entrada: '2030-03-15', saida: '2030-03-12' },
    { nome: 'Maria', plataforma: 'airbnb', entrada: '2030-03-12', saida: '2030-03-15' },
  ]) assert.equal(lerPedidoDeReserva(corpo).ok, false, JSON.stringify(corpo))
})

test('confirmada e modificada valem; cancelada, no-show e reserva que já acabou ficam de fora', () => {
  const p = pedido('Maria Souza')
  assert.deepEqual(reservasDoHospede([reserva({ status: 'cancelled' }), reserva({ booking_id: 2, status: 'no_show' })], p, HOJE), [])
  assert.equal(reservasDoHospede([reserva({ status: 'modified' })], p, HOJE).length, 1)
  assert.deepEqual(reservasDoHospede([reserva({ checkin: '2030-03-01', checkout: '2030-03-09' })], p, HOJE), [])
  assert.equal(reservasDoHospede([reserva({ checkin: '2030-03-05', checkout: HOJE })], p, HOJE).length, 1)
})

test('várias reservas do mesmo hóspede: em ordem de chegada, sem repetir, no máximo 3', () => {
  const lista = [
    reserva({ booking_id: 5, checkin: '2030-05-01', checkout: '2030-05-03', source: 'booking' }),
    reserva({ booking_id: 4, checkin: '2030-04-01', checkout: '2030-04-03', source: 'manual' }),
    reserva({ booking_id: 4, checkin: '2030-04-01', checkout: '2030-04-03', source: 'manual' }),
    reserva({ booking_id: 3, checkin: '2030-03-20', checkout: '2030-03-22' }),
    reserva({ booking_id: 6, checkin: '2030-06-01', checkout: '2030-06-03' }),
  ]
  const achadas = reservasDoHospede(lista, pedido('Souza Maria'), HOJE)
  assert.deepEqual(achadas.map((r) => r.checkin), ['2030-03-20', '2030-04-01', '2030-05-01'])
  assert.deepEqual(achadas.map((r) => r.plataforma), ['Airbnb', null, 'Booking'])
})

test('janelas: de 35 dias atrás a 185 à frente, cada uma com no máximo 31 dias, sem buraco', () => {
  const janelas = janelasDeBusca(HOJE)
  assert.equal(janelas[0].from, '2030-02-03') // 35 dias antes de 10/03/2030
  const dia = (iso) => new Date(`${iso}T12:00:00Z`).getTime() / 86_400_000
  for (const [i, j] of janelas.entries()) {
    assert.equal(dia(j.to) - dia(j.from), 30)
    if (i > 0) assert.equal(dia(j.from) - dia(janelas[i - 1].to), 1)
  }
  assert.ok(dia(janelas.at(-1).to) >= dia(HOJE) + DIAS_A_FRENTE)
  assert.ok(dia(janelas[0].from) <= dia(HOJE) - DIAS_ATRAS)
  assert.ok(janelas.length <= 8)
})
