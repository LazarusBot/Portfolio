# L'agent de la page Feedback

`src/pages/feedback.html` parle à ce Worker Cloudflare, qui fait répondre Claude (Opus 5.5) et garde chaque conversation.
Tant que `data-endpoint` est vide dans la page, elle répond avec des textes écrits d'avance : rien n'est envoyé.

## Mise en ligne (à faire une fois)

Dans ce dossier `worker/` :

1. `npm install`
2. `npx wrangler login` : connexion au compte Cloudflare (gratuit).
3. `npx wrangler kv namespace create FEEDBACK` : copier l'`id` affiché dans `wrangler.toml`.
4. Les deux secrets, que Wrangler demande sans les afficher :
   - `npx wrangler secret put ANTHROPIC_API_KEY` : une clé créée sur platform.claude.com (Settings → API keys).
     Mettre une limite de dépense mensuelle sur ce compte : la page est publique.
   - `npx wrangler secret put ADMIN_TOKEN` : une longue phrase au hasard, pour lire les retours.
5. `npx wrangler deploy` : il affiche l'adresse du Worker, du type `https://maxence-feedback.<compte>.workers.dev`.
6. Dans `src/pages/feedback.html`, mettre `data-endpoint="https://maxence-feedback.<compte>.workers.dev/chat"`.

## Lire les retours

```bash
curl -H "Authorization: Bearer <ADMIN_TOKEN>" https://maxence-feedback.<compte>.workers.dev/feedback
```

Ou dans le tableau de bord Cloudflare : Storage → KV → FEEDBACK, clés `chat:<date>:<id>`.

## Garde-fous

- Seules les pages listées dans `ALLOWED_ORIGINS` peuvent écrire à l'agent.
- 12 messages par conversation, 2 000 caractères par message, 30 messages par heure et par adresse IP.
- Réponses courtes (`effort: low`, 4 000 jetons au plus) : quelques centimes par conversation.
- Le texte de l'agent (son rôle, ce qu'il sait de Maxence) est `SYSTEM` dans `src/index.js`.
