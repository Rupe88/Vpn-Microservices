# syntax=docker/dockerfile:1
# Build from repo root: docker build -f services/api/Dockerfile .
FROM node:22-alpine AS builder

WORKDIR /app

COPY services/api/package.json services/api/package-lock.json* ./
RUN npm ci 2>/dev/null || npm install

COPY services/api/ .

RUN npx prisma generate && npm run build

# Production
FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
COPY services/api/package.json services/api/package-lock.json* ./
RUN npm ci --omit=dev 2>/dev/null || npm install --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma

# Keep prisma CLI for migrate deploy (optional: remove and run migrations from CI/job)
RUN npx prisma generate

EXPOSE 3000

CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main.js"]
