-- SocraticCalc v3-personal: Cloudflare D1 端到端加密（E2EE）增量同步表结构
-- 服务端仅存储 AES-256-GCM 密文与单次 SHA-256(authToken) 哈希，严禁落盘任何明文或 API Key

CREATE TABLE IF NOT EXISTS sync_vaults (
  vault_id TEXT PRIMARY KEY,
  auth_token_hash TEXT NOT NULL,
  current_seq INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_records (
  vault_id TEXT NOT NULL,
  domain TEXT NOT NULL,
  record_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  iv TEXT NOT NULL,
  enc TEXT NOT NULL DEFAULT 'raw',
  ciphertext TEXT NOT NULL,
  PRIMARY KEY (vault_id, domain, record_id)
);

-- 必需复合索引：确保 WHERE vault_id = ? AND seq > ? ORDER BY seq ASC 走精准范围扫描，避免全表扫描耗尽免费版读行数
CREATE INDEX IF NOT EXISTS idx_sync_records_vault_seq
  ON sync_records (vault_id, seq);

CREATE TABLE IF NOT EXISTS sync_blobs (
  vault_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  iv TEXT NOT NULL,
  enc TEXT NOT NULL DEFAULT 'raw',
  ciphertext TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (vault_id, asset_id)
);
