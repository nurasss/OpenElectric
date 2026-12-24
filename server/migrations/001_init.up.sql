CREATE TABLE orgs (id text PRIMARY KEY, name text NOT NULL);
CREATE TABLE users (
  id text PRIMARY KEY, org text NOT NULL REFERENCES orgs, login text NOT NULL UNIQUE,
  password text NOT NULL, is_admin boolean NOT NULL DEFAULT false, active boolean NOT NULL DEFAULT true);
CREATE TABLE sessions (
  token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES users ON DELETE CASCADE, expires_at timestamptz NOT NULL);
CREATE TABLE projects (org text NOT NULL REFERENCES orgs, id text NOT NULL, name text NOT NULL, PRIMARY KEY (org, id));
CREATE TABLE members (
  org text NOT NULL, project text NOT NULL, user_id text NOT NULL REFERENCES users ON DELETE CASCADE,
  roles text[] NOT NULL, can_export boolean NOT NULL DEFAULT false,
  PRIMARY KEY (org, project, user_id), FOREIGN KEY (org, project) REFERENCES projects ON DELETE CASCADE);
CREATE TABLE artifacts (
  org text NOT NULL, id text NOT NULL, project text NOT NULL, name text NOT NULL, rev int NOT NULL,
  PRIMARY KEY (org, id), FOREIGN KEY (org, project) REFERENCES projects);
CREATE TABLE revisions (
  org text NOT NULL, artifact text NOT NULL, rev int NOT NULL CHECK (rev >= 1), sha256 text NOT NULL,
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','review','approved','published','archived')),
  author text NOT NULL, at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org, artifact, rev), FOREIGN KEY (org, artifact) REFERENCES artifacts);
CREATE TABLE decisions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org text NOT NULL, artifact text NOT NULL, rev int NOT NULL,
  action text NOT NULL, actor text NOT NULL, reason text NOT NULL, at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org, artifact, rev) REFERENCES revisions);
CREATE TABLE operations (
  org text NOT NULL, key text NOT NULL, project text NOT NULL, actor text NOT NULL, kind text NOT NULL,
  fingerprint text, status text NOT NULL, result jsonb NOT NULL, at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org, key));
CREATE TABLE transfers (
  org text NOT NULL, id text NOT NULL, project text NOT NULL, route text, source_app text NOT NULL,
  source_artifact text NOT NULL, source_rev int NOT NULL, status text NOT NULL, author text NOT NULL,
  envelope jsonb NOT NULL, result jsonb, reason text NOT NULL DEFAULT '', at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org, id), FOREIGN KEY (org, project) REFERENCES projects);
CREATE TABLE demand (
  org text NOT NULL, project text NOT NULL, key text NOT NULL, transfer text NOT NULL, PRIMARY KEY (org, project, key));
CREATE TABLE remarks (
  org text NOT NULL, id text NOT NULL, artifact text NOT NULL, rev int NOT NULL, author text NOT NULL,
  body jsonb NOT NULL, status text NOT NULL DEFAULT 'open', closed_by text, at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org, id), FOREIGN KEY (org, artifact) REFERENCES artifacts);
CREATE TABLE outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org text NOT NULL, project text NOT NULL, event jsonb NOT NULL,
  at timestamptz NOT NULL DEFAULT now());
CREATE TABLE jobs (
  org text NOT NULL, id text NOT NULL, project text NOT NULL, actor text NOT NULL, kind text NOT NULL,
  args jsonb NOT NULL, status text NOT NULL DEFAULT 'queued', attempts int NOT NULL DEFAULT 0,
  result jsonb, run_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (org, id));
CREATE INDEX jobs_queue ON jobs (run_at) WHERE status IN ('queued', 'running');
CREATE TABLE downloads (
  token_hash text PRIMARY KEY, org text NOT NULL, user_id text NOT NULL, sha256 text NOT NULL, name text NOT NULL,
  expires_at timestamptz NOT NULL);
CREATE TABLE audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org text NOT NULL, project text, at timestamptz NOT NULL DEFAULT now(),
  actor text NOT NULL, action text NOT NULL, target text NOT NULL, prev_rev int, new_rev int, trace_id text NOT NULL,
  outcome text NOT NULL);
CREATE INDEX audit_scope ON audit (org, project, id);

-- SEC-03: каждый запрос выполняется ролью без обхода политик и видит только строки своей организации.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'oel_app') THEN CREATE ROLE oel_app NOLOGIN; END IF;
END $$;
GRANT oel_app TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO oel_app;
GRANT SELECT, INSERT, UPDATE ON projects, members, artifacts, revisions, operations, transfers, remarks, jobs TO oel_app;
GRANT DELETE ON members TO oel_app;
GRANT SELECT, INSERT ON decisions, demand, outbox, downloads, audit TO oel_app;
GRANT SELECT (id, org, login, is_admin, active) ON users TO oel_app;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['users','projects','members','artifacts','revisions','decisions','operations','transfers',
                           'demand','remarks','outbox','jobs','downloads','audit'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I TO oel_app USING (org = current_setting(''app.org'', true))
                    WITH CHECK (org = current_setting(''app.org'', true))', t);
  END LOOP;
END $$;
