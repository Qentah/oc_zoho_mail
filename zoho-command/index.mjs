// Commande /zoho_mail : menu deterministe, sans tour de modele.
// Plugin natif OpenClaw (pas un bundle Agent Plugins) car seul un plugin
// enregistre une commande qui court-circuite le LLM.

const MENU = [
  "📬 Zoho Mail — choisis une action :",
  "1️⃣ Non-lus",
  "2️⃣ Derniers mails (INBOX)",
  "3️⃣ Rechercher un mail",
  "4️⃣ Brouillons",
  "5️⃣ Labels",
  "6️⃣ Écrire un brouillon",
  "",
  "Réponds par le numéro (ex. 1).",
].join("\n");

const BUTTONS = [
  { label: "1️⃣ Non-lus", value: "1" },
  { label: "2️⃣ Derniers mails", value: "2" },
  { label: "3️⃣ Rechercher", value: "3" },
  { label: "4️⃣ Brouillons", value: "4" },
  { label: "5️⃣ Labels", value: "5" },
  { label: "6️⃣ Écrire", value: "6" },
];

export default {
  id: "zoho-command",
  name: "Zoho Command",
  description: "Commande /zoho_mail : menu Zoho Mail deterministe (sans LLM).",
  register(api) {
    api.registerCommand({
      name: "zoho_mail",
      description: "Menu Zoho Mail (choix d'action, sans LLM)",
      handler: async () => ({
        text: MENU,
        presentation: { blocks: [{ type: "buttons", buttons: BUTTONS }] },
      }),
    });
  },
};
