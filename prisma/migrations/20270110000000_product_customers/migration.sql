-- Phase 14 step 2: product branding, settings and customers.
ALTER TABLE "Product" ADD COLUMN "branding" JSONB;
ALTER TABLE "Product" ADD COLUMN "settings" JSONB;
CREATE TABLE "ProductCustomer" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "branding" JSONB,
    "values" JSONB,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ProductCustomer_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProductCustomer_productId_name_key" ON "ProductCustomer"("productId", "name");
ALTER TABLE "ProductCustomer" ADD CONSTRAINT "ProductCustomer_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
