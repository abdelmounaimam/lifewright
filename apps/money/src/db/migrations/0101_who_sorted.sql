-- Who sorted a merchant: the person themselves, or their assistant while it read a file for them. The word of
-- the person always comes first; what the assistant said is only remembered for the next file.
ALTER TABLE fin_merchant_rules
  ADD COLUMN source text NOT NULL DEFAULT 'person' CHECK (source IN ('person', 'assistant'));
