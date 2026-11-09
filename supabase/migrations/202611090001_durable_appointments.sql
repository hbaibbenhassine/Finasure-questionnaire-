begin;

-- Preserve a contact snapshot so a booking survives deletion of its source data.
alter table public.appointments
  add column if not exists company_name text,
  add column if not exists contact_first_name text,
  add column if not exists contact_last_name text,
  add column if not exists contact_email text,
  add column if not exists contact_phone text;

update public.appointments as appointment
set company_name = coalesce(appointment.company_name, company.name),
    contact_first_name = coalesce(appointment.contact_first_name, respondent.first_name),
    contact_last_name = coalesce(appointment.contact_last_name, respondent.last_name),
    contact_email = coalesce(appointment.contact_email, respondent.email),
    contact_phone = coalesce(appointment.contact_phone, respondent.phone)
from public.assessments as assessment
join public.companies as company on company.id = assessment.company_id
join public.respondents as respondent on respondent.id = assessment.respondent_id
where assessment.id = appointment.assessment_id;

alter table public.appointments
  drop constraint if exists appointments_assessment_id_fkey,
  drop constraint if exists appointments_respondent_id_fkey;

alter table public.appointments
  alter column assessment_id drop not null,
  alter column respondent_id drop not null;

alter table public.appointments
  add constraint appointments_assessment_id_fkey
    foreign key (assessment_id) references public.assessments(id) on delete set null,
  add constraint appointments_respondent_id_fkey
    foreign key (respondent_id) references public.respondents(id) on delete set null;

create or replace function public.request_appointment(
  p_assessment_id uuid,
  p_public_access_token uuid,
  p_date date,
  p_time time,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid;
  v_respondent uuid;
  v_id uuid;
  v_company_name text;
  v_first_name text;
  v_last_name text;
  v_email text;
  v_phone text;
begin
  if p_date is null or p_time is null or length(trim(coalesce(p_reason, ''))) < 2 then
    raise exception 'Invalid appointment request';
  end if;

  select assessment.company_id,
         assessment.respondent_id,
         company.name,
         respondent.first_name,
         respondent.last_name,
         respondent.email,
         respondent.phone
  into v_company, v_respondent, v_company_name, v_first_name, v_last_name, v_email, v_phone
  from public.assessments as assessment
  join public.companies as company on company.id = assessment.company_id
  join public.respondents as respondent on respondent.id = assessment.respondent_id
  where assessment.id = p_assessment_id
    and assessment.public_access_token = p_public_access_token;

  if v_company is null then
    raise exception 'Invalid assessment token';
  end if;

  -- Retrying after a slow or lost response returns the original booking.
  select id into v_id
  from public.appointments
  where assessment_id = p_assessment_id
    and appointment_date = p_date
    and appointment_time = p_time
    and status <> 'cancelled'
  order by created_at desc
  limit 1;

  if v_id is not null then
    return v_id;
  end if;

  insert into public.appointments(
    assessment_id, respondent_id, appointment_date, appointment_time,
    reason, status, company_name, contact_first_name, contact_last_name,
    contact_email, contact_phone
  ) values (
    p_assessment_id, v_respondent, p_date, p_time,
    trim(p_reason), 'requested', v_company_name, v_first_name, v_last_name,
    v_email, v_phone
  ) returning id into v_id;

  insert into public.activity_logs(
    company_id, respondent_id, assessment_id, event_type, metadata
  ) values (
    v_company, v_respondent, p_assessment_id, 'appointment_requested',
    jsonb_build_object('appointment_id', v_id)
  );

  return v_id;
end;
$$;

revoke all on function public.request_appointment(uuid,uuid,date,time,text) from public;
grant execute on function public.request_appointment(uuid,uuid,date,time,text) to anon, authenticated;

commit;
