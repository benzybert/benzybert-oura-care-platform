// The new system's own database, never the old platform's. Never edit an entry that has been applied:
// add a new one below it. Names, emails and tokens are stored encrypted (*_enc), random secrets only as a hash.
module.exports = {
  '001-accounts': `
    create table clinics (
      id uuid primary key default gen_random_uuid(),
      name text not null,
      created_at timestamptz not null default now()
    );
    -- A person. What they can do: is_admin, is_therapist. A patient is someone with a row in care_links.
    create table users (
      id uuid primary key default gen_random_uuid(),
      google_id_hash text not null unique,
      name_enc text not null,
      email_enc text not null,
      clinic_id uuid not null references clinics (id),
      is_admin boolean not null default false,
      is_therapist boolean not null default false,
      onboarded_at timestamptz,
      created_at timestamptz not null default now(),
      last_login_at timestamptz not null default now()
    );
    create table sessions (
      token_hash text primary key,
      user_id uuid not null references users (id) on delete cascade,
      created_at timestamptz not null default now(),
      expires_at timestamptz not null
    );
    create index sessions_user on sessions (user_id);
    -- A personal link. Works once: used_at is set when the person agrees.
    create table invites (
      id uuid primary key default gen_random_uuid(),
      kind text not null check (kind in ('therapist', 'patient')),
      clinic_id uuid not null references clinics (id),
      invited_by uuid not null references users (id) on delete cascade,
      name_enc text not null,
      token_hash text not null unique,
      created_at timestamptz not null default now(),
      expires_at timestamptz not null,
      claimed_by uuid references users (id) on delete set null,
      used_at timestamptz,
      cancelled_at timestamptz
    );
    create index invites_by on invites (invited_by, created_at);
    create index invites_claimed on invites (claimed_by) where used_at is null;
    -- A patient agreed that one therapist sees their nights. Stopping sets stopped_at; agreeing again adds a row.
    create table care_links (
      id uuid primary key default gen_random_uuid(),
      therapist_id uuid not null references users (id) on delete cascade,
      patient_id uuid not null references users (id) on delete cascade,
      name_enc text not null,
      agreement text not null,
      agreed_at timestamptz not null default now(),
      stopped_at timestamptz,
      stopped_by uuid
    );
    create unique index care_links_active on care_links (therapist_id, patient_id) where stopped_at is null;
    create index care_links_patient on care_links (patient_id);
    create table message_settings (
      clinic_id uuid primary key references clinics (id) on delete cascade,
      settings jsonb not null,
      updated_by uuid,
      updated_at timestamptz not null default now()
    );
    create table rules (
      id uuid primary key default gen_random_uuid(),
      therapist_id uuid not null references users (id) on delete cascade,
      rule jsonb not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create index rules_therapist on rules (therapist_id, created_at);
    -- Who did what, when. Never a health value, a name or an address. No foreign keys: it outlives the rows.
    create table audit_log (
      id bigint generated always as identity primary key,
      at timestamptz not null default now(),
      actor_id uuid,
      action text not null,
      subject_id uuid
    );
  `,
  '002-oura': `
    create table oura_connections (
      user_id uuid primary key references users (id) on delete cascade,
      access_enc text not null,
      refresh_enc text not null,
      expires_at timestamptz not null,
      connected_at timestamptz not null default now(),
      tried_at timestamptz,
      synced_at timestamptz,
      broken_at timestamptz -- Oura refused both tokens: the person has to connect again
    );
    -- The five numbers the agreement names, and nothing else. day: the morning the night ended (Oura's own day).
    create table nights (
      user_id uuid not null references users (id) on delete cascade,
      day date not null,
      hrv real,
      lowest_heart_rate real,
      sleep_hours real,
      sleep_score real,
      readiness_score real,
      updated_at timestamptz not null default now(),
      primary key (user_id, day)
    );
  `,
  // 003 is taken by "003-bed-times", in a pull request that is still open.
  '004-features': `
    -- What the admin switched. No row: the feature's usual state, in features.js.
    create table features (
      clinic_id uuid not null references clinics (id) on delete cascade,
      feature text not null,
      state text not null check (state in ('off', 'admin', 'everyone')),
      updated_by uuid,
      updated_at timestamptz not null default now(),
      primary key (clinic_id, feature)
    );
  `,
  '005-businesses': `
    -- A business is a clinic with a type (businesses.mjs). gets: the numbers and parts the admin ticked for it.
    -- The admin's own clinic has no type, and gets everything.
    alter table clinics add column type text, add column gets text[];
  `,
};
