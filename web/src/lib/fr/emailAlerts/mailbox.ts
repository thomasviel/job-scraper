/**
 * Fork addition: reads job alert e-mails from a dedicated mailbox over IMAP (read-only: nothing is
 * marked, moved or deleted). Credentials come from the environment only (GitHub secrets):
 *   EMAIL_IMAP_USER      the dedicated address
 *   EMAIL_IMAP_PASSWORD  an app password (Gmail: Google account > Security > App passwords)
 *   EMAIL_IMAP_HOST      optional, default imap.gmail.com
 * The inbox and the spam folder are both read, since alerts sometimes land in spam.
 */
import fs from "fs";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";

export interface AlertEmail {
  from: string;
  subject: string;
  date: Date | null;
  html: string;
}

export function mailboxConfigured(): boolean {
  return Boolean(process.env.EMAIL_IMAP_USER && process.env.EMAIL_IMAP_PASSWORD);
}

async function toAlertEmail(source: Buffer): Promise<AlertEmail> {
  const mail = await simpleParser(source);
  return {
    from: mail.from?.text || "",
    subject: mail.subject || "",
    date: mail.date || null,
    html: typeof mail.html === "string" ? mail.html : mail.textAsHtml || "",
  };
}

/** Reads saved .eml files (local tests). */
export async function readEmlFiles(paths: string[]): Promise<AlertEmail[]> {
  return Promise.all(paths.map((p) => toAlertEmail(fs.readFileSync(p))));
}

/**
 * E-mails received in the last `days` days whose sender matches `fromFilter`, from the inbox and
 * the spam folder. The IMAP search is by date only (servers differ on FROM search).
 */
export async function fetchAlertEmails(days: number, fromFilter: (from: string) => boolean): Promise<AlertEmail[]> {
  const client = new ImapFlow({
    host: process.env.EMAIL_IMAP_HOST || "imap.gmail.com",
    port: 993,
    secure: true,
    auth: { user: process.env.EMAIL_IMAP_USER || "", pass: process.env.EMAIL_IMAP_PASSWORD || "" },
    logger: false,
  });
  await client.connect();
  const out: AlertEmail[] = [];
  try {
    const folders = await client.list();
    const toRead = folders
      .filter((f) => f.specialUse === "\\Inbox" || f.path.toUpperCase() === "INBOX" || f.specialUse === "\\Junk")
      .map((f) => f.path);
    const since = new Date(Date.now() - days * 24 * 3600 * 1000);

    for (const path of [...new Set(toRead)]) {
      const lock = await client.getMailboxLock(path, { readOnly: true });
      try {
        const uids = await client.search({ since }, { uid: true });
        if (!uids || uids.length === 0) continue;
        for await (const msg of client.fetch(uids, { envelope: true, source: true }, { uid: true })) {
          const from = (msg.envelope?.from || []).map((a) => a.address || "").join(", ");
          if (!fromFilter(from) || !msg.source) continue;
          out.push(await toAlertEmail(msg.source));
        }
        console.log(`[E-mails] Dossier "${path}" lu.`);
      } finally {
        lock.release();
      }
    }
  } finally {
    await client.logout().catch(() => undefined);
  }
  return out;
}
