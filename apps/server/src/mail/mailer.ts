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

/** O assunto e o texto do e-mail, num lugar só. */
export function loginCodeMessage(code: string): { subject: string; text: string } {
  return {
    subject: `Seu código do Busu: ${code}`,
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
 * Nunca use em produção (node.ts não o cria com NODE_ENV=production).
 */
export function createLogMailer(log: (line: string) => void = console.log): Mailer {
  return {
    async sendLoginCode(email, code) {
      log(`login (sem envio de e-mail configurado): código de ${email}: ${code}`);
    },
  };
}
