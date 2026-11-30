/** Parece um e-mail? Só para avisar antes de enviar; quem valida de verdade é o servidor. */
export const isEmail = (text: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);
