// Teste da ponte do CRM para a Amenitiz (lib/amenitiz-ponte.ts). Roda direto no Node 24, que lê
// TypeScript sem compilar:  node --test scripts/testar-amenitiz-ponte.test.mjs
// Nenhuma chamada de verdade: só a conferência do pedido e o endereço montado. Hotel fictício.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lerPedidoDaPonte, urlDaAmenitiz, RECURSOS_DA_PONTE } from '../lib/amenitiz-ponte.ts'

const busca = (q) => new URLSearchParams(q)

test('só os quatro recursos de leitura passam; bookings nunca', () => {
  assert.deepEqual([...RECURSOS_DA_PONTE], ['content', 'availabilities', 'prices', 'restrictions'])
  for (const r of ['bookings', 'bookings/checkin', '..', '', 'content/../bookings']) {
    const p = lerPedidoDaPonte(r, busca(''))
    assert.equal(p.ok, false, r)
    assert.equal(p.status, 404, r)
  }
})

test('content não leva período e ignora o que vier na URL', () => {
  assert.deepEqual(lerPedidoDaPonte('content', busca('hotel_id=outro&x=1')), { ok: true, caminho: '/content', params: {} })
})

test('período: só from e to vão adiante; hotel_id e outros parâmetros do CRM ficam para trás', () => {
  const p = lerPedidoDaPonte('availabilities', busca('from=2030-01-10&to=2030-02-08&hotel_id=outro&include=bookings'))
  assert.deepEqual(p, { ok: true, caminho: '/availabilities', params: { from: '2030-01-10', to: '2030-02-08' } })
})

test('datas ruins, invertidas ou acima de 31 dias são recusadas com 400', () => {
  for (const q of [
    '',
    'from=2030-01-10',
    'from=2030-13-01&to=2030-13-05',
    'from=2030-02-30&to=2030-03-01',
    'from=10/01/2030&to=12/01/2030',
    'from=2030-01-10&to=2030-01-09',
    'from=2030-01-01&to=2030-02-02',
  ]) {
    const p = lerPedidoDaPonte('prices', busca(q))
    assert.equal(p.ok, false, q)
    assert.equal(p.status, 400, q)
  }
  assert.equal(lerPedidoDaPonte('restrictions', busca('from=2030-01-01&to=2030-02-01')).ok, true, '31 dias ainda passa')
  assert.equal(lerPedidoDaPonte('prices', busca('from=2030-01-10&to=2030-01-10')).ok, true, 'um dia só passa')
})

test('endereço da Amenitiz: base sem barra no fim, caminho conferido e o hotel daqui', () => {
  const url = urlDaAmenitiz('https://api.exemplo.test/vendor_api/v1/', 'hotel-ficticio', '/prices', { from: '2030-01-10', to: '2030-01-12' })
  assert.equal(url, 'https://api.exemplo.test/vendor_api/v1/prices?hotel_id=hotel-ficticio&from=2030-01-10&to=2030-01-12')
})
