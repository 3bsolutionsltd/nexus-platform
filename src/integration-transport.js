import crypto from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';

export function createAesGcmTransport(secret) {
  if (typeof secret !== 'string' || secret.length === 0) {
    throw new TypeError('transport secret must be a non-empty string');
  }
  const key = crypto.createHash('sha256').update(secret).digest();
  return {
    algorithm: ALGORITHM,
    encrypt(payload) {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
      const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
      return {
        algorithm: ALGORITHM,
        iv: iv.toString('base64url'),
        ciphertext: ciphertext.toString('base64url'),
        auth_tag: cipher.getAuthTag().toString('base64url')
      };
    },
    decrypt(envelope) {
      if (!envelope || envelope.algorithm !== ALGORITHM || typeof envelope.iv !== 'string' || typeof envelope.ciphertext !== 'string' || typeof envelope.auth_tag !== 'string') {
        throw new TypeError('invalid encrypted payload envelope');
      }
      const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(envelope.iv, 'base64url'));
      decipher.setAuthTag(Buffer.from(envelope.auth_tag, 'base64url'));
      const plaintext = Buffer.concat([
        decipher.update(Buffer.from(envelope.ciphertext, 'base64url')),
        decipher.final()
      ]).toString('utf8');
      return JSON.parse(plaintext);
    }
  };
}

export function createAesGcmWebhookDecryptor(secret) {
  const transport = createAesGcmTransport(secret);
  return async rawBody => {
    const envelope = JSON.parse(rawBody);
    return JSON.stringify(transport.decrypt(envelope));
  };
}
