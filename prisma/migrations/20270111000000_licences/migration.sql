-- Phase 15 step 1: product licences and activations.
CREATE TABLE "ProductLicence" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "customerId" TEXT,
    "type" TEXT NOT NULL,
    "holder" TEXT NOT NULL,
    "maxDevices" INTEGER NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokeReason" TEXT,
    "key" TEXT NOT NULL,
    "notes" TEXT,
    "createdById" TEXT,
    CONSTRAINT "ProductLicence_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ProductLicence_productId_idx" ON "ProductLicence"("productId");
ALTER TABLE "ProductLicence" ADD CONSTRAINT "ProductLicence_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProductLicence" ADD CONSTRAINT "ProductLicence_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "ProductCustomer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE TABLE "LicenceActivation" (
    "id" TEXT NOT NULL,
    "licenceId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "deviceName" TEXT,
    "token" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deactivatedAt" TIMESTAMP(3),
    CONSTRAINT "LicenceActivation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LicenceActivation_licenceId_idx" ON "LicenceActivation"("licenceId");
ALTER TABLE "LicenceActivation" ADD CONSTRAINT "LicenceActivation_licenceId_fkey" FOREIGN KEY ("licenceId") REFERENCES "ProductLicence"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
