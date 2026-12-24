-- Reviewed offer kinds for one window (comma list: food, drink, beer, wine, cocktail, na).
-- Only settles ambiguous copy ("bottles", "cans", "tea"); deal text itself is never changed.
ALTER TABLE happy_hours ADD COLUMN offer_tags TEXT;
