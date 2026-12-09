// Teste da conferência de reserva do hóspede (lib/reserva-hospede.ts). Roda direto no Node 24:
//   node --test scripts/testar-reserva-hospede.test.mjs
// Hóspedes, telefones e unidades fictícios. Nenhuma chamada à Amenitiz.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  lerPedidoDeReserva, reservasDoHospede, janelasDeBusca, mesmoTelefone, mesmoNome, palavrasDoNome,
  DIAS_ATRAS, DIAS_A_FRENTE,
} from '../lib/reserva-hospede.ts'

const HOJE = '2030-03-10'
const reserva = (o = {}) => ({
  booking_id: 98765, status: 'confirmed', source: 'airbnb', checkin: '2030-03-12', checkout: '2030-03-15',
  adults: 2, children: 0, total_amount_after_tax: '900.00',
  booker: { first_name: 'Maria Clara', last_name: 'Souza Lima', email: 'maria@exemplo.test', phone: '+55 00 90000-1111', language: 'pt' },
  rooms: [{ room_id: 'r1', individual_room_id: 'ir-1', individual_room_name: 'Predio Teste - 101', individual_room_number: 101 }],
  ...o,
})
const pedido = (nome, telefone) => {
  const p = lerPedidoDeReserva({ nome, telefone })
  assert.equal(p.ok, true, `${nome} / ${telefone}`)
  return p
}

test('pedido: precisa de nome e sobrenome e de 8 a 15 dígitos; o resto é recusado com 400', () => {
  for (const corpo of [
    {}, null, 'texto', { nome: 'Maria', telefone: '00900001111' }, { nome: 'Maria de', telefone: '00900001111' },
    { nome: 'Maria Souza', telefone: '1234567' }, { nome: 'Maria Souza', telefone: '1'.repeat(16) },
    { nome: 'M'.repeat(121), telefone: '00900001111' }, { nome: 'Maria Souza', telefone: 900001111 },
  ]) {
    const p = lerPedidoDeReserva(corpo)
    assert.equal(p.ok, false, JSON.stringify(corpo))
    assert.equal(p.status, 400)
  }
  assert.deepEqual(lerPedidoDeReserva({ nome: '  Maria  Clara de Souza ', telefone: '(00) 90000-1111' }), {
    ok: true, nome: ['maria', 'clara', 'souza'], telefone: '00900001111',
  })
})

test('nome: sem acento, sem partículas e sem iniciais; duas palavras em comum, em qualquer ordem', () => {
  assert.deepEqual(palavrasDoNome('JOÃO P. da Conceição'), ['joao', 'conceicao'])
  assert.equal(mesmoNome(['maria', 'souza'], palavrasDoNome('Maria Clara Souza Lima')), true)
  assert.equal(mesmoNome(['souza', 'maria'], palavrasDoNome('Maria Clara Souza Lima')), true)
  assert.equal(mesmoNome(['maria', 'oliveira'], palavrasDoNome('Maria Clara Souza Lima')), false)
  assert.equal(mesmoNome(['ana', 'souza'], palavrasDoNome('Maria Clara Souza Lima')), false)
  // Airbnb com "Ana S.": sobra uma palavra no titular, e ela tem de estar no que foi digitado
  assert.equal(mesmoNome(['ana', 'silva'], palavrasDoNome('Ana S.')), true)
  assert.equal(mesmoNome(['bia', 'silva'], palavrasDoNome('Ana S.')), false)
  assert.equal(mesmoNome(['ana'], palavrasDoNome('Ana S.')), false) // uma palavra só nunca basta
})

test('telefone: os 8 últimos dígitos decidem; com ou sem DDI e nono dígito', () => {
  assert.equal(mesmoTelefone('+55 00 90000-1111', '00900001111'), true)
  assert.equal(mesmoTelefone('+55 00 90000-1111', '(00) 0000-1111'), true) // sem o nono dígito
  assert.equal(mesmoTelefone('+55 00 90000-1111', '00900001112'), false)
  assert.equal(mesmoTelefone('', '00900001111'), false)
  assert.equal(mesmoTelefone('0001111', '0001111'), false)
})

test('acha a reserva quando nome E telefone batem, e devolve só datas, plataforma, pessoas e unidade', () => {
  const achadas = reservasDoHospede([reserva()], pedido('Maria Souza', '00 90000-1111'), HOJE)
  assert.deepEqual(achadas, [{
    checkin: '2030-03-12', checkout: '2030-03-15', plataforma: 'Airbnb', hospedes: 2,
    quartos: [{ id: 'ir-1', nome: 'Predio Teste - 101' }],
  }])
  const texto = JSON.stringify(achadas)
  for (const proibido of ['maria@', '1111', 'Lima', '900.00', '98765']) assert.equal(texto.includes(proibido), false, proibido)
})

test('nome certo com telefone errado, ou telefone certo com nome errado, não acha nada', () => {
  assert.deepEqual(reservasDoHospede([reserva()], pedido('Maria Souza', '00 90000-2222'), HOJE), [])
  assert.deepEqual(reservasDoHospede([reserva()], pedido('Joana Pereira', '00 90000-1111'), HOJE), [])
})

test('cancelada, no-show e reserva que já acabou ficam de fora; o dia do checkout ainda vale', () => {
  const p = pedido('Maria Souza', '00900001111')
  assert.deepEqual(reservasDoHospede([reserva({ status: 'cancelled' }), reserva({ booking_id: 2, status: 'no_show' })], p, HOJE), [])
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
  const achadas = reservasDoHospede(lista, pedido('Souza Maria', '+55 00 90000-1111'), HOJE)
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
