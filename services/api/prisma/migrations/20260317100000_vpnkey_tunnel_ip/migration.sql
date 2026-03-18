-- Add tunnel IP for each VPN key (client address)
ALTER TABLE "VpnKey"
  ADD COLUMN IF NOT EXISTS "tunnel_ip" TEXT;

-- Backfill existing rows (dev only): default to 10.0.0.2/32
UPDATE "VpnKey"
SET "tunnel_ip" = COALESCE("tunnel_ip", '10.0.0.2/32');

ALTER TABLE "VpnKey"
  ALTER COLUMN "tunnel_ip" SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "VpnKey_tunnel_ip_key" ON "VpnKey"("tunnel_ip");

