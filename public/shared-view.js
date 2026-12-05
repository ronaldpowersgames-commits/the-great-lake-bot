/* This viewer does not read account storage. */
(async function () {
  const title = document.getElementById('title');
  const messages = document.getElementById('messages');
  const savePdf = document.getElementById('save-shared-pdf');

  async function downloadSharedTide(sharedTitle, transcript, blocks, avatars) {
    savePdf.disabled = true;
    try {
      const imageBlocks = blocks.flatMap(messageBlocks => messageBlocks.filter(block => block.kind === 'image'));
      await Promise.all(imageBlocks.map(({ image }) => {
        image.loading = 'eager';
        return image.decode().catch(() => {});
      }));
      const exported = new Date();
      const doc = LakeTranscriptPdf.build({
        title: sharedTitle,
        exported: exported.toLocaleString(),
        messages: transcript,
        blocks,
        inlineRuns: LakeTranscriptFormat.inlineRuns,
        avatars
      });
      doc.save(LakeExportNames.sessionTranscript('pdf', exported, sharedTitle));
    } catch {
      window.print();
    } finally {
      savePdf.disabled = false;
    }
  }

  function unlockShare(url, prompt) {
    const dialog = document.getElementById('unlockDialog');
    const form = document.getElementById('unlockForm');
    const input = document.getElementById('unlockPassphrase');
    const error = document.getElementById('unlockError');
    const submit = form.querySelector('button[type="submit"]');
    document.getElementById('unlockPrompt').textContent = prompt || 'Enter the passphrase from the sender.';
    title.textContent = 'Passphrase-protected conversation';
    return new Promise((resolve, reject) => {
      dialog.addEventListener('close', () => {
        input.value = '';
        reject(new Error('A passphrase is required to open this shared conversation.'));
      }, { once: true });
      document.getElementById('cancelUnlock').onclick = () => dialog.close();
      form.onsubmit = async event => {
        event.preventDefault();
        const passphrase = input.value.trim();
        if (!passphrase || submit.disabled) return;
        submit.disabled = true;
        error.textContent = '';
        try {
          const response = await fetch(url, {
            cache: 'no-store', credentials: 'omit', headers: { 'x-lake-passphrase': passphrase }
          });
          if (!dialog.open) return;
          if (response.status === 401) {
            error.textContent = 'That passphrase didn’t unlock this share. Try again.';
            input.select();
            input.focus();
            return;
          }
          resolve(response);
          dialog.close();
        } catch {
          if (dialog.open) error.textContent = 'Could not check the passphrase. Please try again.';
        } finally {
          submit.disabled = false;
        }
      };
      dialog.showModal();
    });
  }
  try {
    const id = new URLSearchParams(location.search).get('id');
    if (!id) throw new Error('This share link is missing its conversation ID.');
    const url = '/share/' + encodeURIComponent(id);
    let response = await fetch(url, { cache: 'no-store', credentials: 'omit' });
    if (response.status === 401) {
      const locked = await response.json().catch(() => ({}));
      response = await unlockShare(url, locked.unlockPrompt);
    }
    if (!response.ok) throw new Error('This shared conversation is unavailable or has expired.');
    const { session } = await response.json();
    if (!session || !Array.isArray(session.history)) throw new Error('This shared conversation could not be read.');
    const { appendFormatted, transcriptBlocks } = LakeTranscriptFormat;
    const avatars = await LakeTranscriptAvatars.prepare(session.authorAvatar).catch(() => null);
    title.textContent = session.name || 'Shared conversation';
    document.title = title.textContent + ' | The Great Lake';
    const transcript = [];
    const blocks = [];
    for (const message of session.history) {
      const article = document.createElement('article');
      article.className = message.role === 'user' ? 'user' : 'assistant';
      if(['drip','shallow','calm','analytical','stormy'].includes(message.mood)) article.dataset.sentMood=message.mood;
      const sender = document.createElement('div');
      sender.className = 'sender';
      const senderName = document.createElement('span');
      senderName.className = 'sender-name';
      senderName.textContent = message.role === 'user' ? (message.mirror?'You (Mirror exercise)':'You (conversation author)') : (message.mirror?'The Lake · Mirror exercise':'The Lake');
      const avatar = avatars?.[LakeTranscriptAvatars.role(message.role)];
      if (avatar) {
        const icon = document.createElement('img');
        icon.src = avatar;
        icon.alt = '';
        sender.classList.add('has-avatar');
        sender.appendChild(icon);
      }
      sender.appendChild(senderName);
      const bubble = document.createElement('div');
      bubble.className = 'bubble';
      const messageBlocks = transcriptBlocks(message.content);
      if (message.role === 'assistant' && message.replyIncomplete === true) {
        messageBlocks.unshift({ kind: 'paragraph', text: '*' + LakeDocumentExport.partialNotice + '*' });
      }
      appendFormatted(bubble, messageBlocks);
      transcript.push({ sender: senderName.textContent, role: message.role, time: message.time, mirror: Boolean(message.mirror) });
      blocks.push(messageBlocks);
      for (const file of message.attachments || []) {
        const label = document.createElement('div');
        label.className = 'attachment';
        label.textContent = file.name || 'Attachment';
        bubble.appendChild(label);
        messageBlocks.push({ kind: 'paragraph', text: 'Attachment: ' + label.textContent });
        if (typeof file.data === 'string' && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(file.data)) {
          const image = document.createElement('img');
          image.src = file.data;
          image.alt = file.name || 'Shared image';
          image.loading = 'lazy';
          bubble.appendChild(image);
          messageBlocks.push({ kind: 'image', image });
        }
      }
      article.append(sender, bubble);
      if (message.time) {
        const time = document.createElement('time');
        time.textContent = message.time;
        article.appendChild(time);
      }
      messages.appendChild(article);
    }
    if (transcript.length) {
      savePdf.onclick = () => downloadSharedTide(title.textContent, transcript, blocks, avatars);
      savePdf.hidden = false;
    }
    const footer = document.getElementById('rideWaveFooter');
    if (footer) footer.hidden = false;
  } catch (error) {
    title.textContent = 'Conversation unavailable';
    messages.textContent = error.message;
  }
})();
