// Minimal typings for the part of nodemailer the SMTP adapter uses. @types/nodemailer is not installed because it
// pulls in the whole AWS SES SDK as a dependency.
declare module 'nodemailer' {
  export interface SendMailOptions {
    from?: string;
    to?: string;
    subject?: string;
    html?: string;
    text?: string;
    headers?: Record<string, string>;
  }
  export interface SentMessageInfo {
    messageId: string;
  }
  export interface Transporter {
    sendMail(mail: SendMailOptions): Promise<SentMessageInfo>;
  }
  export interface SmtpOptions {
    host?: string;
    port?: number;
    secure?: boolean;
    requireTLS?: boolean;
    auth?: { user: string; pass: string };
    connectionTimeout?: number;
    greetingTimeout?: number;
    socketTimeout?: number;
  }
  export function createTransport(options: SmtpOptions): Transporter;
}
