(function () {
  const mimeTypes = {
    txt: 'text/plain;charset=utf-8',
    md: 'text/markdown;charset=utf-8',
    html: 'text/html;charset=utf-8',
    pdf: 'application/pdf'
  };
  const partialNotice = 'Partial reply — generation stopped before this reply was complete.';
  let pdfScripts;
  let favicon;

  function loadScript(source) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = source;
      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        reject(new Error('The PDF renderer could not load.'));
      };
      document.head.append(script);
    });
  }

  function preparePdf() {
    if (!pdfScripts) {
      pdfScripts = Promise.all([
        window.jspdf?.jsPDF || loadScript('/pdf-writer.js'),
        window.LakeTranscriptPdf || loadScript('/transcript-pdf.js')
      ]).catch(error => {
        pdfScripts = null;
        throw error;
      });
    }
    return pdfScripts;
  }

  function faviconData() {
    favicon ||= fetch('/icon.svg').then(async response => {
      if (!response.ok) throw new Error('The Lake icon could not load.');
      return 'data:image/svg+xml,' + encodeURIComponent(await response.text());
    }).catch(() => {
      favicon = null;
      return '';
    });
    return favicon;
  }

  function senderLabel(message) {
    return [message.sender, message.time].filter(Boolean).join(' · ');
  }

  function markedText(message) {
    return message.replyIncomplete ? '[' + partialNotice + ']\n\n' + message.text : message.text;
  }

  function textDocument({ title, scope, messages }, type) {
    if (scope === 'wave' || scope === 'wave-excerpt') return markedText(messages[0]);
    const markdown = type === 'md';
    const sections = messages.map(message =>
      (markdown ? '## ' : '') + senderLabel(message) + '\n\n' + markedText(message)
    );
    return [(markdown ? '# ' : '') + title, ...sections].join('\n\n') + '\n';
  }

  function htmlDocument({ title, messages }, formatted, iconData) {
    const page = document.implementation.createHTMLDocument(title);
    page.documentElement.lang = 'en';
    const charset = page.createElement('meta');
    charset.setAttribute('charset', 'utf-8');
    page.head.prepend(charset);
    const viewport = page.createElement('meta');
    viewport.name = 'viewport';
    viewport.content = 'width=device-width, initial-scale=1';
    const style = page.createElement('style');
    style.textContent = `
      :root{color-scheme:dark;--surface:#0d1f3c;--border:#1e3a5f;--accent:#7dd7fa}
      body{margin:0;background:#0a1628;color:#d3e7f4;font:16px/1.6 system-ui,sans-serif}
      main{max-width:55rem;margin:auto;padding:1.5rem;overflow-wrap:anywhere}
      article{margin:1.2rem 0;padding:.75rem 1rem;border:1px solid var(--border);border-radius:.65rem;background:var(--surface)}
      h1,h2,h3,h4,.sender{color:var(--accent)}
      h1,h2,h3,h4{line-height:1.25}
      .sender{font-size:.9rem;font-weight:700}
      p,blockquote,pre{white-space:pre-wrap}
      blockquote{margin-inline:0;padding-inline-start:.85rem;border-inline-start:3px solid var(--accent)}
      hr{border:0;border-top:1px solid var(--border)}
      .check-item{list-style:none}
      .partial{color:#ffd386;font-weight:700}
      @media print{:root{color-scheme:light;--surface:#fff;--border:#b8d0e4;--accent:#164e74}body{background:#fff;color:#142a3a}main{padding:0}h1,h2,h3,h4,.sender{break-after:avoid}.partial{color:#653b00}}
    `;
    page.head.append(viewport, style);
    if (iconData) {
      const icon = page.createElement('link');
      icon.rel = 'icon';
      icon.type = 'image/svg+xml';
      icon.href = iconData;
      page.head.append(icon);
    }
    const main = page.createElement('main');
    const heading = page.createElement('h1');
    heading.textContent = title;
    main.append(heading);
    messages.forEach((message, index) => {
      const article = page.createElement('article');
      const sender = page.createElement('div');
      sender.className = 'sender';
      sender.textContent = senderLabel(message);
      article.append(sender);
      if (message.replyIncomplete) {
        const notice = page.createElement('p');
        notice.className = 'partial';
        notice.textContent = partialNotice;
        article.append(notice);
      }
      LakeTranscriptFormat.appendFormatted(article, formatted[index]);
      main.append(article);
    });
    page.body.append(main);
    return '<!doctype html>\n' + page.documentElement.outerHTML;
  }

  async function download(data, type) {
    if (!Object.hasOwn(mimeTypes, type) || !data.messages.length) throw new Error('No file to download.');
    const { title, scope, messages, tideTitle } = data;
    const created = new Date();
    let blob;
    if (type === 'txt' || type === 'md') {
      blob = new Blob([textDocument(data, type)], { type:mimeTypes[type] });
    } else {
      const { transcriptBlocks, inlineRuns } = LakeTranscriptFormat;
      if (type === 'pdf') {
        await preparePdf();
        const blocks = messages.map(message => transcriptBlocks(markedText(message)));
        blob = LakeTranscriptPdf.build({ title, exported:created.toLocaleString(), messages, blocks, inlineRuns }).output('blob');
      } else {
        const formatted = messages.map(message => transcriptBlocks(message.text));
        blob = new Blob([htmlDocument(data, formatted, await faviconData())], { type:mimeTypes[type] });
      }
    }
    const single = scope === 'wave' || scope === 'wave-excerpt';
    const name = single && messages[0].replyIncomplete ? 'partial-' + scope : scope;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = scope === 'tide'
      ? LakeExportNames.sessionTranscript(type, created, tideTitle)
      : LakeExportNames.artifact(name + '-' + tideTitle, type, created);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }

  window.LakeDocumentExport = { download, partialNotice };
})();
