# VELORA Backend — Modular API

The active backend is the SQLite-based service in `server/src`. It keeps the existing VELORA project and its SQLite data model while adding a modular API.

## Modules

- `src/server.js` — Express application, middleware, CORS, sessions and route mounting.
- `src/config.js` — environment configuration and validation.
- `src/database.js` — SQLite schema, additive legacy migrations, persistent sessions, audit events and catalog seed.
- `src/auth.js` — Discord OAuth2, session lifecycle, token refresh, membership and Owner/Admin authorization.
- `src/orders.js` — server-priced orders and customer order history/details.
- `src/payments.js` — manual transfer evidence, admin review, amount/order ownership checks and encrypted digital delivery.
- `src/tickets.js` — customer support tickets and member replies.
- `src/admin.js` — dashboard, product catalog, inventory, orders, tickets, users and audit endpoints.

## Local setup

1. Install Node.js 22.5 or newer.
2. Copy `.env.example` to `.env` and set the required values. Never put `.env` or real secrets in the APK or Git.
3. Configure a Discord OAuth2 application with scopes `identify` and `guilds.members.read` and add `DISCORD_REDIRECT_URI` exactly to OAuth2 Redirects.
4. Set `DISCORD_OWNER_ID` and comma-separated `DISCORD_ADMIN_ROLE_IDS`.
5. Generate `SESSION_SECRET` (at least 32 characters) and a 32-byte `INVENTORY_ENCRYPTION_KEY` (64 hex characters). Keep the inventory key backed up securely; without it stored codes cannot be decrypted.
6. Set `CORS_ORIGIN` to exact trusted origins, including `https://appassets.androidplatform.net` for the Android app and the production website origin if one is used.
7. Run `npm install`, `npm run check`, then `npm start`.

The API creates `DB_PATH` and `DATA_DIR` as needed. Keep both on persistent storage in production.

## Main API

- `GET /health`
- `GET /api/products`, `GET /api/categories`
- `GET /auth/discord`, `GET /auth/discord/callback`, `POST /auth/logout`, `GET /auth/me`
- `POST /api/orders`, `GET /api/orders`, `GET /api/orders/:id`, `GET /api/orders/:id/delivery`
- `GET /api/payment-info`, `POST /api/payments`, `GET /api/payments`
- `GET /api/admin/payments`, `PATCH /api/admin/payments/:id/status`
- `POST /api/tickets`, `GET /api/tickets`, `GET /api/tickets/:id`, `POST /api/tickets/:id/replies`
- `GET /api/admin/overview`, `/products`, `/orders`, `/tickets`, `/users`, `/audit`
- Owner-only product changes: `POST/PATCH /api/admin/products...`; inventory import: `POST /api/admin/products/:id/inventory`

## Digital inventory and payment safety

- Prices are read from SQLite on the server; client-submitted prices are ignored.
- A payment request is attached to an order owned by the signed-in Discord user. The submitted amount is set by the server from the order total.
- A transfer is still only evidence of payment. An Owner/Admin must verify the transfer outside VELORA and confirm it.
- On confirmation, digital stock is checked and delivered in one SQLite transaction. Codes are encrypted at rest with AES-256-GCM.
- Digital delivery is returned only to the order owner after the order is marked paid/delivered.
- Physical/non-code items are marked paid and require an external/manual fulfilment workflow; do not describe them as auto-delivered.

## Legacy database preservation

Startup performs additive migrations and preserves the old `orders`, `payments`, `tickets`, `audit` and `sessions` tables. Legacy order line items are copied into `order_items` when possible. Back up the SQLite database before deploying any schema change.

## Deployment

The active Render blueprint is `server/render.yaml` and uses the SQLite database on a persistent disk. Do not deploy `server/cloud/render.yaml` for the main VELORA service; that folder is an older, separate PostgreSQL payment prototype retained for reference and is not the active API.

## Still required from the project owner

- A real Discord application, server ID, Owner ID and Admin role IDs.
- A production API host/domain and exact OAuth callback URL.
- A trusted payment recipient phone/account and a human payment-review process.
- Real product prices, categories, supplier arrangements and digital stock codes.
- Secure backups of the SQLite file and `INVENTORY_ENCRYPTION_KEY`.
- Real-device Android WebView + Discord OAuth validation and an independent security review before public sales.
