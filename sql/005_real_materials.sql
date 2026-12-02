-- =====================================================================
-- DIGITAL PRODUCTION REQUEST
-- Migration 005: material details + real material list
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query
--   Paste this whole file -> Run
--
-- WHAT IT DOES
--   1. Adds columns to materials:
--        supplier    e.g. MASTRADA, WTEC
--        group_code  e.g. T/SC, JL
--        line_code   e.g. P1, P2
--        std_qty     the last number in the original list (1.2, 2, 10.56 ...)
--      (group_code, line_code and std_qty are provisional names until
--       their meaning is confirmed; they can be renamed later.)
--   2. Adds or updates the 17 real materials from data/materials_real.xlsx.
--      A material that already exists (same material_code) is updated,
--      otherwise it is added. Nothing is deleted.
--
-- Safe to run more than once.
-- =====================================================================

alter table public.materials
  add column if not exists supplier   text,
  add column if not exists group_code text,
  add column if not exists line_code  text,
  add column if not exists std_qty    numeric;

begin;

create temporary table tmp_materials (
  material_code text, material_name text, unit text,
  supplier text, group_code text, line_code text, std_qty numeric
) on commit drop;

insert into tmp_materials (material_code, material_name, unit, supplier, group_code, line_code, std_qty) values
  ('6-4414TV', '1407MM SIDE FLAT PP RETAINER LH', 'PCS', 'MASTRADA', 'T/SC', 'P1', 1.2),
  ('6-4415TV', '1407MM SIDE FLAT PP RETAINER RH', 'PCS', 'MASTRADA', 'T/SC', 'P1', 1.2),
  ('6-4413TV', '1492MM FRONT J RETAINER (FATBOY) STD', 'PCS', 'MASTRADA', 'T/SC', 'P1', 2),
  ('6-4412TV', '1395MM FRONT J RETAINER (FATBOY) SB', 'PCS', 'MASTRADA', 'T/SC', 'P1', 2),
  ('6-4410TV', '400MM FRONT J RETAINER (FATBOY) HB', 'PCS', 'MASTRADA', 'T/SC', 'P1', 2),
  ('6-4411TV', '253MM FRONT J RETAINER (FATBOY) HB', 'PCS', 'MASTRADA', 'T/SC', 'P1', 2),
  ('6-4416TV', '1128MM SIDE FLAT PP RETAINER LH SB', 'PCS', 'MASTRADA', 'T/SC', 'P1', 1.2),
  ('6-4417TV', '1128MM SIDE FLAT PP RETAINER RH SB', 'PCS', 'MASTRADA', 'T/SC', 'P1', 1.2),
  ('6-4418TV', '1418MM SIDE FLAT PP RETAINER LH', 'PCS', 'MASTRADA', 'T/SC', 'P1', 1.2),
  ('6-4419TV', '1418MM SIDE FLAT PP RETAINER RH', 'PCS', 'MASTRADA', 'T/SC', 'P2', 1.2),
  ('6-4431TV', 'WHITE EXTRUSION SPORTBAR 581D', 'PCS', 'MASTRADA', 'T/SC', 'P1', 2),
  ('9-0117JV', 'PU FOAM PEELING : WA-20H-FR-FL + BLACK KNIT +PUR CASTLE TAN', 'MTR', 'WTEC', 'JL', 'P1', 10.56),
  ('6-0537TV', 'SPONGE SPORTBAR', 'PCS', 'WTEC', 'JL', 'P1', 2.27),
  ('6-0538TV', 'DIE CUT FOAM FRONT RAIL LH WITH TAPE', 'PCS', 'WTEC', 'JL', 'P1', 0.201),
  ('6-0539TV', 'DIE CUT FOAM FRONT RAIL RH WITH TAPE', 'PCS', 'WTEC', 'JL', 'P1', 0.201),
  ('6-0540TV', 'FRONT SPONGE TAPE', 'PCS', 'WTEC', 'JL', 'P1', 0.176),
  ('6-0541TV', 'DO-NUT SEAL FOAM', 'PCS', 'WTEC', 'JL', 'P1', 0.131);

update public.materials m
set material_name = t.material_name,
    unit          = t.unit,
    supplier      = t.supplier,
    group_code    = t.group_code,
    line_code     = t.line_code,
    std_qty       = t.std_qty
from tmp_materials t
where m.material_code = t.material_code;

insert into public.materials (material_code, material_name, unit, supplier, group_code, line_code, std_qty)
select t.material_code, t.material_name, t.unit, t.supplier, t.group_code, t.line_code, t.std_qty
from tmp_materials t
where not exists (select 1 from public.materials m where m.material_code = t.material_code);

commit;

-- Check
select material_code, material_name, unit, supplier, group_code, line_code, std_qty
from public.materials
order by supplier, material_code;
