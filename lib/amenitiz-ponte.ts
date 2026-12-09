// Ponte do CRM AlugEasy para a Vendor API da Amenitiz (decisão do Arthur, 07/12/2026).
//
// O CRM (secretária de WhatsApp e tela de Ocupação) roda na Square Cloud, e lá a Amenitiz responde
// 403 do Cloudflare antes de conferir o token (Ray ID a665e1b41fa06127-EWR, 07/12/2026). Esta
// aplicação, na Vercel em São Paulo (gru1), chama a mesma API com o mesmo token sem bloqueio. A
// rota app/api/amenitiz-ponte/[recurso] faz a chamada por aqui e devolve o JSON da Amenitiz.
//
// Só leitura de unidades, vaga, diária e restrições. Nunca /bookings por aqui: lá estão nome,
// telefone e e-mail dos hóspedes. A única leitura de /bookings é a conferência da reserva do
// próprio hóspede (app/api/amenitiz-ponte/reserva e lib/reserva-hospede.ts, 09/12/2026), que
// filtra no servidor e devolve só a reserva cujo nome E telefone batem. O hotel vem do ambiente
// daqui; parâmetro que o CRM mandar além de from/to é ignorado. Sem imports, para o teste rodar
// direto no Node.

export const RECURSOS_DA_PONTE = ['content', 'availabilities', 'prices', 'restrictions'] as const
export type RecursoDaPonte = (typeof RECURSOS_DA_PONTE)[number]

/** A Amenitiz aceita no máximo 31 dias por chamada (HTTP 422 acima disso). */
export const DIAS_MAX_DA_PONTE = 31

export type PedidoDaPonte =
  | { ok: true; caminho: string; params: Record<string, string> }
  | { ok: false; status: 400 | 404; erro: string }

function dataValida(iso: string | null): iso is string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false
  const d = new Date(`${iso}T12:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso
}

const diasEntre = (de: string, ate: string) =>
  Math.round((new Date(`${ate}T12:00:00Z`).getTime() - new Date(`${de}T12:00:00Z`).getTime()) / 86_400_000)

/** Confere o recurso e o período pedidos pelo CRM. Fail-closed: o que não for reconhecido não passa. */
export function lerPedidoDaPonte(recurso: string, busca: URLSearchParams): PedidoDaPonte {
  if (!(RECURSOS_DA_PONTE as readonly string[]).includes(recurso)) {
    return { ok: false, status: 404, erro: `A ponte não lê "${recurso}": só ${RECURSOS_DA_PONTE.join(', ')}.` }
  }
  if (recurso === 'content') return { ok: true, caminho: '/content', params: {} }

  const from = busca.get('from')
  const to = busca.get('to')
  if (!dataValida(from) || !dataValida(to)) {
    return { ok: false, status: 400, erro: 'from e to precisam ser datas AAAA-MM-DD válidas.' }
  }
  const dias = diasEntre(from, to)
  if (dias < 0) return { ok: false, status: 400, erro: 'to precisa ser igual ou depois de from.' }
  if (dias > DIAS_MAX_DA_PONTE) {
    return { ok: false, status: 400, erro: `Período de ${dias} dias: a Amenitiz aceita no máximo ${DIAS_MAX_DA_PONTE}.` }
  }
  return { ok: true, caminho: `/${recurso}`, params: { from, to } }
}

/** Endereço da Amenitiz para o pedido já conferido, com o hotel daqui. */
export function urlDaAmenitiz(base: string, hotelId: string, caminho: string, params: Record<string, string>): string {
  const url = new URL(`${base.trim().replace(/\/+$/, '')}${caminho}`)
  for (const [k, v] of Object.entries({ hotel_id: hotelId, ...params })) url.searchParams.set(k, v)
  return url.toString()
}
