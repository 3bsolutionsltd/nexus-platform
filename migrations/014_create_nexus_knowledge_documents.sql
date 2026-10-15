CREATE TABLE IF NOT EXISTS nexus_knowledge_documents (
  tenant_id text NOT NULL,
  document_id text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  title text NOT NULL,
  content text NOT NULL,
  allowed_principals text[] NOT NULL DEFAULT '{}',
  search_vector tsvector GENERATED ALWAYS AS (
    to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(content, ''))
  ) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, document_id, version)
);

CREATE INDEX IF NOT EXISTS nexus_knowledge_documents_search_idx
  ON nexus_knowledge_documents USING gin (search_vector);

CREATE INDEX IF NOT EXISTS nexus_knowledge_documents_latest_idx
  ON nexus_knowledge_documents (tenant_id, document_id, version DESC);
