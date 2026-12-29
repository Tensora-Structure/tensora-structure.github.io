export const shapeToPngBase64 = (
  shapeCode: number,
  stirrupConfig?: 'circular' | '2L' | '4L' | '6L' | '8L',
  memberKind?: 'Beam' | 'Column'
): Promise<string> => {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      return resolve('');
    }
    const strokeColor = '#1e3a8a';
    const innerColor = '#0f766e';
    const sw = 3.5;
    let body = '';

    switch (shapeCode) {
      case 20:
        body = `<line x1="12" y1="30" x2="88" y2="30" stroke="${strokeColor}" stroke-width="${sw}" stroke-linecap="round" />`;
        break;
      case 11:
        body = `<path d="M 16 14 L 16 39 Q 16 45 22 45 L 86 45" fill="none" stroke="${strokeColor}" stroke-width="${sw}" stroke-linecap="round" />`;
        break;
      case 37:
        body = `<path d="M 20 38 A 8 8 0 0 1 12 30 A 8 8 0 0 1 20 22 L 80 22 A 8 8 0 0 1 88 30 A 8 8 0 0 1 80 38" fill="none" stroke="${strokeColor}" stroke-width="${sw}" stroke-linecap="round" />`;
        break;
      case 21:
      case 41:
        body = `<path d="M 16 14 L 16 39 Q 16 45 22 45 L 78 45 Q 84 45 84 39 L 84 14" fill="none" stroke="${strokeColor}" stroke-width="${sw}" stroke-linecap="round" />`;
        break;
      case 24:
        body = `<path d="M 16 12 L 16 24 Q 16 30 22 30 L 78 30 Q 84 30 84 36 L 84 48" fill="none" stroke="${strokeColor}" stroke-width="${sw}" stroke-linecap="round" />`;
        break;
      case 51:
      case 61:
        if (stirrupConfig === 'circular') {
          body =
            `<circle cx="50" cy="30" r="20" fill="none" stroke="${strokeColor}" stroke-width="${sw}" />` +
            `<path d="M 36 16 L 44 24 M 33 20 L 41 28" fill="none" stroke="${strokeColor}" stroke-width="2.8" stroke-linecap="round" />`;
        } else {
          body =
            `<path d="M 24 12 L 76 12 Q 82 12 82 18 L 82 42 Q 82 48 76 48 L 24 48 Q 18 48 18 42 L 18 18 Q 18 12 24 12" fill="none" stroke="${strokeColor}" stroke-width="${sw}" stroke-linecap="round" />` +
            `<path d="M 24 12 L 34 22 M 18 18 L 28 28" fill="none" stroke="${strokeColor}" stroke-width="2.8" stroke-linecap="round" />`;
          if (stirrupConfig === '4L') {
            body += memberKind === 'Beam'
              ? `<rect x="37" y="13" width="26" height="34" rx="2" fill="none" stroke="${innerColor}" stroke-width="2.2" stroke-dasharray="3,2" />`
              : `<polygon points="50,13 80,30 50,47 20,30" fill="none" stroke="${innerColor}" stroke-width="2.2" stroke-dasharray="3,2" />`;
          } else if (stirrupConfig === '6L') {
            body +=
              `<rect x="30" y="13" width="24" height="34" rx="2" fill="none" stroke="${innerColor}" stroke-width="2" stroke-dasharray="3,2" />` +
              `<rect x="46" y="13" width="24" height="34" rx="2" fill="none" stroke="#7c3aed" stroke-width="2" stroke-dasharray="3,2" />`;
          } else if (stirrupConfig === '8L') {
            body +=
              `<rect x="26" y="13" width="18" height="34" rx="2" fill="none" stroke="${innerColor}" stroke-width="1.8" stroke-dasharray="2.5,1.5" />` +
              `<rect x="41" y="13" width="18" height="34" rx="2" fill="none" stroke="#7c3aed" stroke-width="1.8" stroke-dasharray="2.5,1.5" />` +
              `<rect x="56" y="13" width="18" height="34" rx="2" fill="none" stroke="${innerColor}" stroke-width="1.8" stroke-dasharray="2.5,1.5" />`;
          }
        }
        break;
      default:
        return resolve('');
    }

    const width = 100;
    const height = 60;
    const svgStr = `<svg width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
    const canvas = document.createElement('canvas');
    canvas.width = width * 2;
    canvas.height = height * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) return resolve('');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve('');
    const b64 = btoa(unescape(encodeURIComponent(svgStr)));
    img.src = 'data:image/svg+xml;base64,' + b64;
  });
};
