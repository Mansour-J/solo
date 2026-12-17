-- Solo — IRD's own figures for an income year. Solo estimates income tax from the business's records,
-- but IRD's figures are what is owed: the provisional tax IRD set (myIR's "Provisional tax amount",
-- which also counts income outside the business, such as interest and dividends), the residual
-- income tax once the IR3 return is assessed, and IRD's penalties, interest and transfers between
-- accounts or years. When the owner records them, instalments, terminal tax and refunds follow IRD's
-- figures instead of Solo's estimates.

-- One row per business and income year (the year ending on `year_end`); every figure is optional.
CREATE TABLE income_tax_ird_figures (
  id                  uuid PRIMARY KEY DEFAULT uuidv7(),
  business_id         uuid NOT NULL REFERENCES businesses (id) ON DELETE CASCADE,
  year_end            date NOT NULL,
  -- Provisional tax IRD set for the year (minor units); null: Solo's standard-option estimate.
  provisional_tax     bigint CHECK (provisional_tax IS NULL OR provisional_tax >= 0),
  -- Residual income tax as IRD assessed it (minor units; negative when credits exceed the tax);
  -- null: Solo's estimate from the records.
  residual_income_tax bigint,
  -- Penalties and interest charged, less credits transferred in, plus credits transferred out
  -- (minor units, net): myIR's "Penalty", "Interest" and "Transfer" lines for the year.
  other_charges       bigint NOT NULL DEFAULT 0,
  notes               text NOT NULL DEFAULT '' CHECK (length(notes) <= 1000),
  created_by          uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, year_end),
  UNIQUE (business_id, id)
);
SELECT enable_tenant_isolation('income_tax_ird_figures');
GRANT SELECT, INSERT, UPDATE, DELETE ON income_tax_ird_figures TO solo_app;
