# VPN API (NestJS)

REST API for auth, users, devices, and VPN config. Uses Prisma + PostgreSQL, Resend for OTP, JWT with refresh token rotation.

## Structure

```
src/
├── main.ts
├── app.module.ts
├── app.controller.ts
├── app.service.ts
├── common/
│   ├── decorators/current-user.decorator.ts
│   ├── filters/http-exception.filter.ts
│   └── guards/jwt-auth.guard.ts
├── prisma/
│   ├── prisma.module.ts
│   └── prisma.service.ts
├── auth/
│   ├── auth.module.ts
│   ├── auth.controller.ts
│   ├── auth.service.ts
│   ├── jwt.strategy.ts
│   ├── constants.ts
│   └── dto/
├── users/
│   ├── users.module.ts
│   ├── users.controller.ts
│   └── users.service.ts
├── devices/
│   ├── devices.module.ts
│   ├── devices.controller.ts
│   ├── devices.service.ts
│   └── dto/
└── config/
    ├── config.module.ts
    ├── config.controller.ts
    └── config.service.ts
```

## Env

| Variable | Description |
|----------|-------------|
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_SECRET` | Secret for signing JWTs (use a strong value in production) |
| `RESEND_API_KEY` | Resend API key for OTP emails (optional in dev: OTP logged to console) |
| `RESEND_FROM_EMAIL` | From address for emails (e.g. `onboarding@resend.dev`) |
| `VPN_SERVICE_URL` | Go VPN service URL (e.g. `http://vpn:8080`). Omit or set to `mock` to return mock config. |

## Auth flow

1. **Register** – `POST /auth/register` with `{ email, password, name? }` → sends OTP.
2. **Verify OTP** – `POST /auth/verify-otp` with `{ email, code }` → returns `{ accessToken, refreshToken, expiresIn }`.
3. **Login** – `POST /auth/login` with `{ email, password }` → returns tokens (email must be verified).
4. **Refresh** – `POST /auth/refresh` with `{ refreshToken }` → returns new token pair (old refresh is revoked).
5. **Logout** – `POST /auth/logout` with `{ refreshToken }` → revokes the refresh token.

Protected routes use header: `Authorization: Bearer <accessToken>`.

## Endpoints

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/` | No | Hello |
| GET | `/health` | No | Health check |
| POST | `/auth/register` | No | Register and send OTP |
| POST | `/auth/send-otp` | No | Resend OTP |
| POST | `/auth/verify-otp` | No | Verify OTP and get tokens |
| POST | `/auth/login` | No | Login |
| POST | `/auth/refresh` | No | New tokens (body: refreshToken) |
| POST | `/auth/logout` | No | Revoke refresh token |
| GET | `/users/me` | JWT | Current user profile |
| POST | `/devices` | JWT | Create device |
| GET | `/devices` | JWT | List my devices |
| GET | `/devices/:id` | JWT | Get device |
| PATCH | `/devices/:id` | JWT | Update device |
| DELETE | `/devices/:id` | JWT | Delete device |
| GET | `/devices/:id/config` | JWT | Get VPN config (mock if VPN service not set) |

## Run

```bash
# Install
npm install

# DB (from repo root: docker compose up -d postgres)
# Set DATABASE_URL in .env (e.g. postgresql://vpn:vpn_secret@localhost:5434/vpn_db)

# Migrate
npx prisma migrate deploy
npx prisma generate

# Dev
npm run start:dev

# Build
npm run build
npm run start:prod
```

## Security

- Passwords hashed with bcrypt (10 rounds).
- Refresh tokens stored hashed (SHA-256) in DB; rotated on each refresh; revokable via logout.
- OTP: 6 digits, 10 min expiry, 60 s cooldown per email.
- Validation on all DTOs (class-validator); global exception filter returns consistent error shape.
