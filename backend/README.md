# Backend - My Marketplace

## Requisitos
- Node 18+
- Docker (para Postgres) o un Postgres accesible

## Instrucciones rápidas

1. Copia `.env.example` a `.env` y ajusta variables si lo deseas.
2. Levanta Postgres:
   ```
   docker compose up -d
   ```
3. En la carpeta backend:
   ```
   cd backend
   npm install
   npx prisma generate
   npx prisma migrate dev --name init
   npm run dev
   ```
4. La API quedará en `http://localhost:4000`.

Endpoints útiles:
- GET /api/health
- POST /api/auth/register  { email, password, name }
- POST /api/auth/login     { email, password }
- POST /api/upload         form-data files[]
- POST /api/listings       (protected) { title, description, price, imageUrls: [] }
- GET  /api/listings
