-- name: GetVpnKeyByDeviceID :one
SELECT id, device_id, public_key, private_key, tunnel_ip, config_text, created_at, updated_at
FROM "VpnKey"
WHERE device_id = $1;

-- name: CreateVpnKey :one
INSERT INTO "VpnKey" (id, device_id, public_key, private_key, tunnel_ip, config_text, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, NOW())
RETURNING id, device_id, public_key, private_key, tunnel_ip, config_text, created_at, updated_at;

-- name: UpdateVpnKeyConfig :one
UPDATE "VpnKey"
SET config_text = $2, updated_at = NOW()
WHERE device_id = $1
RETURNING id, device_id, public_key, private_key, config_text, created_at, updated_at;
