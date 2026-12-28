-- =============================================================================
-- The 2027 calendar against the official lists, published after 20261216000100_calendar.sql
-- was written (production data, like that file). Checked on 28 December 2026:
--   * Aragón: Decreto 163/2026, de 9 de septiembre (BOA núm. 180, 16 September 2026)
--   * Zaragoza's two local holidays, 29 January and 5 March: Resolución de 13 de noviembre
--     de 2026 (BOA núm. 230, 27 November 2026)
--
-- Every date was right but one: 15 August 2027 is a Sunday and its holiday moves to the Monday.
-- The lists for 2028 do not exist yet: the calendar still ends on 31 December 2027.
-- Re-runnable: ON CONFLICT DO NOTHING.
-- =============================================================================

insert into public.calendar_events (event_date, event_name, demand_multiplier, shops_closed)
values ('2027-08-16', 'Asunción de la Virgen (traslado)', 1.00, true)
on conflict (event_date, event_name) do nothing;
