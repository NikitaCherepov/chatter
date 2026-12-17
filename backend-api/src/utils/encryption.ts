import crypto from 'node:crypto';

export const getEncryptionKey = (
  envNames: string[],
  missingKeyError = 'encryption_key_not_configured',
): Buffer => {
  const source = envNames
    .map((name) => process.env[name])
    .find((value): value is string => typeof value === 'string' && value.length > 0);

  if (!source) throw new Error(missingKeyError);
  return crypto.createHash('sha256').update(source).digest();
};

// Keep the envelope compatible with the offline GCM key rotation script.
export const encryptJson = (value: unknown) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(['ENCRYPTION_KEY']), iv);
  return [iv, cipher.update(JSON.stringify(value)), cipher.final(), cipher.getAuthTag()].map(value => value.toString('base64url')).join('.');
};

export const decryptJson = <T>(value: string): T => {
  const [iv, data, tail, tag] = value.split('.').map(value => Buffer.from(value, 'base64url'));
  if (iv?.length !== 12 || tag?.length !== 16) throw Error('invalid_ciphertext');
  const cipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(['ENCRYPTION_KEY']), iv);
  cipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([cipher.update(data), cipher.update(tail), cipher.final()]).toString());
};
