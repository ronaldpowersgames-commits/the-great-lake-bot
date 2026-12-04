const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../public/lake-passkeys.js'), 'utf8');
const buffer = (...values) => Uint8Array.from(values).buffer;

test('older WebAuthn browsers exchange binary options and JSON responses without native JSON helpers', async () => {
  const base = {
    id: '-_8', rawId: buffer(251, 255), type: 'public-key', authenticatorAttachment: 'platform',
    getClientExtensionResults: () => ({})
  };
  const context = vm.createContext({
    atob, btoa, isSecureContext: true, PublicKeyCredential: class PublicKeyCredential {},
    navigator: { credentials: {
      async create({ publicKey }) {
        assert.deepEqual(Array.from(publicKey.challenge), [255, 238]);
        assert.deepEqual(Array.from(publicKey.user.id), [1, 2]);
        assert.deepEqual(Array.from(publicKey.excludeCredentials[0].id), [3, 4]);
        return { ...base, response: {
          clientDataJSON: buffer(1, 2),
          attestationObject: buffer(3, 4),
          getAuthenticatorData: () => buffer(5),
          getPublicKey: () => buffer(6),
          getPublicKeyAlgorithm: () => -7,
          getTransports: () => ['internal']
        } };
      },
      async get({ publicKey }) {
        assert.deepEqual(Array.from(publicKey.challenge), [255, 238]);
        assert.deepEqual(Array.from(publicKey.allowCredentials[0].id), [3, 4]);
        return { ...base, response: {
          clientDataJSON: buffer(1, 2), authenticatorData: buffer(5), signature: buffer(7), userHandle: buffer(1, 2)
        } };
      }
    } }
  });
  vm.runInContext(source, context);
  assert.equal(context.LakePasskeys.supported(), true);
  const calls = [];
  const request = async (path, body) => {
    calls.push([path, JSON.parse(JSON.stringify(body))]);
    if (path.endsWith('/verify')) return { ok: true };
    const credentials = [{ type: 'public-key', id: 'AwQ' }];
    const options = path.includes('/register/')
      ? { challenge: '_-4', user: { id: 'AQI', name: 'lake' }, excludeCredentials: credentials }
      : { challenge: '_-4', allowCredentials: credentials };
    return { challengeId: 'test-id', options };
  };

  await context.LakePasskeys.run('register', { request });
  await context.LakePasskeys.run('sign-in', { request, remember: true });
  const common = { id: '-_8', rawId: '-_8', type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: {} };
  assert.deepEqual(calls, [
    ['passkey/register/options', {}],
    ['passkey/register/verify', { challengeId: 'test-id', remember: false, credential: {
      ...common, response: {
        clientDataJSON: 'AQI', attestationObject: 'AwQ', transports: ['internal'],
        authenticatorData: 'BQ', publicKey: 'Bg', publicKeyAlgorithm: -7
      }
    } }],
    ['passkey/sign-in/options', {}],
    ['passkey/sign-in/verify', { challengeId: 'test-id', remember: true, credential: {
      ...common, response: { clientDataJSON: 'AQI', authenticatorData: 'BQ', signature: 'Bw', userHandle: 'AQI' }
    } }]
  ]);
});
