# One TypeScript PNR monorepo: shared domain package + Fastify API + React web

The brief assesses a working end-to-end product plus code structure. We chose a single pnpm/npm-workspaces TypeScript monorepo: `packages/shared` (zod schemas, domain types, rules) imported by both `apps/api` (Fastify + node-postgres) and `apps/web` (React + Vite + Tailwind, plain fetch client).

**Rejected**: separate repos or a framework that mixes client and server code (Next.js full-stack) — the brief's grading favours seeing a clear client/server seam with role enforcement visible on the server, and a shared package keeps request/response types honest without codegen tooling.

**Consequences**: one `npm install` at the root, one TypeScript config base, cross-package type errors caught at compile time; deployment stays two free-tier artefacts (Render API + static web host) plus the database.
