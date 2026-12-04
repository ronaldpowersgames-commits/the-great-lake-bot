(() => {
  const pendingKey = 'lake_action_center_evidence_v1';
  const page = '/action-center.html';

  async function openWithEvidence(sources, { expectedOwner } = {}) {
    if (!Array.isArray(sources) || !sources.length) throw new Error('Select some evidence first.');
    const evidence = sources.slice(0, 12).map(item => ({
      id: String(item?.id || '').trim().slice(0, 300),
      label: String(item?.label || '').trim().slice(0, 180),
      url: String(item?.url || '').trim().slice(0, 900),
      text: String(item?.text || '').trim().slice(0, 2400)
    })).filter(item => item.id && item.label && item.text);
    if (!evidence.length) throw new Error('The selection has no readable evidence.');
    const response = await fetch('/account/session', { cache: 'no-store' });
    if (!response.ok) throw new Error('The Lake could not check your account. Try again.');
    const { user } = await response.json();
    if (!user?.id || (expectedOwner && user.id !== expectedOwner)) {
      throw new Error('Sign into the Lake account that owns this evidence before continuing.');
    }
    const id = crypto.randomUUID();
    try {
      sessionStorage.setItem(pendingKey, JSON.stringify({ id, owner: user.id, time: Date.now(), evidence }));
    } catch {
      throw new Error('This browser could not stage the evidence for review.');
    }
    location.assign(page + '#evidence=' + id);
  }

  function takeEvidence(owner) {
    const id = new URLSearchParams(location.hash.slice(1)).get('evidence');
    if (!id) return [];
    history.replaceState(null, '', page);
    try {
      const pending = JSON.parse(sessionStorage.getItem(pendingKey));
      if (pending?.id !== id) return [];
      sessionStorage.removeItem(pendingKey);
      if (pending.owner === owner && Date.now() - pending.time <= 15 * 60_000) return pending.evidence;
    } catch { /* Selection can be made again when storage is available. */ }
    return [];
  }

  window.LakeActionCenter = Object.freeze({ openWithEvidence, takeEvidence });
})();
