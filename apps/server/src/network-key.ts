/**
 * De que rede vem um pedido, para os limites do login. IPv4: o próprio endereço. IPv6: a rede /64 (uma
 * casa ou um aparelho troca de endereço à vontade dentro dela), mais a /48, que junta as /64 de quem
 * tem muitas. Um IPv4 escrito como IPv6 (`::ffff:192.0.2.1`) vale como o IPv4.
 */

export interface NetworkKeys {
  /** IPv4 ou IPv6 /64. */
  net: string;
  /** IPv6 /48; `null` em IPv4. */
  wide: string | null;
}

function parseIpv4(text: string): number[] | null {
  const parts = text.split(".");
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p))) return null;
  const bytes = parts.map(Number);
  return bytes.every((b) => b <= 255) ? bytes : null;
}

/** Os 8 grupos de 16 bits, ou `null` se não é um IPv6. */
function parseIpv6(text: string): number[] | null {
  let source = text;
  const lastColon = source.lastIndexOf(":");
  if (lastColon < 0) return null;
  const tail = source.slice(lastColon + 1);
  if (tail.includes(".")) {
    const v4 = parseIpv4(tail);
    if (!v4) return null;
    const [a, b, c, d] = v4 as [number, number, number, number];
    source = `${source.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = source.split("::");
  if (halves.length > 2) return null;
  const groups = (part: string | undefined) => (part ? part.split(":") : []);
  const head = groups(halves[0]);
  const rest = groups(halves[1]);
  if (![...head, ...rest].every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return null;
  const missing = 8 - head.length - rest.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  return [...head, ...Array<string>(missing).fill("0"), ...rest].map((g) => Number.parseInt(g, 16));
}

export function networkKeys(ip: string): NetworkKeys {
  const text = ip.trim().replace(/^\[(.*)\]$/, "$1").replace(/%.*$/, "");
  const v4 = parseIpv4(text);
  if (v4) return { net: v4.join("."), wide: null };
  const v6 = parseIpv6(text);
  if (!v6) return { net: `?${text.slice(0, 64)}`, wide: null };
  if (v6.slice(0, 5).every((g) => g === 0) && v6[5] === 0xffff) {
    const [hi, lo] = v6.slice(6) as [number, number];
    return { net: [hi >> 8, hi & 255, lo >> 8, lo & 255].join("."), wide: null };
  }
  const prefix = (count: number) => v6.slice(0, count).map((g) => g.toString(16)).join(":");
  return { net: `${prefix(4)}::/64`, wide: `${prefix(3)}::/48` };
}
