-- Beray Eğitim KVKK / kullanım şartı onay kaydı.
-- Güvenli, tekrar çalıştırılabilir kurulum; kullanıcı verisi silmez.
create extension if not exists pgcrypto;
create schema if not exists private;

create table if not exists public.education_consent_versions (
  version text primary key,
  notice_text text not null,
  notice_hash text not null,
  published_at timestamptz not null default now(),
  is_active boolean not null default false
);
alter table public.education_consent_versions enable row level security;
revoke all on public.education_consent_versions from anon, authenticated;
grant select on public.education_consent_versions to authenticated;
drop policy if exists education_consent_versions_active_select on public.education_consent_versions;
create policy education_consent_versions_active_select
  on public.education_consent_versions for select to authenticated
  using (is_active = true);

with docs(version, notice_text, is_active) as (
  values
  ('beray-kvkk-v2', $v2$Beray Eğitim; hesap oluşturma ve eğitim hizmetlerini sunmak için ad-soyad, e-posta, kullanıcı adı, hesap kimliği, ders ilerlemesi, sınav sonuçları, yoklama ve sınıf içi etkinlik bilgilerini işler. Hesap güvenliği, kimlik doğrulama, destek ve hizmet sürekliliği için işlem türleri ile kayıt zamanları da tutulur.

Beray Eğitim, Forever ile ortak Supabase projesini kullanır. Bu projenin veritabanı Avustralya (ap-southeast-2) bölgesinde barındırılır; kişisel verileriniz yurt dışındaki altyapı sağlayıcılarında işlenebilir veya aktarılabilir.

Veri sorumlusunun kimliği ve iletişim bilgileri, aktarım dayanağı, veri saklama süreleri, hizmet sağlayıcı/alıcı grupları ve KVKK başvuru kanalları işletmeci tarafından nihai aydınlatma metninde tamamlanmalıdır.$v2$, false),
  ('beray-kvkk-v3', $v3$Beray Eğitim; hesap oluşturma ve eğitim hizmetlerini sunmak için ad-soyad, e-posta, kullanıcı adı, hesap kimliği, ders ilerlemesi, sınav sonuçları, yoklama ve sınıf içi etkinlik bilgilerini işler. Hesap güvenliği, kimlik doğrulama, destek ve hizmet sürekliliği için işlem türleri ile kayıt zamanları da tutulur.

Beray Eğitim, Libertag hesabıyla giriş bağlantısı kurmak için Libertag'ın kimlik doğrulama hizmetini kullanır. Eğitim profilleri ve eğitim kayıtları Beray Eğitim'in ayrı Supabase projesinde saklanır. Oturum bağlantısı sırasında gerekli hesap tanımlayıcıları güvenli sunucu işlevleriyle işlenir; Libertag şifresi Beray Eğitim veritabanına kopyalanmaz. Eğitim veritabanı Avustralya (ap-southeast-2) bölgesinde barındırılır; kişisel verileriniz yurt dışındaki altyapı sağlayıcılarında işlenebilir veya aktarılabilir.

Veri sorumlusunun kimliği ve iletişim bilgileri, aktarım dayanağı, veri saklama süreleri, hizmet sağlayıcı/alıcı grupları ve KVKK başvuru kanalları işletmeci tarafından nihai aydınlatma metninde tamamlanmalıdır.$v3$, true)
)
insert into public.education_consent_versions (version, notice_text, notice_hash, is_active)
select version, notice_text, encode(digest(notice_text, 'sha256'), 'hex'), is_active
from docs
on conflict (version) do nothing;

update public.education_consent_versions
set is_active = (version = 'beray-kvkk-v3')
where version in ('beray-kvkk-v2','beray-kvkk-v3');

create table if not exists public.education_consent_logs (
  id uuid primary key default gen_random_uuid(),
  auth_uid uuid not null references auth.users(id) on delete cascade,
  username text not null default '',
  terms_version text not null,
  privacy_notice_version text not null references public.education_consent_versions(version),
  terms_accepted boolean not null check (terms_accepted = true),
  privacy_notice_acknowledged boolean not null check (privacy_notice_acknowledged = true),
  privacy_notice_hash text not null,
  source text not null check (source in ('signup','existing_account')),
  accepted_at timestamptz not null default now(),
  unique (auth_uid, terms_version, privacy_notice_version)
);
create index if not exists education_consent_logs_auth_uid_idx
  on public.education_consent_logs (auth_uid, accepted_at desc);

alter table public.education_consent_logs enable row level security;
revoke all on public.education_consent_logs from anon, authenticated;
grant select on public.education_consent_logs to authenticated;
grant insert (auth_uid, username, terms_version, privacy_notice_version,
              terms_accepted, privacy_notice_acknowledged, privacy_notice_hash, source)
  on public.education_consent_logs to authenticated;

