-- 공구·자재현황: 울산(ulsan) → 작업팀(workteam)

ALTER TABLE public.inventory_locations
    DROP CONSTRAINT IF EXISTS inventory_locations_site_check;
ALTER TABLE public.inventory_items
    DROP CONSTRAINT IF EXISTS inventory_items_site_check;

UPDATE public.inventory_locations
SET site = 'workteam'
WHERE site = 'ulsan';

UPDATE public.inventory_items
SET site = 'workteam'
WHERE site = 'ulsan';

ALTER TABLE public.inventory_locations
    ADD CONSTRAINT inventory_locations_site_check
    CHECK (site IN ('factory', 'workteam'));

ALTER TABLE public.inventory_items
    ADD CONSTRAINT inventory_items_site_check
    CHECK (site IN ('factory', 'workteam'));

COMMENT ON COLUMN public.inventory_locations.site IS '공장(factory) / 작업팀(workteam)';
COMMENT ON COLUMN public.inventory_items.site IS '공장(factory) / 작업팀(workteam)';
