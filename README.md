# oc-zoho-mail

Plugin **Zoho Mail** pour OpenClaw : un serveur MCP local (`zoho`) sans dépendance et un plugin natif pour la commande déterministe `/zoho_mail`.

Le serveur MCP expose 14 outils `zoho_*` (lecture, recherche, labels, brouillons, envoi, appels bruts à l'API Zoho Mail) et ajoute des `suggestedButtons` pour les boutons Telegram d'OpenClaw.

## Contenu

| Chemin | Rôle |
| --- | --- |
| `zoho/` | Bundle Agent Plugins : `plugin.json`, `mcp.json`, le serveur MCP (`server/zoho-mcp-server.ts`) et le skill (`skills/zoho-mail/SKILL.md`). |
| `zoho-command/` | Plugin natif OpenClaw : enregistre la commande `/zoho_mail` (menu déterministe, sans tour de LLM). |

## Installation dans OpenClaw

Déclarer les deux dossiers comme plugins chargés depuis le disque :

```nix
plugins = {
  load.paths = [
    "/chemin/vers/oc-zoho-mail/zoho"
    "/chemin/vers/oc-zoho-mail/zoho-command"
  ];
  entries."zoho-command" = {
    enabled = true;
  };
};
```

Le bundle `zoho` est reconnu par son `plugin.json` / `mcp.json` ; le plugin `zoho-command` par `openclaw.plugin.json` et `package.json` (`openclaw.extensions`).

## Configuration

Le serveur MCP lit sa configuration depuis le fichier pointé par `ZOHO_ENV_FILE` (par défaut `/var/lib/openclaw/secrets/zoho.env`, permissions `0600`) et met le jeton OAuth en cache dans `ZOHO_TOKEN_CACHE` (par défaut `/var/lib/openclaw/zoho-token.json`). Les variables d'environnement du processus priment sur le fichier.

Copier `zoho.env.example` et renseigner :

```dotenv
ZOHO_CLIENT_ID=...
ZOHO_CLIENT_SECRET=...
ZOHO_REFRESH_TOKEN=...
ZOHO_DC=eu
ZOHO_FROM=you@example.com
# facultatif : ZOHO_ACCOUNT_ID=...
```

Scopes OAuth requis : `ZohoMail.accounts.READ,ZohoMail.messages.ALL,ZohoMail.folders.READ,ZohoMail.tags.READ`.

Le refresh token est renouvelé automatiquement ; en cas de 401, le serveur force un nouveau jeton et retente une fois.

## Outils MCP

`zoho_unread`, `zoho_search`, `zoho_list`, `zoho_read`, `zoho_mark_read`, `zoho_mark_unread`, `zoho_move`, `zoho_delete`, `zoho_labels`, `zoho_draft`, `zoho_reply`, `zoho_send`, `zoho_raw`, `zoho_menu`.

Chaque réponse contenant une liste ou un message ajoute `suggestedButtons: [{label, value}]` à envoyer dans Telegram (format legacy `{label, value}`, voir le skill).

## Commande `/zoho_mail`

`zoho-command` enregistre une commande qui renvoie un menu numéroté (non-lus, derniers mails, recherche, brouillons, labels, écrire un brouillon) sans aucun tour de modèle.

## Vérification locale

Avec Node.js ≥ 24 :

```bash
node --check zoho-command/index.mjs
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  | ZOHO_ENV_FILE=/nonexistent node zoho/server/zoho-mcp-server.ts
```

## Licence

MIT
