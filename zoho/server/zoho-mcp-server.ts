#!/usr/bin/env node
// Zoho Mail MCP server (stdio, zero dependency) for OpenClaw
// Outils: zoho_unread, zoho_search, zoho_list, zoho_read, zoho_mark_read/unread, zoho_move,
//         zoho_delete, zoho_labels, zoho_draft, zoho_reply, zoho_send, zoho_raw

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createInterface } from "node:readline";

const ENV_FILE = process.env.ZOHO_ENV_FILE ?? "/var/lib/openclaw/secrets/zoho.env";
const TOKEN_CACHE = process.env.ZOHO_TOKEN_CACHE ?? "/var/lib/openclaw/zoho-token.json";

function loadEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  if (existsSync(ENV_FILE)) {
    for (const line of readFileSync(ENV_FILE, "utf8").split("\n")) {
      const t = line.trim();
      if (!t || t.startsWith("#") || !t.includes("=")) continue;
      const i = t.indexOf("=");
      out[t.slice(0, i).trim()] = t.slice(i + 1).trim().replace(/^["']|["']$/g, "");
    }
  }
  for (const k of ["ZOHO_CLIENT_ID", "ZOHO_CLIENT_SECRET", "ZOHO_REFRESH_TOKEN", "ZOHO_DC", "ZOHO_ACCOUNT_ID", "ZOHO_FROM"]) {
    if (process.env[k]) out[k] = process.env[k] as string;
  }
  out.ZOHO_DC ??= "com";
  return out;
}

let env = loadEnv();
const dc = (): string => env.ZOHO_DC ?? "com";
let tokenCache: { token: string; expires: number } | null = null;
let acctCache: string | null = null;

function saveToken(tok: string, expiresIn: number): void {
  tokenCache = { token: tok, expires: Date.now() / 1000 + expiresIn };
  try {
    writeFileSync(TOKEN_CACHE, JSON.stringify(tokenCache), { mode: 0o600 });
  } catch {}
}

async function accessToken(force = false): Promise<string> {
  if (!force && tokenCache && tokenCache.expires > Date.now() / 1000 + 60) return tokenCache.token;
  if (!force && existsSync(TOKEN_CACHE)) {
    try {
      const c = JSON.parse(readFileSync(TOKEN_CACHE, "utf8"));
      if (c.token && c.expires > Date.now() / 1000 + 60) {
        tokenCache = c;
        return c.token;
      }
    } catch {}
  }
  const res = await fetch(`https://accounts.zoho.${dc()}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: env.ZOHO_CLIENT_ID ?? "",
      client_secret: env.ZOHO_CLIENT_SECRET ?? "",
      refresh_token: env.ZOHO_REFRESH_TOKEN ?? "",
    }),
  });
  const j: any = await res.json();
  if (!j.access_token) throw new Error("refresh token invalide: " + JSON.stringify(j));
  saveToken(j.access_token, Number(j.expires_in ?? 3600));
  return j.access_token;
}

async function api(method: string, path: string, body?: unknown, retried = false): Promise<any> {
  const tok = await accessToken(retried);
  const res = await fetch(`https://mail.zoho.${dc()}/api${path}`, {
    method,
    headers: {
      Accept: "application/json",
      Authorization: "Zoho-oauthtoken " + tok,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && !retried) {
    // Jeton invalide (expire ou remplace apres un refresh): on force un nouveau
    // refresh token et on retente une seule fois.
    tokenCache = null;
    return api(method, path, body, true);
  }
  const text = await res.text();
  let j: any;
  try { j = text ? JSON.parse(text) : {}; } catch { j = { raw: text }; }
  if (!res.ok) throw new Error(`Zoho HTTP ${res.status}: ${text.slice(0, 600)}`);
  return j;
}

async function accountId(): Promise<string> {
  if (env.ZOHO_ACCOUNT_ID) return env.ZOHO_ACCOUNT_ID;
  if (acctCache) return acctCache;
  const j = await api("GET", "/accounts");
  const d = j?.data?.[0];
  const id = d?.accountId ?? d?.zuid;
  if (!id) throw new Error("compte Zoho introuvable: " + JSON.stringify(j).slice(0, 300));
  acctCache = String(id);
  return acctCache;
}

async function folderId(ref?: string): Promise<string | undefined> {
  if (!ref) return undefined;
  if (/^\d+$/.test(ref)) return ref;
  const j = await api("GET", `/accounts/${await accountId()}/folders`);
  for (const f of j?.data ?? []) {
    if (String(f.folderName ?? "").toLowerCase() === ref.toLowerCase()) return String(f.folderId);
  }
  throw new Error(`dossier introuvable: ${ref}`);
}

function slim(j: any): any {
  // compacter la reponse pour le modele
  if (j?.data && Array.isArray(j.data)) {
    return {
      status: j.status,
      count: j.data.length,
      data: j.data.map((m: any) => ({
        messageId: m.messageId ?? m.messageID,
        threadId: m.threadId,
        folderId: m.folderId,
        from: m.fromAddress ?? m.sender,
        subject: m.subject,
        date: m.receivedTime ?? m.sentDateInGMT ?? m.date,
        unread: m.status === "0" || m.read === false || m.isRead === false,
        summary: (m.summary ?? "").slice(0, 200),
        hasAttachment: m.hasAttachment,
      })),
    };
  }
  return j;
}

const S = { type: "object", additionalProperties: false } as const;
const TOOLS = [
  {
    name: "zoho_unread",
    description: "Liste les mails non lus de la boite de reception.",
    inputSchema: { type: "object", additionalProperties: false, properties: { limit: { type: "integer", minimum: 1, maximum: 50 } } },
  },
  {
    name: "zoho_search",
    description: "Recherche des mails (syntaxe Zoho: from:, subject:, date:, mot-cle).",
    inputSchema: { type: "object", additionalProperties: false, required: ["query"], properties: {
      query: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 50 } } },
  },
  {
    name: "zoho_list",
    description: "Liste les mails d'un dossier (INBOX, Sent, Drafts...) avec filtre de statut.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      folder: { type: "string" }, status: { type: "string", enum: ["all", "read", "unread"] },
      limit: { type: "integer", minimum: 1, maximum: 50 }, start: { type: "integer", minimum: 1 } } },
  },
  {
    name: "zoho_read",
    description: "Lit le contenu complet d'un mail (messageId).",
    inputSchema: { type: "object", additionalProperties: false, required: ["message_id"], properties: {
      message_id: { type: "string" } } },
  },
  {
    name: "zoho_mark_read",
    description: "Marque des mails comme lus.",
    inputSchema: { type: "object", additionalProperties: false, required: ["message_ids"], properties: {
      message_ids: { type: "array", items: { type: "string" } } } },
  },
  {
    name: "zoho_mark_unread",
    description: "Marque des mails comme non lus.",
    inputSchema: { type: "object", additionalProperties: false, required: ["message_ids"], properties: {
      message_ids: { type: "array", items: { type: "string" } } } },
  },
  {
    name: "zoho_move",
    description: "Deplace des mails vers un dossier (nom ou folderId).",
    inputSchema: { type: "object", additionalProperties: false, required: ["folder", "message_ids"], properties: {
      folder: { type: "string" }, message_ids: { type: "array", items: { type: "string" } } } },
  },
  {
    name: "zoho_delete",
    description: "Supprime un mail d'un dossier.",
    inputSchema: { type: "object", additionalProperties: false, required: ["folder", "message_id"], properties: {
      folder: { type: "string" }, message_id: { type: "string" } } },
  },
  {
    name: "zoho_labels",
    description: "Liste les labels du compte.",
    inputSchema: S,
  },
  {
    name: "zoho_draft",
    description: "Cree un brouillon (non envoye).",
    inputSchema: { type: "object", additionalProperties: false, required: ["to", "subject", "body"], properties: {
      to: { type: "string" }, subject: { type: "string" }, body: { type: "string" },
      html: { type: "boolean" }, from: { type: "string" } } },
  },
  {
    name: "zoho_reply",
    description: "Repond dans le fil d'un mail.",
    inputSchema: { type: "object", additionalProperties: false, required: ["message_id", "to", "body"], properties: {
      message_id: { type: "string" }, to: { type: "string" }, body: { type: "string" },
      subject: { type: "string" }, html: { type: "boolean" } } },
  },
  {
    name: "zoho_send",
    description: "Envoie un mail (a utiliser avec parcimonie, confirmation humaine).",
    inputSchema: { type: "object", additionalProperties: false, required: ["to", "subject", "body"], properties: {
      to: { type: "string" }, subject: { type: "string" }, body: { type: "string" },
      html: { type: "boolean" }, from: { type: "string" } } },
  },
  {
    name: "zoho_raw",
    description: "Appel brut a l'API Zoho Mail (method + path /accounts/... + body JSON optionnel).",
    inputSchema: { type: "object", additionalProperties: false, required: ["method", "path"], properties: {
      method: { type: "string", enum: ["GET", "POST", "PUT", "DELETE"] },
      path: { type: "string" }, body: { type: "object" } } },
  },
  {
    name: "zoho_menu",
    description: "Menu d'actions Zoho Mail (repond par un numero ou une action).",
    inputSchema: S,
  },
];

