/** O e-mail de quem entra: validação, e a chave da caixa usada só nas cotas de envio. */

// Parte local simples (sem aspas) e domínio com pelo menos um ponto, tudo em ASCII. Ficam de fora, por não
// estarem na lista: controles, espaços e <>()[],;:\" (que um serviço de e-mail pode ler como outro endereço).
const ATOM = "[a-z0-9!#$%&'*+/=?^_`{|}~-]+";
const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const EMAIL_RE = new RegExp(`^(?=.{1,64}@)${ATOM}(?:\\.${ATOM})*@(?:${LABEL}\\.)+(?=[a-z])${LABEL}$`);

/**
 * O e-mail como o servidor o conhece (sem espaços em volta, minúsculas), ou `null` se não é um endereço
 * simples. Domínio com acento só em punycode (`xn--...`).
 */
export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  // só o espaço comum sai das pontas, e só o ASCII vira minúscula: `toLowerCase` transformaria em
  // ASCII letras que não são (o sinal de Kelvin vira "k")
  const email = value.replace(/^ +| +$/g, "").replace(/[A-Z]/g, (c) => c.toLowerCase());
  return email.length <= 254 && EMAIL_RE.test(email) ? email : null;
}

/**
 * A caixa a que um e-mail (já normalizado) provavelmente chega: sem `+tag`; no Gmail, também sem pontos
 * e com `googlemail.com` igual a `gmail.com`. SÓ para as cotas de envio: a conta e o destino são sempre
 * o endereço original.
 */
export function mailboxKey(email: string): string {
  const at = email.lastIndexOf("@");
  let local = email.slice(0, at).replace(/\+.*$/, "");
  let domain = email.slice(at + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") local = local.replaceAll(".", "");
  return `${local}@${domain}`;
}
