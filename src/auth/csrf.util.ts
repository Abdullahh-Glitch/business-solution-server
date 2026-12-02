import {
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'crypto';

export const createCsrfToken = (secret: string): string => {
  const nonce = randomBytes(32).toString('hex');

  const signature = createHmac('sha256', secret)
    .update(nonce)
    .digest('hex');

  return `${nonce}.${signature}`;
};

export const verifyCsrfToken = (
  token: string,
  secret: string,
): boolean => {
  const parts = token.split('.');

  if (parts.length !== 2) {
    return false;
  }

  const [nonce, signature] = parts;

  if (
    !/^[a-f0-9]{64}$/.test(nonce) ||
    !/^[a-f0-9]{64}$/.test(signature)
  ) {
    return false;
  }

  const expectedSignature = createHmac('sha256', secret)
    .update(nonce)
    .digest('hex');

  return timingSafeEqual(
    Buffer.from(signature, 'hex'),
    Buffer.from(expectedSignature, 'hex'),
  );
};