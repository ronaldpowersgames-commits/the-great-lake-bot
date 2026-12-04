(function (root) {
  const unavailable = 'Passkeys are unavailable in this browser. You can still sign in by email.';

  function supported() {
    return Boolean(root.isSecureContext && typeof root.PublicKeyCredential === 'function' &&
      typeof root.navigator?.credentials?.create === 'function' &&
      typeof root.navigator.credentials.get === 'function');
  }

  function decode(value) {
    const binary = root.atob(value.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(binary, char => char.charCodeAt(0));
  }

  function encode(value) {
    let binary = '';
    for (const byte of new Uint8Array(value)) binary += String.fromCharCode(byte);
    return root.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function parseOptions(options, register) {
    const parser = register ? 'parseCreationOptionsFromJSON' : 'parseRequestOptionsFromJSON';
    if (typeof root.PublicKeyCredential[parser] === 'function') {
      return root.PublicKeyCredential[parser](options);
    }
    // Older browsers can use the native API with BufferSource fields.
    const descriptor = entry => ({ ...entry, id: decode(entry.id) });
    const challenge = decode(options.challenge);
    return register ? {
      ...options, challenge, user: { ...options.user, id: decode(options.user.id) },
      excludeCredentials: options.excludeCredentials?.map(descriptor)
    } : {
      ...options, challenge, allowCredentials: options.allowCredentials?.map(descriptor)
    };
  }

  function serializeCredential(credential, register) {
    if (typeof credential.toJSON === 'function') return credential.toJSON();
    const response = credential.response;
    const fields = { clientDataJSON: encode(response.clientDataJSON) };
    if (register) {
      fields.attestationObject = encode(response.attestationObject);
      fields.transports = response.getTransports?.() || [];
      const authenticatorData = response.getAuthenticatorData?.();
      const publicKey = response.getPublicKey?.();
      const algorithm = response.getPublicKeyAlgorithm?.();
      if (authenticatorData) fields.authenticatorData = encode(authenticatorData);
      if (publicKey) fields.publicKey = encode(publicKey);
      if (Number.isInteger(algorithm)) fields.publicKeyAlgorithm = algorithm;
    } else {
      fields.authenticatorData = encode(response.authenticatorData);
      fields.signature = encode(response.signature);
      if (response.userHandle) fields.userHandle = encode(response.userHandle);
    }
    return {
      id: credential.id, rawId: encode(credential.rawId), type: credential.type,
      ...(credential.authenticatorAttachment ? { authenticatorAttachment: credential.authenticatorAttachment } : {}),
      clientExtensionResults: credential.getClientExtensionResults(), response: fields
    };
  }

  function browserError(name, register) {
    switch (name) {
      case 'NotAllowedError':
      case 'AbortError':
        return register ? 'Passkey setup was canceled or timed out. You can try again.' :
          'Passkey sign-in was canceled, timed out, or no passkey was available. You can sign in by email.';
      case 'NotSupportedError':
        return unavailable;
      case 'SecurityError':
        return 'Open The Great Lake directly in your browser to use a passkey.';
      case 'InvalidStateError':
        if (register) return 'A matching passkey is already saved. You can use it to sign in.';
        break;
    }
    return register ? 'Could not set up a passkey on this device. You can try again.' :
      'Could not use a passkey on this device. You can try again or sign in by email.';
  }

  async function run(mode, { request, remember }) {
    if (mode !== 'register' && mode !== 'sign-in') throw new Error('Unknown passkey action.');
    if (!supported()) throw new Error(unavailable);
    const register = mode === 'register';
    const path = 'passkey/' + mode;
    const { challengeId, options } = (await request(path + '/options', {})) || {};
    if (typeof challengeId !== 'string' || !challengeId || !options) {
      throw new Error('The Lake could not start the passkey request. You can try again.');
    }
    let credential;
    try {
      const publicKey = parseOptions(options, register);
      const method = register ? 'create' : 'get';
      const result = await root.navigator.credentials[method]({ publicKey });
      if (result) credential = serializeCredential(result, register);
    } catch (error) {
      throw new Error(browserError(error?.name, register));
    }
    if (!credential) throw new Error(browserError('NotAllowedError', register));
    return request(path + '/verify', { challengeId, credential, remember: remember === true });
  }

  root.LakePasskeys = { supported, run };
})(globalThis);
