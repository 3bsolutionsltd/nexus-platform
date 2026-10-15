ALTER TABLE nexus_knowledge_documents
  ADD COLUMN IF NOT EXISTS embedding real[];
