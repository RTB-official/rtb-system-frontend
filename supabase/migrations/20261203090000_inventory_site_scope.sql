-- 공구·자재현황: 공장/울산 사이트 분리

ALTER TABLE public.inventory_locations
    ADD COLUMN IF NOT EXISTS site text;

ALTER TABLE public.inventory_items
    ADD COLUMN IF NOT EXISTS site text;

UPDATE public.inventory_locations SET site = 'factory' WHERE site IS NULL;
UPDATE public.inventory_items SET site = 'factory' WHERE site IS NULL;

ALTER TABLE public.inventory_locations
    ALTER COLUMN site SET DEFAULT 'factory',
    ALTER COLUMN site SET NOT NULL;

ALTER TABLE public.inventory_items
    ALTER COLUMN site SET DEFAULT 'factory',
    ALTER COLUMN site SET NOT NULL;

ALTER TABLE public.inventory_locations
    DROP CONSTRAINT IF EXISTS inventory_locations_site_check;
ALTER TABLE public.inventory_locations
    ADD CONSTRAINT inventory_locations_site_check CHECK (site IN ('factory', 'ulsan'));

ALTER TABLE public.inventory_items
    DROP CONSTRAINT IF EXISTS inventory_items_site_check;
ALTER TABLE public.inventory_items
    ADD CONSTRAINT inventory_items_site_check CHECK (site IN ('factory', 'ulsan'));

CREATE INDEX IF NOT EXISTS inventory_locations_site_idx
    ON public.inventory_locations (site);

CREATE INDEX IF NOT EXISTS inventory_items_site_idx
    ON public.inventory_items (site);

COMMENT ON COLUMN public.inventory_locations.site IS '공장(factory) / 울산(ulsan)';
COMMENT ON COLUMN public.inventory_items.site IS '공장(factory) / 울산(ulsan)';
