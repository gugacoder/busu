/** Envio do código de login. Quem fala com o serviço de e-mail fica num arquivo próprio (hostinger.ts). */

export interface Mailer {
  sendLoginCode(email: string, code: string): Promise<void>;
}

/** "t***@example.com": o bastante para achar no registro, sem guardar o endereço inteiro. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  return `${email[0]}***${email.slice(at)}`;
}

/**
 * O assunto e o texto do e-mail, num lugar só. O código abre o assunto: a notificação do celular mostra
 * o assunto (às vezes cortado), e assim dá para ler o código sem abrir o e-mail.
 */
export function loginCodeMessage(code: string): { subject: string; text: string } {
  return {
    subject: `${code} é o seu código do Busu`,
    text: [
      `Seu código para entrar no Busu é ${code}.`,
      "",
      "Ele vale por 10 minutos e só serve uma vez.",
      "Se não foi você quem pediu, pode ignorar esta mensagem.",
    ].join("\n"),
  };
}

/**
 * Só para desenvolvimento: em vez de enviar, escreve o código no registro do servidor.
 * node.ts só o cria com AUTH_DEV_LOG_CODES=1, e recusa subir com essa opção em produção.
 */
export function createLogMailer(log: (line: string) => void = console.log): Mailer {
  return {
    async sendLoginCode(email, code) {
      log(`login (AUTH_DEV_LOG_CODES=1, sem envio de e-mail): código de ${email}: ${code}`);
    },
  };
}
