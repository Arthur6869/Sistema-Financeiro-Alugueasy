// Conferência da reserva de um hóspede para a secretária do CRM AlugEasy (decisão do Arthur,
// 09/12/2026; telefone trocado pelo prédio em 10/12/2026, porque o Airbnb não manda telefone à
// Amenitiz): quem já reservou e quer saber da estadia informa no WhatsApp o nome completo e o
// prédio da reserva; a rota app/api/amenitiz-ponte/reserva procura na Amenitiz e devolve só a
// reserva desse hóspede, se o nome bater com o titular E a unidade for do prédio.
//
// O prédio chega como o padrão do nome das unidades (o mesmo da config do CRM, "essence|park\s*sul"),
// que o CRM tira do que o hóspede escreveu. Nada aqui conhece a lista de prédios.
//
// O que sai daqui: datas, plataforma, quantas pessoas e a unidade (id e nome do quarto). Nunca
// e-mail, telefone, sobrenome, valor nem reserva de outra pessoa. Nome sem o prédio, ou o prédio
// sem o nome, não acha nada, e a resposta não diz qual dos dois falhou.
//
// Sem imports, para o teste rodar direto no Node (scripts/testar-reserva-hospede.test.mjs).

/** A Amenitiz aceita no máximo 31 dias por chamada: cada janela vai de `from` a `from + 30`. */
const DIAS_POR_JANELA = 31
/** Hóspede que já está no apartamento: a busca começa 35 dias antes de hoje. */
export const DIAS_ATRAS = 35
/** Até quando a busca olha para a frente. Reserva mais longe que isso fica com a equipe. */
export const DIAS_A_FRENTE = 185
/** Mais que isso é a mesma pessoa com muitas reservas: as primeiras bastam para a conversa. */
const RESERVAS_MAX = 3
/** Status da Amenitiz que ainda valem: a modificada (datas ou quarto trocados pela OTA) continua de pé. */
const STATUS_ATIVOS = new Set(['confirmed', 'modified'])

export type PedidoDeReserva =
  | { ok: true; nome: string[]; predio: RegExp }
  | { ok: false; status: 400; erro: string }

export type ReservaDoHospede = {
  checkin: string
  checkout: string
  plataforma: 'Airbnb' | 'Booking' | null
  hospedes: number | null
  quartos: { id: string; nome: string }[]
}

// Partículas não contam como sobrenome: "Ana de Souza" e "Ana Souza" são o mesmo nome.
const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'del', 'della', 'di', 'du', 'la', 'le', 'van', 'von', 'der'])

/** Palavras do nome, sem acento, minúsculas, sem partículas nem iniciais ("Ana S." vira ["ana"]). */
export function palavrasDoNome(nome: unknown): string[] {
  return String(nome ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .split(' ')
    .filter((p) => p.length >= 2 && !PARTICULAS.has(p))
}

/**
 * O nome que o hóspede digitou bate com o titular da reserva? Duas palavras em comum (nome e um
 * sobrenome, em qualquer ordem). Titular com uma palavra só (o Airbnb às vezes manda "Ana S.") não
 * confere: só o primeiro nome e o prédio seriam fáceis de acertar por acaso.
 */
export function mesmoNome(digitado: string[], titular: string[]): boolean {
  if (digitado.length < 2 || titular.length < 2) return false
  const doTitular = new Set(titular)
  return new Set(digitado.filter((p) => doTitular.has(p))).size >= 2
}

/** Confere o corpo que o CRM mandou. Fail-closed: nome sem sobrenome ou prédio ilegível não buscam. */
export function lerPedidoDeReserva(corpo: unknown): PedidoDeReserva {
  const c = (corpo && typeof corpo === 'object' ? corpo : {}) as Record<string, unknown>
  const nomeBruto = typeof c.nome === 'string' ? c.nome : ''
  const padrao = typeof c.predio === 'string' ? c.predio.trim() : ''
  if (nomeBruto.length > 120 || padrao.length > 400) {
    return { ok: false, status: 400, erro: 'Nome ou prédio longo demais.' }
  }
  const nome = palavrasDoNome(nomeBruto)
  if (nome.length < 2) return { ok: false, status: 400, erro: 'Preciso do nome completo: nome e sobrenome.' }
  if (!padrao) return { ok: false, status: 400, erro: 'Preciso do prédio da reserva.' }
  let predio: RegExp
  try {
    predio = new RegExp(padrao, 'i')
  } catch {
    return { ok: false, status: 400, erro: 'Padrão do prédio inválido.' }
  }
  // Padrão que casa com qualquer coisa ("", ".*") viraria busca só pelo nome.
  if (predio.test('') || predio.test('zz 000')) return { ok: false, status: 400, erro: 'Padrão do prédio largo demais.' }
  return { ok: true, nome, predio }
}

function somaDias(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Janelas de check-in a buscar na Amenitiz, de DIAS_ATRAS antes de hoje a DIAS_A_FRENTE depois. */
export function janelasDeBusca(hoje: string): { from: string; to: string }[] {
  const fim = somaDias(hoje, DIAS_A_FRENTE)
  const janelas: { from: string; to: string }[] = []
  for (let from = somaDias(hoje, -DIAS_ATRAS); from <= fim; from = somaDias(from, DIAS_POR_JANELA)) {
    janelas.push({ from, to: somaDias(from, DIAS_POR_JANELA - 1) })
  }
  return janelas
}

function plataformaDa(source: unknown): ReservaDoHospede['plataforma'] {
  const s = String(source ?? '').toLowerCase()
  if (s.includes('airbnb')) return 'Airbnb'
  if (s === 'booking' || s.includes('booking.com') || s === 'booking_com') return 'Booking'
  return null // direta, motor de reserva, manual: a conversa não precisa do nome do canal
}

/**
 * As reservas ativas do hóspede que ainda não acabaram (checkout de hoje em diante), em ordem de
 * chegada. O nome tem de bater com o titular e uma unidade da reserva tem de ser do prédio. Função pura.
 */
export function reservasDoHospede(
  lista: unknown[],
  pedido: { nome: string[]; predio: RegExp },
  hoje: string
): ReservaDoHospede[] {
  const vistas = new Set<string>()
  const achadas: ReservaDoHospede[] = []
  for (const item of lista) {
    const r = (item && typeof item === 'object' ? item : {}) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
    const id = String(r.booking_id ?? '')
    if (!id || vistas.has(id)) continue
    vistas.add(id)
    if (!STATUS_ATIVOS.has(String(r.status))) continue
    const checkin = String(r.checkin ?? '').slice(0, 10)
    const checkout = String(r.checkout ?? '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(checkin) || !/^\d{4}-\d{2}-\d{2}$/.test(checkout) || checkout < hoje) continue
    const titular = palavrasDoNome(`${r.booker?.first_name ?? ''} ${r.booker?.last_name ?? ''}`)
    if (!mesmoNome(pedido.nome, titular)) continue
    const quartos = (Array.isArray(r.rooms) ? r.rooms : [])
      .map((q: Record<string, unknown>) => ({ id: String(q?.individual_room_id ?? ''), nome: String(q?.individual_room_name ?? '').trim() }))
      .filter((q: { id: string; nome: string }) => q.id || q.nome)
    if (!quartos.some((q: { nome: string }) => pedido.predio.test(q.nome))) continue
    const hospedes = (Number(r.adults) || 0) + (Number(r.children) || 0)
    achadas.push({ checkin, checkout, plataforma: plataformaDa(r.source), hospedes: hospedes || null, quartos })
  }
  return achadas.sort((a, b) => a.checkin.localeCompare(b.checkin)).slice(0, RESERVAS_MAX)
}
