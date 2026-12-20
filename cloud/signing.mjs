import { SignJWT, jwtVerify } from 'jose';

const encoder = new TextEncoder();
const scope = { issuer: 'still-frontend', audience: 'still-private-media' };

function signingKey(secret) {
  if (typeof secret !== 'string' || secret.length < 43) {
    throw new Error('Still media credentials are missing.');
  }
  return encoder.encode(secret);
}

export function signMedia(secret, path, disposition) {
  return new SignJWT({ disposition })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(scope.issuer)
    .setAudience(scope.audience)
    .setSubject(path)
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(signingKey(secret));
}

export async function verifyMedia(secret, token, path) {
  const { payload } = await jwtVerify(token, signingKey(secret), {
    ...scope, subject: path, algorithms: ['HS256'], maxTokenAge: '15m',
    requiredClaims: ['exp', 'iat', 'sub'],
  });
  return payload.disposition === 'attachment' ? 'attachment' : 'inline';
}
