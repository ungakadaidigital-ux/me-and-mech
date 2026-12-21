-- 037: Trial lock at IST end-of-day; +1 day when Day 30 is a Sunday or TN public holiday.
-- trial_ends_at is a GENERATED column, so the lock time is computed alongside it, never written into it.

create table if not exists public.public_holidays (
  holiday_date date primary key,
  name         text not null,
  created_at   timestamptz not null default now()
);

alter table public.public_holidays enable row level security;
revoke all on public.public_holidays from anon, authenticated;
-- No policies: backend-only (deny-all), same as audit_logs and the other backend-only tables.

-- TN Government public holidays 2027 (G.O. (Ms.) No. 613 dated 06.10.2026).
-- 01.04.2027 (bank accounts closing) is bank-only and intentionally excluded.
insert into public.public_holidays (holiday_date, name) values
  ('2027-01-01', 'ஆங்கிலப் புத்தாண்டு'),
  ('2027-01-15', 'பொங்கல்'),
  ('2027-01-16', 'திருவள்ளுவர் தினம்'),
  ('2027-01-17', 'உழவர் திருநாள்'),
  ('2027-01-22', 'தைப்பூசம்'),
  ('2027-01-26', 'குடியரசு தினம்'),
  ('2027-03-10', 'ரம்ஜான் (ஈதுல் ஃபித்ர்)'),
  ('2027-03-26', 'புனித வெள்ளி'),
  ('2027-04-07', 'தெலுங்கு புத்தாண்டு'),
  ('2027-04-14', 'தமிழ் புத்தாண்டு / அம்பேத்கர் பிறந்தநாள்'),
  ('2027-04-19', 'மகாவீரர் ஜெயந்தி'),
  ('2027-05-01', 'மே தினம்'),
  ('2027-05-17', 'பக்ரீத் (ஈதுல் அழ்ஹா)'),
  ('2027-06-15', 'மொகரம்'),
  ('2027-08-15', 'சுதந்திர தினம் / மிலாடி நபி'),
  ('2027-08-24', 'கிருஷ்ண ஜெயந்தி'),
  ('2027-08-25', 'கிருஷ்ண ஜெயந்தி'),
  ('2027-09-04', 'விநாயகர் சதுர்த்தி'),
  ('2027-10-02', 'காந்தி ஜெயந்தி'),
  ('2027-10-08', 'ஆயுத பூஜை'),
  ('2027-10-09', 'விஜயதசமி'),
  ('2027-10-28', 'தீபாவளி'),
  ('2027-12-25', 'கிறிஸ்துமஸ்')
on conflict (holiday_date) do nothing;

-- When does a trial lock? Midnight (IST) ending the calendar day of trial_ends_at ("Day 30"),
-- or ending the next day ("Day 31") when Day 30 is a Sunday or a listed public holiday.
create or replace function public.trial_lock_at(p_trial_ends_at timestamptz)
returns timestamptz
language sql
stable
set search_path = public, pg_temp
as $$
  with d as (
    select (p_trial_ends_at at time zone 'Asia/Kolkata')::date as last_day
  )
  select (
    (d.last_day + 1 + case
       when extract(dow from d.last_day) = 0
         or exists (select 1 from public.public_holidays h where h.holiday_date = d.last_day)
       then 1 else 0
     end
    )::timestamp
  ) at time zone 'Asia/Kolkata'
  from d;
$$;

revoke all on function public.trial_lock_at(timestamptz) from public, anon, authenticated;

-- Hourly at :30 UTC = IST midnight sharp. Same job name = replaced in place.
select cron.schedule(
  'trial-to-read-only-sweep',
  '30 * * * *',
  $$
    UPDATE workshops
    SET subscription_status = 'read_only'
    WHERE subscription_status = 'trial'
      AND trial_ends_at < NOW()
      AND public.trial_lock_at(trial_ends_at) <= NOW();
  $$
);
