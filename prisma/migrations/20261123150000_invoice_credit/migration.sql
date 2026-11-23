-- End-of-rental proration: a credit line (negative amount) for unused storage
-- that was already paid for, taken off the pickup invoice.
ALTER TYPE "InvoiceLineKind" ADD VALUE 'CREDIT';
