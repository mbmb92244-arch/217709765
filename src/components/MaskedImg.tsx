import React, { useEffect, useState } from 'react';

const XOR_BYTE = 0x5a;
const decodedBlobCache = new Map<string, Promise<string>>();

export function unmaskBytes(buf: Uint8Array): Uint8Array {
  for (let i = 0; i < buf.length; i++) {
    buf[i] = buf[i] ^ XOR_BYTE;
  }
  return buf;
}

async function resolveMaskedUrl(src: string): Promise<string> {
  if (!src.startsWith('/api/x/i/')) return src;
  let cached = decodedBlobCache.get(src);
  if (!cached) {
    cached = (async () => {
      const res = await fetch(src);
      if (!res.ok) throw new Error('img load failed');
      const arr = new Uint8Array(await res.arrayBuffer());
      unmaskBytes(arr);
      const blob = new Blob([arr], { type: 'image/jpeg' });
      return URL.createObjectURL(blob);
    })().catch((err) => {
      decodedBlobCache.delete(src);
      throw err;
    });
    decodedBlobCache.set(src, cached);
  }
  return cached;
}

interface MaskedImgProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src?: string;
}

export const MaskedImg: React.FC<MaskedImgProps> = ({ src, alt = '', className = '', ...rest }) => {
  const [blobSrc, setBlobSrc] = useState<string>(() =>
    src && !src.startsWith('/api/x/i/') ? src : ''
  );

  useEffect(() => {
    if (!src) {
      setBlobSrc('');
      return;
    }
    if (!src.startsWith('/api/x/i/')) {
      setBlobSrc(src);
      return;
    }
    let active = true;
    resolveMaskedUrl(src)
      .then((u) => {
        if (active) setBlobSrc(u);
      })
      .catch(() => {
        if (active) setBlobSrc('');
      });
    return () => {
      active = false;
    };
  }, [src]);

  if (!blobSrc) {
    return <div className={`bg-neutral-800/70 ${className}`} aria-label={alt} />;
  }

  return <img src={blobSrc} alt={alt} className={className} {...rest} />;
};
