import { NextRequest, NextResponse } from 'next/server'
import { temChaveDaPonteDoCrm } from '@/lib/internal-key'
import { lerPedidoDaPonte, urlDaAmenitiz } from '@/lib/amenitiz-ponte'

// Ponte do CRM AlugEasy para a Vendor API da Amenitiz: o motivo, o que passa e o que nunca passa
// estão em lib/amenitiz-ponte.ts. Autenticação só pela chave da ponte (x-crm-amenitiz-key), em
// tempo constante e fail-closed (lib/internal-key.ts). Sem sessão: quem chama é o servidor do CRM.

const TEMPO_LIMITE_MS = 15_000
export const maxDuration = 30

const erro = (status: number, mensagem: string) => NextResponse.json({ erro: mensagem }, { status })

export async function GET(request: NextRequest, { params }: { params: Promise<{ recurso: string }> }) {
  if (!process.env.CRM_AMENITIZ_PONTE_KEY) {
    return erro(503, 'Ponte desligada: CRM_AMENITIZ_PONTE_KEY não está configurada no Sistema Financeiro.')
  }
  if (!temChaveDaPonteDoCrm(request)) return erro(401, 'Chave da ponte recusada.')

  const { recurso } = await params
  const pedido = lerPedidoDaPonte(recurso, request.nextUrl.searchParams)
  if (!pedido.ok) return erro(pedido.status, pedido.erro)

  const base = process.env.AMENITIZ_BASE_URL
  const token = process.env.AMENITIZ_ACCESS_TOKEN
  const hotelId = process.env.AMENITIZ_HOTEL_UUID
  if (!base || !token || !hotelId) {
    return erro(503, 'Amenitiz não configurada no Sistema Financeiro (AMENITIZ_BASE_URL, AMENITIZ_ACCESS_TOKEN, AMENITIZ_HOTEL_UUID).')
  }

  let res: Response
  try {
    res = await fetch(urlDaAmenitiz(base, hotelId, pedido.caminho, pedido.params), {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
      cache: 'no-store',
    })
  } catch (e) {
    const tempo = e instanceof Error && e.name === 'TimeoutError'
    console.warn(`[amenitiz-ponte] ${pedido.caminho}: ${tempo ? 'tempo esgotado' : 'sem conexão'}`)
    return erro(504, `Amenitiz não respondeu em ${pedido.caminho} (${tempo ? 'tempo esgotado' : 'sem conexão'}).`)
  }

  if (!res.ok) {
    const ray = res.headers.get('cf-ray')
    console.warn(`[amenitiz-ponte] ${pedido.caminho}: HTTP ${res.status}${ray ? ` (Ray ID ${ray})` : ''}`)
    return erro(502, `Amenitiz respondeu HTTP ${res.status} em ${pedido.caminho}${ray ? ` (Ray ID ${ray})` : ''}.`)
  }

  const corpo = await res.text()
  try {
    JSON.parse(corpo)
  } catch {
    return erro(502, `Amenitiz devolveu algo que não é JSON em ${pedido.caminho}.`)
  }
  return new NextResponse(corpo, { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } })
}
