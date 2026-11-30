/**
 * Todos os e-mails do app: o código de login e os avisos. Os textos são fixos e ficam aqui; quem fala com
 * o serviço de e-mail fica num arquivo próprio (hostinger.ts). Nenhum texto escrito por usuário entra.
 */

export interface MailMessage {
  subject: string;
  text: string;
}

export interface Mailer {
  sendLoginCode(email: string, code: string): Promise<void>;
  /** Avisos e convites. */
  sendNotice(email: string, message: MailMessage): Promise<void>;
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
export function loginCodeMessage(code: string): MailMessage {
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

const dateText = (at: number) => new Date(at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/** `url`: o endereço do app (PUBLIC_URL). */
export function approvedMessage(url: string): MailMessage {
  return {
    subject: "Seu acesso ao Busu foi aprovado",
    text: ["Seu pedido de acesso ao Busu foi aprovado.", "", `Para entrar, abra ${url} e use este mesmo e-mail.`].join("\n"),
  };
}

const optOutLines = (optOutUrl: string) => ["", `Para não receber mais convites do Busu: ${optOutUrl}`];

/** `reserved`: convite de operator, com vaga guardada. */
export function inviteMessage(invite: { by: string; url: string; optOutUrl: string; expiresAt: number; reserved: boolean }): MailMessage {
  const until = dateText(invite.expiresAt);
  return {
    subject: "Convite para o Busu",
    text: [
      `${invite.by} convidou você para o Busu, o app de ônibus de Juiz de Fora.`,
      "",
      `Para entrar, abra ${invite.url} e use este mesmo e-mail.`,
      invite.reserved
        ? `Sua vaga está reservada até ${until}.`
        : `Você entra direto enquanto houver vaga. O convite vale até ${until}.`,
      "",
      "Se você não conhece quem convidou, pode ignorar esta mensagem.",
      ...optOutLines(invite.optOutUrl),
    ].join("\n"),
  };
}

export function promotionMessage(invite: { url: string; optOutUrl: string; expiresAt: number }): MailMessage {
  return {
    subject: "Convite para ser operator do Busu",
    text: [
      "Você foi convidado para ser operator do Busu. Operators cuidam dos pedidos, das vagas e dos convites.",
      "",
      `Para aceitar, abra ${invite.url}, entre com este mesmo e-mail e confirme no app.`,
      `O convite vale até ${dateText(invite.expiresAt)}. Só abrir o link não muda nada.`,
      "",
      "Se você não esperava este convite, pode ignorar esta mensagem.",
      ...optOutLines(invite.optOutUrl),
    ].join("\n"),
  };
}

export function queueMessage(count: number, url: string): MailMessage {
  return {
    subject: "Novo pedido de acesso ao Busu",
    text: [
      `Há pedido novo na fila do Busu. Total esperando: ${count}.`,
      "",
      `Para ver, abra ${url} e vá em Ajustes > Pessoas.`,
    ].join("\n"),
  };
}

/**
 * Só para desenvolvimento: em vez de enviar, escreve o código no registro do servidor. Dos avisos sai
 * só o assunto. node.ts só o cria com AUTH_DEV_LOG_CODES=1, e recusa subir com essa opção em produção.
 */
export function createLogMailer(log: (line: string) => void = console.log): Mailer {
  return {
    async sendLoginCode(email, code) {
      log(`login (AUTH_DEV_LOG_CODES=1, sem envio de e-mail): código de ${email}: ${code}`);
    },
    async sendNotice(email, message) {
      log(`aviso (AUTH_DEV_LOG_CODES=1, sem envio de e-mail): "${message.subject}" para ${maskEmail(email)}`);
    },
  };
}