drop policy if exists education_consent_logs_select_own on public.education_consent_logs;
create policy education_consent_logs_select_own
  on public.education_consent_logs for select to authenticated
  using (auth_uid = (select auth.uid()) or public.education_is_admin());

drop policy if exists education_consent_logs_insert_own on public.education_consent_logs;
create policy education_consent_logs_insert_own
  on public.education_consent_logs for insert to authenticated
  with check (
    auth_uid = (select auth.uid())
    and terms_accepted is true
    and privacy_notice_acknowledged is true
    and source = 'existing_account'
  );

create or replace function public.education_acknowledge_consent(
  p_terms_version text,
  p_privacy_notice_version text,
  p_terms_accepted boolean,
  p_privacy_notice_acknowledged boolean
)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_username text := '';
  v_notice_hash text;
begin
  if v_uid is null then
    raise exception 'Onay kaydı için oturum açmalısın.' using errcode = '42501';
  end if;
  if p_terms_accepted is distinct from true or p_privacy_notice_acknowledged is distinct from true then
    raise exception 'Kullanım şartları ve KVKK bildirimi ayrı ayrı onaylanmalıdır.' using errcode = '22023';
  end if;
  if p_terms_version <> 'beray-terms-v1' or p_privacy_notice_version <> 'beray-kvkk-v3' then
    raise exception 'Onaylanan belge sürümü güncel değil. Sayfayı yenileyip tekrar dene.' using errcode = '22023';
  end if;

  select notice_hash into v_notice_hash
  from public.education_consent_versions
  where version = p_privacy_notice_version and is_active = true;
  if v_notice_hash is null then
    raise exception 'Güncel KVKK aydınlatma sürümü bulunamadı.' using errcode = 'P0002';
  end if;

  select coalesce(data ->> 'username', data ->> 'auraxUsername', '')
  into v_username
  from public.education_records
  where collection_name = 'users' and id = v_uid::text;

  insert into public.education_consent_logs (
    auth_uid, username, terms_version, privacy_notice_version,
    terms_accepted, privacy_notice_acknowledged, privacy_notice_hash, source
  ) values (
    v_uid, coalesce(v_username, ''), p_terms_version, p_privacy_notice_version,
    true, true, v_notice_hash, 'existing_account'
  )
  on conflict (auth_uid, terms_version, privacy_notice_version) do nothing;

  return true;
end;
$$;
revoke all on function public.education_acknowledge_consent(text,text,boolean,boolean) from public, anon;
grant execute on function public.education_acknowledge_consent(text,text,boolean,boolean) to authenticated;

create or replace function private.education_capture_signup_consent()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_terms_version text := coalesce(new.raw_user_meta_data ->> 'education_terms_version','');
  v_privacy_version text := coalesce(new.raw_user_meta_data ->> 'education_privacy_notice_version','');
  v_username text := '';
  v_notice_hash text;
begin
  if coalesce(new.raw_user_meta_data ->> 'education_signup','false') <> 'true' then
    return new;
  end if;

  if coalesce(new.raw_user_meta_data ->> 'education_terms_accepted','false') <> 'true'
     or coalesce(new.raw_user_meta_data ->> 'education_privacy_notice_accepted','false') <> 'true' then
    raise exception 'Kayıt için kullanım şartları ve KVKK bildirimi onayı gereklidir.' using errcode = '42501';
  end if;
  if v_terms_version <> 'beray-terms-v1' then
    raise exception 'Kullanım şartları sürümü geçersiz.' using errcode = '22023';
  end if;

  select notice_hash into v_notice_hash
  from public.education_consent_versions
  where version = v_privacy_version;
  if v_notice_hash is null then
    raise exception 'Kayıt için geçerli KVKK bildirimi sürümü bulunamadı.' using errcode = '22023';
  end if;

  select coalesce(data ->> 'username','')
  into v_username
  from public.education_records
  where collection_name = 'users' and id = new.id::text;

  insert into public.education_consent_logs (
    auth_uid, username, terms_version, privacy_notice_version,
    terms_accepted, privacy_notice_acknowledged, privacy_notice_hash, source
  ) values (
    new.id, coalesce(v_username,''), v_terms_version, v_privacy_version,
    true, true, v_notice_hash, 'signup'
  )
  on conflict (auth_uid, terms_version, privacy_notice_version) do nothing;

  return new;
end;
$$;
revoke all on function private.education_capture_signup_consent() from public, anon, authenticated;

drop trigger if exists education_consent_after_auth_user on auth.users;
create trigger education_consent_after_auth_user
  after insert on auth.users
  for each row execute function private.education_capture_signup_consent();

notify pgrst, 'reload schema';
