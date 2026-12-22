-- Leave legacy checks intact. A homepage alone is not deal evidence.
ALTER TABLE bars ADD COLUMN deal_source TEXT;
