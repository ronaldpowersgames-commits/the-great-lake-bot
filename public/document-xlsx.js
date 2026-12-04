(function () {
  const sheetNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const officeRelationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const packageRelationships = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const worksheetMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';
  const workbookMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
  const stylesMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml';
  const mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const xmlHeader = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

  function escapeXml(value) {
    return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '\ufffd')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }

  function cellParts(value) {
    const text = String(value ?? '').replace(/\r\n?/g, '\n');
    const parts = [];
    for (let start = 0; start < text.length;) {
      let end = Math.min(start + 32767, text.length);
      let lineFeeds = 0;
      for (let lf = text.indexOf('\n', start); lf !== -1 && lf < end; lf = text.indexOf('\n', lf + 1)) {
        if (++lineFeeds > 253) {
          end = lf;
          break;
        }
      }
      if (end < text.length && /[\ud800-\udbff]/.test(text[end - 1])) end--;
      parts.push(text.slice(start, end));
      start = end;
    }
    return parts.length ? parts : [''];
  }

  function columnLabel(index) {
    let label = '';
    for (let value = index + 1; value; value = Math.floor((value - 1) / 26)) {
      label = String.fromCharCode(65 + (value - 1) % 26) + label;
    }
    return label;
  }

  function cellXml(value, column, row, numeric) {
    const location = columnLabel(column) + row;
    const style = row === 1 ? 1 : 2;
    // Put only unambiguous, exactly representable spreadsheet numbers in numeric cells.
    if (numeric && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) && value.replace(/\D/g, '').length <= 15) {
      return '<c r="' + location + '" s="' + style + '"><v>' + value + '</v></c>';
    }
    const text = escapeXml(value.replace(/_x[\da-f]{4}_/gi, token => '_x005F_' + token.slice(1)));
    return '<c r="' + location + '" s="' + style + '" t="inlineStr"><is><t xml:space="preserve">' +
      text + '</t></is></c>';
  }

  async function build({ title, rows, transcript }) {
    const zip = new JSZip();
    const sheetName = String(title || '').replace(/[\\/?*:[\]\u0000-\u001f]/g, ' ')
      .trim().replace(/^'+/, '').slice(0, 31).replace(/'+$/, '').trim() || 'Lake export';
    const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
    if (!width || width > 16384) throw new Error('The document exceeds Excel column limits.');

    const columns = Array.from({ length:width }, (_, index) => {
      const heading = String(rows[0][index] || '');
      const columnWidth = transcript && /^(?:message|text|content)$/i.test(heading) ? 80 : Math.max(16, Math.min(40, heading.length + 5));
      return '<col min="' + (index + 1) + '" max="' + (index + 1) + '" width="' + columnWidth + '" customWidth="1"/>';
    }).join('');

    const sheetRows = [];
    for (const [index, row] of rows.entries()) {
      const parts = row.map(cellParts);
      const height = parts.reduce((max, cells) => Math.max(max, cells.length), 1);
      for (let offset = 0; offset < height; offset++) {
        const number = sheetRows.length + 1;
        if (number > 1048576) throw new Error('The document exceeds Excel row limits.');
        const cells = parts.map((values, column) => cellXml(values[offset] || '', column, number, !transcript && index !== 0 && values.length === 1));
        sheetRows.push('<row r="' + number + '">' + cells.join('') + '</row>');
      }
    }

    zip.file('[Content_Types].xml', xmlHeader +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="' + workbookMime + '"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="' + worksheetMime + '"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="' + stylesMime + '"/></Types>');
    zip.file('_rels/.rels', xmlHeader + '<Relationships xmlns="' + packageRelationships +
      '"><Relationship Id="rId1" Type="' + officeRelationships + '/officeDocument" Target="xl/workbook.xml"/></Relationships>');
    zip.file('xl/workbook.xml', xmlHeader + '<workbook xmlns="' + sheetNs + '" xmlns:r="' + officeRelationships +
      '"><bookViews><workbookView/></bookViews><sheets><sheet name="' + escapeXml(sheetName) +
      '" sheetId="1" r:id="rId1"/></sheets></workbook>');
    zip.file('xl/_rels/workbook.xml.rels', xmlHeader + '<Relationships xmlns="' + packageRelationships +
      '"><Relationship Id="rId1" Type="' + officeRelationships + '/worksheet" Target="worksheets/sheet1.xml"/>' +
      '<Relationship Id="rId2" Type="' + officeRelationships + '/styles" Target="styles.xml"/></Relationships>');
    zip.file('xl/styles.xml', xmlHeader + '<styleSheet xmlns="' + sheetNs + '">' +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>' +
      '<font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FF174D72"/><bgColor indexed="64"/></patternFill></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1">' +
      '<alignment vertical="top" wrapText="1"/></xf></cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
    zip.file('xl/worksheets/sheet1.xml', xmlHeader + '<worksheet xmlns="' + sheetNs + '">' +
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
      '<selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>' +
      '<cols>' + columns + '</cols><sheetData>' + sheetRows.join('') + '</sheetData></worksheet>');
    return zip.generateAsync({ type:'blob', mimeType, compression:'DEFLATE' });
  }

  window.LakeDocumentXlsx = { build };
})();
