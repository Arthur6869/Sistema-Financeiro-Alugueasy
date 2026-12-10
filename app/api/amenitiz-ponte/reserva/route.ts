import { NextRequest, NextResponse } from 'next/server'
import { temChaveDaPonteDoCrm } from '@/lib/internal-key'
import { urlDaAmenitiz } from '@/lib/amenitiz-ponte'
import { janelasDeBusca, lerPedidoDeReserva, reservasDoHospede } from '@/lib/reserva-hospede'

// Conferência da reserva de um hóspede para a secretária do CRM: o motivo e o que sai estão em
// lib/reserva-hospede.ts. Mesma chave da ponte (x-crm-amenitiz-key), em tempo constante e
// fail-closed. POST para o nome e o prédio (ou a plataforma e as datas) irem no corpo, nunca na URL
// nem no log.
//
// Lê /bookings/checkin da Amenitiz em janelas de 31 dias, filtra aqui e devolve só a reserva do
// hóspede. Nada da lista sai desta função, e o log não leva o nome.

const TEMPO_LIMITE_MS = 15_000
export const maxDuration = 30

const erro = (status: number, mensagem: string) => NextResponse.json({ erro: mensagem }, { status })

/** Hoje em Brasília, AAAA-MM-DD. */
const hojeEmBrasilia = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })

export async function POST(request: NextRequest) {
  if (!process.env.CRM_AMENITIZ_PONTE_KEY) {
    return erro(503, 'Ponte desligada: CRM_AMENITIZ_PONTE_KEY não está configurada no Sistema Financeiro.')
  }
  if (!temChaveDaPonteDoCrm(request)) return erro(401, 'Chave da ponte recusada.')

  let corpo: unknown
  try {
    corpo = await request.json()
  } catch {
    return erro(400, 'Corpo precisa ser JSON com nome e prédio.')
  }
  const pedido = lerPedidoDeReserva(corpo)
  if (!pedido.ok) return erro(pedido.status, pedido.erro)

  const base = process.env.AMENITIZ_BASE_URL
  const token = process.env.AMENITIZ_ACCESS_TOKEN
  const hotelId = process.env.AMENITIZ_HOTEL_UUID
  if (!base || !token || !hotelId) {
    return erro(503, 'Amenitiz não configurada no Sistema Financeiro (AMENITIZ_BASE_URL, AMENITIZ_ACCESS_TOKEN, AMENITIZ_HOTEL_UUID).')
  }

  const hoje = hojeEmBrasilia()
  const janelas = janelasDeBusca(hoje)
  const lidas = await Promise.all(
    janelas.map(async ({ from, to }) => {
      try {
        const res = await fetch(urlDaAmenitiz(base, hotelId, '/bookings/checkin', { from, to }), {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
          cache: 'no-store',
        })
        if (!res.ok) return { falhou: `HTTP ${res.status}`, lista: [] as unknown[] }
        const dados = await res.json()
        const lista = Array.isArray(dados) ? dados : (dados?.data ?? dados?.bookings ?? [])
        return { falhou: null, lista: Array.isArray(lista) ? (lista as unknown[]) : [] }
      } catch (e) {
        const tempo = e instanceof Error && e.name === 'TimeoutError'
        return { falhou: tempo ? 'tempo esgotado' : 'sem conexão ou resposta ruim', lista: [] as unknown[] }
      }
    })
  )

  const reservas = reservasDoHospede(lidas.flatMap((l) => l.lista), pedido, hoje)
  const falhas = lidas.filter((l) => l.falhou).map((l) => l.falhou)
  console.log(`[amenitiz-ponte/reserva] ${janelas.length} janelas, ${falhas.length} com falha, encontrada=${reservas.length > 0 ? 'sim' : 'não'}`)

  if (reservas.length > 0) return NextResponse.json({ encontrada: true, reservas })
  // Sem a lista inteira não dá para dizer que a reserva não existe: o CRM passa para a equipe.
  if (falhas.length > 0) return erro(502, `Amenitiz não respondeu em ${falhas.length} de ${janelas.length} janelas (${falhas[0]}).`)
  return NextResponse.json({ encontrada: false })
}
