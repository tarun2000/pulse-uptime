import nodemailer, { type Transporter } from "nodemailer";
import type { Env } from "../../env";
import type { Logger } from "../../logger";
import { renderAlert } from "../templates";
import type { Sender } from "./types";

/**
 * Email: Resend in production (with its Idempotency-Key header, so a retried job can't
 * produce a second email), SMTP (Mailpit) in development, console as the last resort.
 */
export function createEmailSender(env: Env, log: Logger): Sender {
  let smtp: Transporter | null = null;
  if (!env.RESEND_API_KEY && env.SMTP_HOST) {
    smtp = nodemailer.createTransport({ host: env.SMTP_HOST, port: env.SMTP_PORT, secure: false, ignoreTLS: true });
  }

  return async ({ channel, payload, idempotencyKey }) => {
    const to = channel.config.email;
    if (!to) throw new Error("Email channel has no address");
    const msg = renderAlert(payload);

    if (env.RESEND_API_KEY) {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${env.RESEND_API_KEY}`,
          "content-type": "application/json",
          "idempotency-key": idempotencyKey.slice(0, 256),
        },
        body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject: msg.subject, html: msg.html, text: msg.text }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`Resend responded ${res.status}: ${(await res.text()).slice(0, 200)}`);
      return;
    }

    log.info({ to, subject: msg.subject }, "email alert (dev transport)");
    if (smtp) {
      await smtp.sendMail({
        from: env.EMAIL_FROM,
        to,
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
        headers: { "X-Pulse-Idempotency-Key": idempotencyKey },
      });
    } else {
      console.log(`\n──── EMAIL to ${to} ────\n${msg.subject}\n\n${msg.text}\n────────────────────────\n`);
    }
  };
}
