(function () {
  const side = 96;
  const photoSource = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-ms-bmp|heic|heif);base64,[A-Za-z0-9+/]+={0,2}$/i;

  function loadImage(source) {
    return new Promise(resolve => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => resolve(null);
      image.src = source;
    });
  }

  function avatarCanvas() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = side;
    return canvas;
  }

  function drawPhoto(context, image) {
    const { naturalWidth, naturalHeight } = image;
    const crop = Math.min(naturalWidth, naturalHeight);
    context.drawImage(image, (naturalWidth - crop) / 2, (naturalHeight - crop) / 2, crop, crop, 0, 0, side, side);
  }

  async function thumbnail(source) {
    if (typeof source !== 'string' || !photoSource.test(source)) return null;
    const image = await loadImage(source);
    if (!image?.naturalWidth || !image.naturalHeight) return null;
    try {
      const canvas = avatarCanvas();
      const context = canvas.getContext('2d');
      context.fillStyle = '#142e49';
      context.fillRect(0, 0, side, side);
      drawPhoto(context, image);
      const result = canvas.toDataURL('image/jpeg', .82);
      return result.startsWith('data:image/jpeg;base64,') && result.length <= 64 * 1024 ? result : null;
    } catch {
      return null;
    }
  }

  function avatarImage(image, isLake) {
    const canvas = avatarCanvas();
    const context = canvas.getContext('2d');
    context.beginPath();
    context.arc(side / 2, side / 2, side / 2, 0, Math.PI * 2);
    context.clip();
    context.fillStyle = isLake ? '#132844' : '#1e3a5f';
    context.fillRect(0, 0, side, side);
    if (image?.naturalWidth && image.naturalHeight) {
      drawPhoto(context, image);
    } else if (isLake) {
      context.strokeStyle = '#66c5f5';
      context.lineWidth = 7;
      context.lineCap = 'round';
      for (const y of [39, 57]) {
        context.beginPath();
        context.moveTo(19, y);
        context.bezierCurveTo(33, y - 16, 44, y + 16, 57, y);
        context.quadraticCurveTo(67, y - 10, 77, y);
        context.stroke();
      }
    } else {
      context.fillStyle = '#89c7f5';
      context.beginPath();
      context.arc(48, 34, 14, 0, Math.PI * 2);
      context.fill();
      context.beginPath();
      context.ellipse(48, 76, 25, 20, 0, Math.PI, Math.PI * 2);
      context.fill();
    }
    if (isLake) {
      context.strokeStyle = '#3d8cc2';
      context.lineWidth = 4;
      context.beginPath();
      context.arc(side / 2, side / 2, side / 2 - 2, 0, Math.PI * 2);
      context.stroke();
    }
    return canvas.toDataURL('image/png');
  }

  const role = messageRole => messageRole === 'user' ? 'user' :
    ['assistant', 'lake'].includes(messageRole) ? 'lake' : null;

  async function prepare(authorAvatar) {
    const [author, lake] = await Promise.all([
      typeof authorAvatar === 'string' && photoSource.test(authorAvatar) ? loadImage(authorAvatar) : null,
      loadImage('/icon-192.png')
    ]);
    return { user: avatarImage(author, false), lake: avatarImage(lake, true) };
  }

  window.LakeTranscriptAvatars = { prepare, role, thumbnail };
})();
