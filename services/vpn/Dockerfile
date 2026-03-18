# syntax=docker/dockerfile:1
# Build from repo root: docker build -f services/vpn/Dockerfile .
FROM golang:1.22-alpine AS builder

WORKDIR /app

RUN apk add --no-cache git

COPY services/vpn/go.mod services/vpn/go.sum* ./
RUN go mod download 2>/dev/null || true

COPY services/vpn/ ./
RUN CGO_ENABLED=0 GOOS=linux go build -o /vpn ./cmd/server

# Production
FROM alpine:3.19

RUN apk add --no-cache ca-certificates
WORKDIR /app
COPY --from=builder /vpn .

EXPOSE 8080

CMD ["./vpn"]
