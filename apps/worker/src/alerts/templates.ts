import { formatDuration, type AlertPayload } from "@pulse/shared";

export interface RenderedAlert {
  subject: string;
  text: string;
  html: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function renderAlert(p: AlertPayload): RenderedAlert {
  const link = p.monitor.id === "test" ? p.appUrl : `${p.appUrl}/monitors/${p.monitor.id}`;
  let subject: string;
  let headline: string;
  let color: string;
  const rows: Array<[string, string]> = [["Monitor", p.monitor.name], ["URL", p.monitor.url]];

  switch (p.event) {
    case "MONITOR_DOWN":
      subject = `[DOWN] ${p.monitor.name}`;
      headline = `${p.monitor.name} is down`;
      color = "#e5484d";
      rows.push(["Cause", p.incident?.cause ?? "Unknown"], ["Since", new Date(p.incident?.startedAt ?? p.occurredAt).toUTCString()]);
      break;
    case "MONITOR_UP":
      subject = `[RECOVERED] ${p.monitor.name}`;
      headline = `${p.monitor.name} is back up`;
      color = "#30a46c";
      rows.push(["Downtime", formatDuration(p.incident?.durationSeconds ?? 0)], ["Original cause", p.incident?.cause ?? "Unknown"]);
      break;
    case "SSL_EXPIRING":
      subject = `[SSL] ${p.monitor.name}: certificate expires in ${p.ssl?.daysLeft ?? "?"} days`;
      headline = `TLS certificate for ${p.monitor.name} expires soon`;
      color = "#f5a524";
      rows.push(["Expires", new Date(p.ssl?.expiresAt ?? p.occurredAt).toUTCString()], ["Issuer", p.ssl?.issuer ?? "Unknown"]);
      break;
    default:
      subject = "[TEST] Pulse alert channel works";
      headline = "This is a test alert from Pulse";
      color = "#8b8d98";
      rows.push(["Note", "If you can read this, the channel is configured correctly."]);
  }

  const text = [headline, "", ...rows.map(([k, v]) => `${k}: ${v}`), "", `Open in Pulse: ${link}`].join("\n");
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f6f7;font-family:-apple-system,Segoe UI,Inter,sans-serif;color:#111">
<table role="presentation" width="100%" style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #e4e4e7;border-radius:6px">
<tr><td style="padding:20px 24px;border-bottom:1px solid #e4e4e7">
<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${color};margin-right:8px"></span>
<strong style="font-size:15px">${esc(headline)}</strong></td></tr>
<tr><td style="padding:16px 24px"><table role="presentation" style="font-size:13px;line-height:20px">
${rows.map(([k, v]) => `<tr><td style="color:#71717a;padding-right:16px;vertical-align:top">${esc(k)}</td><td style="font-family:ui-monospace,Menlo,monospace">${esc(v)}</td></tr>`).join("")}
</table></td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #e4e4e7"><a href="${esc(link)}" style="color:#111;font-size:13px">Open in Pulse &rarr;</a></td></tr>
</table><p style="text-align:center;color:#a1a1aa;font-size:11px">Sent by Pulse uptime monitoring</p></body></html>`;
  return { subject, text, html };
}
