-- Matches Prisma schema (Device, VpnKey)
CREATE TYPE "DeviceStatus" AS ENUM ('ACTIVE', 'REVOKED');
CREATE TYPE "DevicePlatform" AS ENUM ('IOS', 'ANDROID', 'MAC', 'WINDOWS', 'LINUX');

CREATE TABLE "Device" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "platform" "DevicePlatform" NOT NULL,
    "status" "DeviceStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Device_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "VpnKey" (
    "id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "public_key" TEXT NOT NULL,
    "private_key" TEXT NOT NULL,
    "tunnel_ip" TEXT NOT NULL,
    "config_text" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VpnKey_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "VpnKey_device_id_key" ON "VpnKey"("device_id");
CREATE UNIQUE INDEX "VpnKey_tunnel_ip_key" ON "VpnKey"("tunnel_ip");
