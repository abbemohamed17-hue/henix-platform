-- The app runs in English only for now (Somali switched off in lib/i18n SOMALI_ENABLED).
alter table public.profiles alter column locale set default 'en';
update public.profiles set locale = 'en' where locale <> 'en';