async function callTool(name: string, a: any): Promise<any> {
  if (name === "zoho_menu") {
    return "📬 Zoho Mail — choisis une action :\n" +
      "1️⃣ Non-lus\n" +
      "2️⃣ Derniers mails (INBOX)\n" +
      "3️⃣ Rechercher un mail\n" +
      "4️⃣ Brouillons\n" +
      "5️⃣ Labels\n" +
      "6️⃣ Écrire un brouillon\n\n" +
      "Réponds par le numéro (ex. 1). /zoho_mail pour revoir ce menu.";
  }
  const acct = name === "zoho_labels" || name === "zoho_raw" ? "" : await accountId();
  switch (name) {
    case "zoho_unread": {
      const fid = await folderId("INBOX");
      return slim(await api("GET", `/accounts/${acct}/messages/view?limit=${a.limit ?? 20}&start=1&status=unread&folderId=${fid}`));
    }
    case "zoho_search":
      return slim(await api("GET", `/accounts/${acct}/messages/search?searchKey=${encodeURIComponent(a.query)}&limit=${a.limit ?? 20}&start=1`));
    case "zoho_list": {
      const q = new URLSearchParams({ limit: String(a.limit ?? 20), start: String(a.start ?? 1), status: a.status ?? "all" });
      const fid = await folderId(a.folder ?? "INBOX");
      if (fid) q.set("folderId", fid);
      return slim(await api("GET", `/accounts/${acct}/messages/view?${q}`));
    }
    case "zoho_read":
      return await api("GET", `/accounts/${acct}/messages/${a.message_id}/content`);
    case "zoho_mark_read":
    case "zoho_mark_unread":
      return await api("PUT", `/accounts/${acct}/updatemessage`, {
        mode: name === "zoho_mark_read" ? "markAsRead" : "markAsUnread",
        messageId: a.message_ids.map((x: string) => (/^\d+$/.test(x) ? Number(x) : x)),
      });
    case "zoho_move": {
      const fid = await folderId(a.folder);
      return await api("PUT", `/accounts/${acct}/updatemessage`, {
        mode: "move", folderId: fid,
        messageId: a.message_ids.map((x: string) => (/^\d+$/.test(x) ? Number(x) : x)),
      });
    }
    case "zoho_delete": {
      const fid = await folderId(a.folder);
      return await api("DELETE", `/accounts/${acct}/folders/${fid}/messages/${a.message_id}`);
    }
    case "zoho_labels":
      return await api("GET", `/accounts/${await accountId()}/labels`);
    case "zoho_draft":
      return await api("POST", `/accounts/${acct}/messages`, {
        fromAddress: a.from ?? env.ZOHO_FROM ?? "", toAddress: a.to, subject: a.subject,
        content: a.body, mode: "draft", mailFormat: a.html ? "html" : "plaintext",
      });
    case "zoho_reply":
      return await api("POST", `/accounts/${acct}/messages/${a.message_id}`, {
        fromAddress: env.ZOHO_FROM ?? "", toAddress: a.to, subject: a.subject ?? "",
        content: a.body, action: "Reply", mailFormat: a.html ? "html" : "plaintext",
      });
    case "zoho_send":
      return await api("POST", `/accounts/${acct}/messages`, {
        fromAddress: a.from ?? env.ZOHO_FROM ?? "", toAddress: a.to, subject: a.subject,
        content: a.body, mailFormat: a.html ? "html" : "plaintext",
      });
    case "zoho_raw":
      return await api(a.method, a.path, a.body);
    default:
      throw new Error("outil inconnu: " + name);
  }
}

