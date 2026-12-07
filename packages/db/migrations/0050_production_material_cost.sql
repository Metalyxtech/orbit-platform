-- Production material cost. prod_stock.unit_cost: what one unit of a production store item costs
-- (set on the opening stock import or by the store / manager; in the company's cost currency).
-- prod_issues.unit_cost: the cost per unit when it was issued to a work order, so the GM's project
-- cost report keeps the price material actually went out at. Both empty = not priced yet.
ALTER TABLE prod_stock ADD COLUMN IF NOT EXISTS unit_cost numeric(14,2) CHECK (unit_cost >= 0);
--> statement-breakpoint
ALTER TABLE prod_issues ADD COLUMN IF NOT EXISTS unit_cost numeric(14,2) CHECK (unit_cost >= 0);
