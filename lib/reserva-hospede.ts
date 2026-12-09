// Conferência da reserva de um hóspede para a secretária do CRM AlugEasy (decisão do Arthur,
// 09/12/2026): quem já reservou e quer saber da estadia informa no WhatsApp o nome completo e o
// telefone da reserva; a rota app/api/amenitiz-ponte/reserva procura na Amenitiz e devolve só a
// reserva desse hóspede, se o nome E o telefone baterem.
//
// O que sai daqui: datas, plataforma, quantas pessoas e a unidade (id e nome do quarto). Nunca
// e-mail, telefone, sobrenome, valor nem reserva de outra pessoa. Nome sem telefone, ou telefone
// sem nome, não acha nada, e a resposta não diz qual dos dois falhou.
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

export type PedidoDeReserva =
  | { ok: true; nome: string[]; telefone: string }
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

export const soDigitos = (telefone: unknown) => String(telefone ?? '').replace(/\D+/g, '')

/**
 * Os 8 últimos dígitos decidem: "+55 00 90000-1234", "00900001234" e "(00) 0000-1234" (sem o nono
 * dígito) são o mesmo telefone. Menos de 8 dígitos não confere nada.
 */
export function mesmoTelefone(a: unknown, b: unknown): boolean {
  const x = soDigitos(a)
  const y = soDigitos(b)
  return x.length >= 8 && y.length >= 8 && x.slice(-8) === y.slice(-8)
}

/**
 * O nome que o hóspede digitou bate com o titular da reserva? Precisa de duas palavras em comum
 * (nome e um sobrenome, em qualquer ordem). Quando a reserva só tem uma palavra (o Airbnb às vezes
 * manda "Ana S."), basta essa uma: o telefone já tem de bater também.
 */
export function mesmoNome(digitado: string[], titular: string[]): boolean {
  if (digitado.length < 2 || titular.length === 0) return false
  const doTitular = new Set(titular)
  const comuns = new Set(digitado.filter((p) => doTitular.has(p))).size
  return comuns >= Math.min(2, doTitular.size)
}

/** Confere o corpo que o CRM mandou. Fail-closed: nome sem sobrenome ou telefone curto não buscam. */
export function lerPedidoDeReserva(corpo: unknown): PedidoDeReserva {
  const c = (corpo && typeof corpo === 'object' ? corpo : {}) as Record<string, unknown>
  const nomeBruto = typeof c.nome === 'string' ? c.nome : ''
  const telBruto = typeof c.telefone === 'string' ? c.telefone : ''
  if (nomeBruto.length > 120 || telBruto.length > 40) {
    return { ok: false, status: 400, erro: 'Nome ou telefone longo demais.' }
  }
  const nome = palavrasDoNome(nomeBruto)
  if (nome.length < 2) return { ok: false, status: 400, erro: 'Preciso do nome completo: nome e sobrenome.' }
  const telefone = soDigitos(telBruto)
  if (telefone.length < 8 || telefone.length > 15) {
    return { ok: false, status: 400, erro: 'Telefone precisa ter de 8 a 15 dígitos.' }
  }
  return { ok: true, nome, telefone }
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
 * As reservas confirmadas do hóspede que ainda não acabaram (checkout de hoje em diante), em
 * ordem de chegada. Nome e telefone têm de bater na mesma reserva. Função pura.
 */
export function reservasDoHospede(
  lista: unknown[],
  pedido: { nome: string[]; telefone: string },
  hoje: string
): ReservaDoHospede[] {
  const vistas = new Set<string>()
  const achadas: ReservaDoHospede[] = []
  for (const item of lista) {
    const r = (item && typeof item === 'object' ? item : {}) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
    const id = String(r.booking_id ?? '')
    if (!id || vistas.has(id)) continue
    vistas.add(id)
    if (r.status !== 'confirmed') continue
    const checkin = String(r.checkin ?? '').slice(0, 10)
    const checkout = String(r.checkout ?? '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(checkin) || !/^\d{4}-\d{2}-\d{2}$/.test(checkout) || checkout < hoje) continue
    const titular = palavrasDoNome(`${r.booker?.first_name ?? ''} ${r.booker?.last_name ?? ''}`)
    if (!mesmoTelefone(pedido.telefone, r.booker?.phone) || !mesmoNome(pedido.nome, titular)) continue
    const quartos = (Array.isArray(r.rooms) ? r.rooms : [])
      .map((q: Record<string, unknown>) => ({ id: String(q?.individual_room_id ?? ''), nome: String(q?.individual_room_name ?? '').trim() }))
      .filter((q: { id: string; nome: string }) => q.id || q.nome)
    const hospedes = (Number(r.adults) || 0) + (Number(r.children) || 0)
    achadas.push({ checkin, checkout, plataforma: plataformaDa(r.source), hospedes: hospedes || null, quartos })
  }
  return achadas.sort((a, b) => a.checkin.localeCompare(b.checkin)).slice(0, RESERVAS_MAX)
}