function suggestFor(name: string, a: any, res: any): Array<{ label: string; value: string }> {
  const b: Array<{ label: string; value: string }> = [];
  if (name === "zoho_menu") return b;
  const list: any[] = Array.isArray(res?.data) ? res.data : [];
  const cut = (s: any, n = 26) => String(s ?? "(sans objet)").replace(/\s+/g, " ").slice(0, n);
  if (name === "zoho_unread" || name === "zoho_list" || name === "zoho_search") {
    for (const m of list.slice(0, 3)) {
      if (!m?.messageId) continue;
      b.push({ label: "👁 " + cut(m.subject), value: "zoho:view:" + m.messageId });
    }
    if (name !== "zoho_unread") b.push({ label: "🔄 Non-lus", value: "zoho:unread" });
    if (list.length === 0) b.push({ label: "🔄 Rafraîchir", value: "zoho:unread" });
  } else if (name === "zoho_read") {
    const id = String(a?.message_id ?? res?.data?.messageId ?? "");
    if (id) {
      b.push({ label: "↩️ Répondre", value: "zoho:reply:" + id });
      b.push({ label: "✅ Marquer lu", value: "zoho:markread:" + id });
      b.push({ label: "🗑 Supprimer", value: "zoho:delete:INBOX:" + id });
    }
    b.push({ label: "⬅️ Non-lus", value: "zoho:unread" });
  } else if (name === "zoho_draft") {
    const id = String(res?.data?.messageId ?? "");
    if (id) {
      b.push({ label: "✉️ Envoyer", value: "zoho:send:" + id });
      b.push({ label: "👁 Voir", value: "zoho:view:" + id });
      b.push({ label: "🗑 Supprimer", value: "zoho:delete:Drafts:" + id });
    }
  } else {
    b.push({ label: "⬅️ Non-lus", value: "zoho:unread" });
  }
  return b;
}

