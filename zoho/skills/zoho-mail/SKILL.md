---
name: zoho-mail
description: Zoho Mail via MCP (14 tools zoho_*), CLI helper, draft flow with clickable Telegram buttons, unread watcher automation.
user-invocable: false
---

## Commande /zoho_mail (déterministe, sans LLM)
`/zoho_mail` est dispatchée directement vers l'outil MCP `zoho_menu` (aucun tour de modèle) : elle renvoie le menu numéroté (non-lus, derniers mails, recherche, brouillons, labels, écrire). L'utilisateur répond par le numéro, et la suite est traitée normalement (outils `zoho_*`).

## Bundle Zoho
Ce bundle fournit le serveur MCP `zoho` (stdio, 14 outils `zoho_*`) et ce skill. Le serveur lit sa configuration dans le fichier pointé par `ZOHO_ENV_FILE` (par défaut `/var/lib/openclaw/secrets/zoho.env`, permissions `0600`) et met le jeton en cache dans `ZOHO_TOKEN_CACHE` (par défaut `/var/lib/openclaw/zoho-token.json`).

Variables d'environnement attendues :

```dotenv
ZOHO_CLIENT_ID=...
ZOHO_CLIENT_SECRET=...
ZOHO_REFRESH_TOKEN=...
ZOHO_DC=eu
ZOHO_FROM=you@example.com
# facultatif : ZOHO_ACCOUNT_ID=...
```

Scopes OAuth : `ZohoMail.accounts.READ,ZohoMail.messages.ALL,ZohoMail.folders.READ,ZohoMail.tags.READ` (labels = tags).

Outils : `zoho_unread`, `zoho_search`, `zoho_list`, `zoho_read`, `zoho_mark_read`, `zoho_mark_unread`, `zoho_move`, `zoho_delete`, `zoho_labels`, `zoho_draft`, `zoho_reply`, `zoho_send`, `zoho_raw`, `zoho_menu`. Le serveur MCP retente automatiquement sur 401 (refresh token).

## Flux brouillon
Quand un brouillon Zoho est créé à la demande (`zoho_draft`) :
1. Répondre avec le récap (de, à, sujet, messageId) dans un seul message.
2. Envoyer les boutons cliquables dans Telegram (voir « Boutons » ci-dessous) : Envoyer / Voir / Supprimer.
3. Un clic renvoie `callback_data: <value>` dans la session → traiter :
   - `zoho:send:<id>` = envoyer le brouillon
   - `zoho:view:<id>` = relire (brouillon : `GET /accounts/<acct>/folders/<folderId>/messages/<id>/content` via `zoho_raw` ; le chemin court de `zoho_read` renvoie 404 pour un brouillon)
   - `zoho:delete:<folder>:<id>` = supprimer (`zoho:delete:<id>` sans dossier = Drafts)
   - `zoho:unread`, `zoho:markread:<id>`, `zoho:reply:<id>` (demander le texte à l'utilisateur)
4. Ne jamais envoyer un mail sans clic/accord explicite.

## Boutons de prochaine étape (toute action MCP)
Chaque réponse des outils `zoho_*` contient `suggestedButtons: [{label, value}]`. Règle : après CHAQUE appel d'outil MCP zoho, envoyer ces boutons dans le chat Telegram.
Format **obligatoire** : forme legacy `{label, value}` — PAS `{label, action:{type:"callback", value}}` (avec un objet `action`, OpenClaw emballe la valeur en `tgcb1:<checksum>:<value>` réservé aux handlers de plugins → « This action is no longer available. »).
Un seul message : texte + boutons ensemble, puis terminer le tour par `NO_REPLY` :
```bash
OW=$(systemctl show openclaw -p ExecStart --value | sed -n 's/.*path=\([^ ]*\).*/\1/p')
CFG=$(systemctl show openclaw -p Environment --value | tr ' ' '\n' | sed -n 's/^OPENCLAW_CONFIG_PATH=//p' | head -1)
OPENCLAW_CONFIG_PATH="$CFG" $OW message send --channel telegram --target <TELEGRAM_CHAT_ID> \
  --message "Texte court" \
  --presentation '{"blocks":[{"type":"buttons","buttons":[{"label":"👁 Voir","value":"zoho:view:<id>"}]}]}'
```

## Veille mails non lus (automation)
Script de lecture : `/var/lib/openclaw/workspace/scripts/zoho-unread.js` → JSON `[{id, from, subject}]`.
Automation `zoho-unread-watch` (declarationKey `zoho:unread-watch`, every 15 min, sessionTarget isolated, delivery announce telegram:<TELEGRAM_CHAT_ID>) : trigger Code Mode qui appelle le script et compare à `trigger.state.ids` (1er passage = mémorise sans notifier).
