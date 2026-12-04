(function (root, factory) {
  const chart = factory();
  if (typeof module === 'object' && module.exports) module.exports = chart;
  else root.LakeVisualChart = chart;
})(globalThis, function () {
  function headAndShoulders(head, neckline) {
    if (!Number.isFinite(head) || !Number.isFinite(neckline) || neckline < 0 || head <= neckline || head > 100000000) {
      throw new Error('Enter a nonnegative neckline below the head price.');
    }
    const round = value => Math.round(value * 100) / 100;
    head = round(head);
    neckline = round(neckline);
    if (head <= neckline) throw new Error('Use a difference of at least one cent.');
    const height = round(head - neckline);
    const target = round(neckline - height);
    return {
      schemaVersion: 1,
      title: 'Head and shoulders',
      illustrative: true,
      head, neckline, target, height,
      points: [
        { name: 'Start', value: round(neckline + height * 0.08) },
        { name: 'Left shoulder', value: round(neckline + height * 0.54) },
        { name: 'First neckline touch', value: neckline },
        { name: 'Head', value: head },
        { name: 'Second neckline touch', value: neckline },
        { name: 'Right shoulder', value: round(neckline + height * 0.53) },
        { name: 'Break below neckline', value: round(neckline - height * 0.16) },
        { name: 'Illustrative measured target', value: target }
      ]
    };
  }
  const money = value => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: value % 1 ? 2 : 0 }).format(value);
  function draw(canvas, chart, selected) {
    const ctx = canvas.getContext('2d');
    const left = 95;
    const width = canvas.width - 140;
    const top = 138;
    const height = canvas.height - 214;
    const lo = chart.target - chart.height * .12;
    const hi = chart.head + chart.height * .22;
    const y = value => top + (hi - value) * height / (hi - lo);
    const x = index => left + width * index / (chart.points.length - 1);

    function line(fromX, fromY, toX, toY, stroke, lineWidth = 2, dash = []) {
      ctx.beginPath();
      ctx.setLineDash(dash);
      ctx.moveTo(fromX, fromY);
      ctx.lineTo(toX, toY);
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    function label(text, atX, atY, color = '#cde5ff', font = '24px system-ui', align = 'left') {
      ctx.fillStyle = color;
      ctx.font = font;
      ctx.textAlign = align;
      ctx.fillText(text, atX, atY);
    }
    ctx.fillStyle = '#0c1d2c';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    label(chart.title, left, 64, '#f1f8ff', 'bold 38px system-ui');
    label('Illustration · No price forecast', left, 102);
    line(left, top, left, top + height, '#52718c');
    line(left, top + height, left + width, top + height, '#52718c');
    line(left, y(chart.head), left + width, y(chart.head), '#385671', 1, [7, 7]);
    line(left, y(chart.neckline), left + width, y(chart.neckline), '#5ca6ce', 2, [9, 7]);
    line(left, y(chart.target), left + width, y(chart.target), '#e79074', 2, [9, 7]);
    const palette = { solid: '#8bdeff', projection: '#ffaf94' };
    chart.points.forEach((point, index) => {
      if (index === 0) return;
      const projected = index === chart.points.length - 1;
      line(x(index - 1), y(chart.points[index - 1].value), x(index), y(point.value),
        projected ? palette.projection : palette.solid, 4, projected ? [9, 9] : []);
    });
    const marker = chart.points[selected];
    if (marker) {
      line(x(selected), y(marker.value), x(selected), top + height, '#f0f8ff', 1, [4, 6]);
      ctx.beginPath();
      ctx.arc(x(selected), y(marker.value), 7, 0, Math.PI * 2);
      ctx.fillStyle = '#f0f8ff';
      ctx.fill();
    }
    label('Head · ' + money(chart.head), x(3), y(chart.head) - 18, '#f1f8ff', 'bold 26px system-ui', 'center');
    label('Left shoulder', x(1), y(chart.points[1].value) - 18, '#cde5ff', '22px system-ui', 'center');
    label('Right shoulder', x(5), y(chart.points[5].value) - 18, '#cde5ff', '22px system-ui', 'center');
    label('Neckline · ' + money(chart.neckline), left + width, y(chart.neckline) - 15, '#9ee0ff', 'bold 23px system-ui', 'right');
    label('Measured target · ' + money(chart.target), left + width - 12, y(chart.target) - 16, '#ffbfad', 'bold 23px system-ui', 'right');
  }
  return { headAndShoulders, money, draw };
});