function send(obj: unknown): void {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async (line: string) => {
  const t = line.trim();
  if (!t) return;
  let msg: any;
  try { msg = JSON.parse(t); } catch { return; }
  const id = msg.id;
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id, result: {
      protocolVersion: msg.params?.protocolVersion ?? "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "zoho-mail", version: "0.1.0" },
    }});
    return;
  }
  if (msg.method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    return;
  }
  if (msg.method === "tools/call") {
    try {
      const name = msg.params?.name;
      const args = msg.params?.arguments ?? {};
      const res = await callTool(name, args);
      const sug = suggestFor(name, args, res);
      let payload: any = res;
      if (sug.length > 0) {
        payload = res && typeof res === "object" && !Array.isArray(res)
          ? { ...res, suggestedButtons: sug }
          : { result: res, suggestedButtons: sug };
      }
      const text = typeof payload === "string" ? payload : JSON.stringify(payload, null, 1);
      send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }] } });
    } catch (e: any) {
      send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: String(e?.message ?? e) }], isError: true } });
    }
    return;
  }
  if (msg.method === "ping") { send({ jsonrpc: "2.0", id, result: {} }); return; }
  if (id !== undefined) {
    send({ jsonrpc: "2.0", id, error: { code: -32601, message: "method not found: " + msg.method } });
  }
});
