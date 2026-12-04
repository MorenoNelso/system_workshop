-- Freeze the exchange rate used when a payment is registered in a currency
-- different from the invoice currency. Rate meaning: 1 unit of the payment
-- currency equals `tasa_aplicada` units of the invoice currency.
ALTER TABLE public.pagos
  ADD COLUMN IF NOT EXISTS tasa_aplicada numeric(18,6);

-- Same-currency payments are always 1:1. Cross-currency legacy rows stay NULL
-- and the application falls back to the current rate for those.
UPDATE public.pagos p
SET tasa_aplicada = 1
FROM public.facturas f
WHERE p.factura_id = f.id
  AND p.moneda_id = f.moneda_id
  AND p.tasa_aplicada IS NULL;
