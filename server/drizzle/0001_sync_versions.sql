-- One global, ever-increasing version for every syncable row.
-- Clients pull "rows with version > my cursor"; deletes are tombstones (deleted_at).
--
-- Versions must become visible in order, or a client could move its cursor past a
-- row whose transaction commits later. The trigger therefore takes a transaction-
-- scoped advisory lock before taking a number: writers of syncable rows commit in
-- version order (readers are never blocked). Keep such transactions short.
CREATE SEQUENCE IF NOT EXISTS sync_version_seq;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION noor_touch_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(727274);
  NEW.version := nextval('sync_version_seq');
  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
    NEW.created_at := OLD.created_at;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['users','sources','content_items','content_translations','tags','collections','user_item_states','user_settings','reminders'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION noor_touch_version()', t || '_version', t);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (version)', t || '_version_seq_idx', t);
  END LOOP;
END $$;
