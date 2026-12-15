import * as THREE from 'three';

function seededRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) % 100000) / 100000;
  };
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  isColor = true,
  isNearest = false
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (isNearest) {
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
  } else {
    tex.anisotropy = 16;
  }
  tex.needsUpdate = true;
  return tex;
}

function drawCotswoldAshlar(
  ctx: CanvasRenderingContext2D,
  bumpCtx: CanvasRenderingContext2D | null,
  roughCtx: CanvasRenderingContext2D | null,
  w: number,
  h: number,
  rows: number,
  seed: number,
  rustic = false
): void {
  const rand = seededRand(seed);
  const rowH = h / rows;

  ctx.fillStyle = rustic ? '#857966' : '#ada087';
  ctx.fillRect(0, 0, w, h);
  if (bumpCtx) {
    bumpCtx.fillStyle = '#404040';
    bumpCtx.fillRect(0, 0, w, h);
  }
  if (roughCtx) {
    roughCtx.fillStyle = '#e6e6e6';
    roughCtx.fillRect(0, 0, w, h);
  }

  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    let x = (r % 2) * -(rowH * 1.1);
    while (x < w) {
      const bw = rowH * (1.4 + rand() * (rustic ? 1.5 : 1.1));
      const pad = rustic ? 1.8 : 1.1;
      const hue = 36 + (rand() - 0.5) * 10;
      const sat = rustic ? 22 + rand() * 14 : 25 + rand() * 13;
      const lig = rustic ? 55 + (rand() - 0.5) * 16 : 66 + (rand() - 0.5) * 12;
      ctx.fillStyle = `hsl(${hue.toFixed(1)}, ${sat.toFixed(1)}%, ${lig.toFixed(1)}%)`;
      ctx.fillRect(x + pad, y + pad, bw - pad * 2, rowH - pad * 2);

      // Subtle fossiliferous limestone grain speckle
      ctx.fillStyle = `rgba(92, 74, 50, ${(0.045 + rand() * 0.06).toFixed(3)})`;
      for (let s = 0; s < 3; s++) {
        ctx.fillRect(
          x + pad + rand() * Math.max(2, bw - 6),
          y + pad + rand() * Math.max(2, rowH - 4),
          3 + rand() * 6,
          2
        );
      }

      if (bumpCtx) {
        const bVal = Math.round(165 + (rand() - 0.5) * 55);
        bumpCtx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
        bumpCtx.fillRect(x + pad, y + pad, bw - pad * 2, rowH - pad * 2);
      }
      if (roughCtx) {
        const rVal = Math.round(220 + (rand() - 0.5) * 26);
        roughCtx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
        roughCtx.fillRect(x + pad, y + pad, bw - pad * 2, rowH - pad * 2);
      }
      x += bw;
    }
  }
}

export function createCotswoldStoneTexture(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const [c, ctx] = makeCanvas(512, 512);
  const [bc, bctx] = makeCanvas(512, 512);
  drawCotswoldAshlar(ctx, bctx, null, 512, 512, 24, 1798, false);
  return {
    map: finalizeTexture(c, 1, 1, true),
    bumpMap: finalizeTexture(bc, 1, 1, false),
  };
}

export type FacadeStyle = 'mill' | 'mill_brick' | 'house' | 'brick_cottage' | 'outbuilding';

function drawRedBrickMasonry(
  ctx: CanvasRenderingContext2D,
  bumpCtx: CanvasRenderingContext2D | null,
  roughCtx: CanvasRenderingContext2D | null,
  w: number,
  h: number,
  rows: number,
  seed: number,
  brickW?: number
): void {
  const rand = seededRand(seed);

  // Lime mortar base
  ctx.fillStyle = '#b9afa0';
  ctx.fillRect(0, 0, w, h);
  if (bumpCtx) {
    bumpCtx.fillStyle = '#484848';
    bumpCtx.fillRect(0, 0, w, h);
  }
  if (roughCtx) {
    roughCtx.fillStyle = '#ebebeb';
    roughCtx.fillRect(0, 0, w, h);
  }

  const rowH = h / rows;
  const bw = brickW ?? Math.max(12, rowH * 2.125);
  const pad = Math.min(1.5, Math.max(0.75, rowH * 0.095));

  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    let x = (r % 2) * -(bw * 0.5);
    while (x < w) {
      const curW = bw + (rand() - 0.5) * (bw * 0.12);
      const hue = 11 + (rand() - 0.5) * 9;
      const sat = 42 + (rand() - 0.5) * 16;
      const lig = 35 + (rand() - 0.5) * 13;
      ctx.fillStyle = `hsl(${hue.toFixed(1)}, ${sat.toFixed(1)}%, ${lig.toFixed(1)}%)`;
      ctx.fillRect(x + pad, y + pad, curW - pad * 2, rowH - pad * 2);

      // Subtle weathered soot fleck
      if (rand() > 0.55) {
        ctx.fillStyle = `rgba(38, 26, 22, ${(0.08 + rand() * 0.14).toFixed(2)})`;
        ctx.fillRect(x + pad + 0.5, y + pad + 0.5, curW - pad * 2 - 1, rowH - pad * 2 - 1);
      }

      if (bumpCtx) {
        const bv = Math.round(165 + (rand() - 0.5) * 45);
        bumpCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
        bumpCtx.fillRect(x + pad, y + pad, curW - pad * 2, rowH - pad * 2);
      }

      if (roughCtx) {
        const rv = Math.round(210 + (rand() - 0.5) * 32);
        roughCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
        roughCtx.fillRect(x + pad, y + pad, curW - pad * 2, rowH - pad * 2);
      }
      x += curW;
    }
  }
}

export interface FacadeTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  christmasEmissiveMap: THREE.CanvasTexture;
  occupancyMap: THREE.CanvasTexture;
}

const facadeCache = new Map<string, FacadeTextureSet>();

export function createMillFacadeTextures(
  storeys: number,
  bays: number,
  style: FacadeStyle,
  skipWindows?: [number, number][]
): FacadeTextureSet {
  const safeStoreys = Math.max(1, Math.min(6, storeys));
  const safeBays = Math.max(1, Math.min(18, bays));
  const skipKey =
    skipWindows && skipWindows.length > 0
      ? ':' + skipWindows.map(([s, b]) => `${s}-${b}`).join(',')
      : '';
  const key = `${style}:${safeStoreys}:${safeBays}${skipKey}`;
  const cached = facadeCache.get(key);
  if (cached) return cached;
  const skipSet = skipWindows ? new Set(skipWindows.map(([s, b]) => `${s}:${b}`)) : null;

  const isBrick = style === 'mill_brick' || style === 'brick_cottage';
  const isMill = style === 'mill' || style === 'mill_brick';
  const useLightFrames = isMill || style === 'brick_cottage';

  const w = Math.min(1024, Math.max(256, safeBays * 64));
  const h = Math.min(1024, Math.max(256, safeStoreys * 112));

  const [c, ctx] = makeCanvas(w, h);
  const [bc, bctx] = makeCanvas(w, h);
  const [rc, rctx] = makeCanvas(w, h);
  const [ec, ectx] = makeCanvas(w, h);
  const [xec, xectx] = makeCanvas(w, h);
  const [oc, octx] = makeCanvas(w, h);

  if (isBrick) {
    drawRedBrickMasonry(ctx, bctx, rctx, w, h, safeStoreys * 11, 1856 + safeBays * 17 + safeStoreys);
  } else {
    drawCotswoldAshlar(ctx, bctx, rctx, w, h, safeStoreys * 9, 1818 + safeBays * 13 + safeStoreys, false);
  }

  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);
  xectx.fillStyle = '#000000';
  xectx.fillRect(0, 0, w, h);
  octx.fillStyle = '#000000';
  octx.fillRect(0, 0, w, h);

  // Subtle dressed corner quoins on left/right facade edges for historic stone buildings
  if (style !== 'outbuilding' && !isBrick && w >= 256) {
    const quoinRows = safeStoreys * 4;
    const qh = h / quoinRows;
    for (let q = 0; q < quoinRows; q++) {
      const qw = q % 2 === 0 ? 13 : 8;
      const qy = q * qh;
      ctx.fillStyle = 'rgba(218, 205, 178, 0.36)';
      ctx.fillRect(0, qy + 1, qw, qh - 2);
      ctx.fillRect(w - qw, qy + 1, qw, qh - 2);
      bctx.fillStyle = '#cfcfcf';
      bctx.fillRect(0, qy + 1, qw, qh - 2);
      bctx.fillRect(w - qw, qy + 1, qw, qh - 2);
    }
  }

  // Mossy damp patina gradient at lower plinth
  const grad = ctx.createLinearGradient(0, h - (h / safeStoreys) * 0.55, 0, h);
  grad.addColorStop(0, 'rgba(65, 68, 44, 0)');
  grad.addColorStop(1, 'rgba(56, 58, 38, 0.28)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, h - (h / safeStoreys) * 0.55, w, (h / safeStoreys) * 0.55);

  if (style === 'outbuilding') {
    const out: FacadeTextureSet = {
      map: finalizeTexture(c, 1, 1, true),
      bumpMap: finalizeTexture(bc, 1, 1, false),
      roughnessMap: finalizeTexture(rc, 1, 1, false),
      emissiveMap: finalizeTexture(ec, 1, 1, true),
      christmasEmissiveMap: finalizeTexture(xec, 1, 1, true),
      occupancyMap: finalizeTexture(oc, 1, 1, false, true),
    };
    facadeCache.set(key, out);
    return out;
  }

  const rand = seededRand(safeBays * 97 + safeStoreys * 31);
  const floorH = h / safeStoreys;
  const bayW = w / safeBays;

  // Horizontal dressed stone stringcourses between storeys
  for (let s = 1; s < safeStoreys; s++) {
    const sy = h - s * floorH;
    if (isBrick) {
      ctx.fillStyle = 'rgba(210, 200, 180, 0.35)';
      ctx.fillRect(0, sy - 1, w, 2);
    } else {
      ctx.fillStyle = 'rgba(222, 210, 185, 0.6)';
      ctx.fillRect(0, sy - 2, w, 4);
      ctx.fillStyle = 'rgba(40, 35, 25, 0.22)';
      ctx.fillRect(0, sy + 2, w, 2);
      bctx.fillStyle = '#e0e0e0';
      bctx.fillRect(0, sy - 2, w, 4);
    }
  }

  // Regimented Georgian / industrial multi-pane windows
  for (let s = 0; s < safeStoreys; s++) {
    const floorTop = h - (s + 1) * floorH;
    const isTop = s === safeStoreys - 1;
    const winW = isMill ? bayW * 0.54 : bayW * 0.44;
    const winH = floorH * (isMill ? (isTop ? 0.52 : 0.60) : 0.52);

    for (let b = 0; b < safeBays; b++) {
      if (skipSet?.has(`${s}:${b}`)) continue;
      const cx = (b + 0.5) * bayW;
      const wx = cx - winW * 0.5;
      const wy = floorTop + floorH * (isMill ? 0.22 : 0.26);

      const isDoor =
        (style === 'house' || style === 'brick_cottage') &&
        s === 0 &&
        b === Math.floor(safeBays / 2) &&
        safeBays >= 3;
      if (isDoor) {
        const dw = winW * 0.92;
        const dh = floorH * 0.72;
        const dx = cx - dw * 0.5;
        const dy = h - dh;
        ctx.fillStyle = '#cfc3aa';
        ctx.fillRect(dx - 3, dy - 4, dw + 6, dh + 4);
        ctx.fillStyle = '#28362d';
        ctx.fillRect(dx, dy, dw, dh);
        bctx.fillStyle = '#282828';
        bctx.fillRect(dx, dy, dw, dh);
        rctx.fillStyle = '#787878';
        rctx.fillRect(dx, dy, dw, dh);
        continue;
      }

      // Dressed Cotswold stone lintel & projecting sill
      ctx.fillStyle = '#dad0b8';
      ctx.fillRect(wx - 3, wy - 5, winW + 6, 5);
      ctx.fillRect(wx - 3, wy + winH, winW + 6, 4);
      bctx.fillStyle = '#eeeeee';
      bctx.fillRect(wx - 3, wy - 5, winW + 6, 5);
      bctx.fillRect(wx - 3, wy + winH, winW + 6, 4);

      // Recessed window reveal shadow
      ctx.fillStyle = 'rgba(22, 20, 16, 0.45)';
      ctx.fillRect(wx - 1, wy, winW + 2, 4);
      ctx.fillRect(wx - 1, wy, 3, winH);

      // Painted timber window frame (crisp cream/off-white on historic mill & red-brick north wing, slate-green on cottages)
      ctx.fillStyle = useLightFrames ? '#eae4d7' : '#2c3330';
      ctx.fillRect(wx, wy, winW, winH);
      bctx.fillStyle = '#242424';
      bctx.fillRect(wx, wy, winW, winH);
      rctx.fillStyle = '#8c8c8c';
      rctx.fillRect(wx, wy, winW, winH);

      // Glossy glass interior with subtle depth & sky reflection
      const inset = Math.max(2, winW * 0.08);
      const glassGrad = ctx.createLinearGradient(wx, wy, wx, wy + winH);
      glassGrad.addColorStop(0, '#445a6b');
      glassGrad.addColorStop(0.5, '#263440');
      glassGrad.addColorStop(1, '#1a232b');
      ctx.fillStyle = glassGrad;
      ctx.fillRect(wx + inset, wy + inset, winW - inset * 2, winH - inset * 2);

      // Subtle warm room depth behind select panes
      if (rand() > 0.55) {
        ctx.fillStyle = 'rgba(185, 145, 92, 0.14)';
        ctx.fillRect(wx + inset, wy + winH * 0.45, winW - inset * 2, winH * 0.45);
      }

      // Low roughness on glass so IBL reflects sky highlights!
      rctx.fillStyle = '#202020';
      rctx.fillRect(wx + inset, wy + inset, winW - inset * 2, winH - inset * 2);

      // Warm interior dusk glow & per-window diurnal occupancy threshold
      const litRoll = rand();
      const warmth = litRoll > 0.55 ? 'rgba(255, 208, 130, 0.96)' : 'rgba(242, 178, 92, 0.72)';
      ectx.fillStyle = warmth;
      ectx.fillRect(wx + inset, wy + inset, winW - inset * 2, winH - inset * 2);

      let occVal = 0.97;
      if (litRoll < 0.13) {
        occVal = 0.06 + (litRoll / 0.13) * 0.10;
      } else if (litRoll < 0.48) {
        occVal = 0.17 + ((litRoll - 0.13) / 0.35) * 0.35;
      } else if (litRoll < 0.92) {
        occVal = 0.53 + ((litRoll - 0.48) / 0.44) * 0.37;
      }
      const occByte = Math.round(occVal * 255);
      octx.fillStyle = `rgb(${occByte}, ${occByte}, ${occByte})`;
      octx.fillRect(wx - 2, wy - 2, winW + 4, winH + 4);

      // Festive Christmas coloured windows (mixing rich jewel tones with warm golden glow)
      const xRoll = rand();
      if (litRoll > 0.22 || xRoll > 0.62) {
        let xCol = 'rgba(255, 198, 92, 0.96)';
        let xInner = 'rgba(255, 232, 165, 0.45)';
        if (xRoll < 0.16) {
          xCol = 'rgba(255, 42, 52, 0.98)';
          xInner = 'rgba(255, 135, 130, 0.45)';
        } else if (xRoll < 0.31) {
          xCol = 'rgba(28, 224, 88, 0.96)';
          xInner = 'rgba(130, 255, 165, 0.42)';
        } else if (xRoll < 0.44) {
          xCol = 'rgba(44, 138, 255, 0.96)';
          xInner = 'rgba(145, 205, 255, 0.45)';
        } else if (xRoll < 0.54) {
          xCol = 'rgba(236, 54, 206, 0.95)';
          xInner = 'rgba(255, 155, 238, 0.42)';
        }
        xectx.fillStyle = xCol;
        xectx.fillRect(wx + inset, wy + inset, winW - inset * 2, winH - inset * 2);
        xectx.fillStyle = xInner;
        xectx.fillRect(
          wx + inset * 1.8,
          wy + inset * 1.8,
          Math.max(2, winW - inset * 3.6),
          Math.max(2, winH - inset * 3.6)
        );
      }

      // Glazing bars (mullions & transoms)
      const cols = isMill ? 3 : 2;
      const panesY = isMill ? 3 : 2;
      ctx.fillStyle = useLightFrames ? '#e2dccd' : '#3b423f';
      rctx.fillStyle = '#8c8c8c';
      ectx.fillStyle = 'rgba(0, 0, 0, 0.72)';
      xectx.fillStyle = 'rgba(0, 0, 0, 0.72)';
      for (let cIdx = 1; cIdx < cols; cIdx++) {
        const mx = wx + (winW * cIdx) / cols;
        ctx.fillRect(mx - 0.8, wy, 1.6, winH);
        rctx.fillRect(mx - 0.8, wy, 1.6, winH);
        ectx.fillRect(mx - 0.8, wy, 1.6, winH);
        xectx.fillRect(mx - 0.8, wy, 1.6, winH);
      }
      for (let pIdx = 1; pIdx < panesY; pIdx++) {
        const my = wy + (winH * pIdx) / panesY;
        ctx.fillRect(wx, my - 0.8, winW, 1.6);
        rctx.fillRect(wx, my - 0.8, winW, 1.6);
        ectx.fillRect(wx, my - 0.8, winW, 1.6);
        xectx.fillRect(wx, my - 0.8, winW, 1.6);
      }
    }
  }

  const out: FacadeTextureSet = {
    map: finalizeTexture(c, 1, 1, true),
    bumpMap: finalizeTexture(bc, 1, 1, false),
    roughnessMap: finalizeTexture(rc, 1, 1, false),
    emissiveMap: finalizeTexture(ec, 1, 1, true),
    christmasEmissiveMap: finalizeTexture(xec, 1, 1, true),
    occupancyMap: finalizeTexture(oc, 1, 1, false, true),
  };
  facadeCache.set(key, out);
  return out;
}

export function createSlateRoofTexture(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const [c, ctx] = makeCanvas(512, 512);
  const [bc, bctx] = makeCanvas(512, 512);
  const [rc, rctx] = makeCanvas(512, 512);
  const rand = seededRand(1855);

  ctx.fillStyle = '#504e48';
  ctx.fillRect(0, 0, 512, 512);
  bctx.fillStyle = '#505050';
  bctx.fillRect(0, 0, 512, 512);
  rctx.fillStyle = '#c4c4c4';
  rctx.fillRect(0, 0, 512, 512);

  const courses = 28;
  const rowH = 512 / courses;
  for (let r = 0; r < courses; r++) {
    const y = r * rowH;
    let x = (r % 2) * -14;
    while (x < 512) {
      const tw = 18 + rand() * 14;
      const lig = 31 + (rand() - 0.5) * 12;
      const mossy = rand() > 0.72;
      const hue = mossy ? 68 : 34;
      const sat = mossy ? 16 : 9;
      ctx.fillStyle = `hsl(${hue}, ${sat}%, ${lig.toFixed(1)}%)`;
      ctx.fillRect(x + 1, y + 1, tw - 1.5, rowH - 1.5);

      ctx.fillStyle = 'rgba(18, 18, 16, 0.42)';
      ctx.fillRect(x, y + rowH - 2, tw, 2);

      const bv = Math.round(135 + (rand() - 0.5) * 45);
      bctx.fillStyle = `rgb(${bv},${bv},${bv})`;
      bctx.fillRect(x + 1, y + 1, tw - 1.5, rowH - 2);

      const rv = Math.round(155 + rand() * 65);
      rctx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rctx.fillRect(x + 1, y + 1, tw - 1.5, rowH - 1.5);
      x += tw;
    }
  }

  return {
    map: finalizeTexture(c, 3, 2, true),
    bumpMap: finalizeTexture(bc, 3, 2, false),
    roughnessMap: finalizeTexture(rc, 3, 2, false),
  };
}

export function createDryStoneWallTexture(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const [c, ctx] = makeCanvas(512, 256);
  const [bc, bctx] = makeCanvas(512, 256);
  drawCotswoldAshlar(ctx, bctx, null, 512, 256, 10, 2024, true);
  return {
    map: finalizeTexture(c, 3, 1, true),
    bumpMap: finalizeTexture(bc, 3, 1, false),
  };
}

export function createTennisCourtTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 1024);
  ctx.fillStyle = '#4c6548';
  ctx.fillRect(0, 0, 512, 1024);
  const padX = 56;
  const padY = 84;
  const cw = 512 - padX * 2;
  const ch = 1024 - padY * 2;
  ctx.fillStyle = '#2d573d';
  ctx.fillRect(padX, padY, cw, ch);

  ctx.strokeStyle = 'rgba(244, 246, 240, 0.9)';
  ctx.lineWidth = 5;
  ctx.strokeRect(padX, padY, cw, ch);

  const singlesInset = cw * 0.125;
  ctx.beginPath();
  ctx.moveTo(padX + singlesInset, padY);
  ctx.lineTo(padX + singlesInset, padY + ch);
  ctx.moveTo(padX + cw - singlesInset, padY);
  ctx.lineTo(padX + cw - singlesInset, padY + ch);
  const servY1 = padY + ch * 0.24;
  const servY2 = padY + ch * 0.76;
  ctx.moveTo(padX + singlesInset, servY1);
  ctx.lineTo(padX + cw - singlesInset, servY1);
  ctx.moveTo(padX + singlesInset, servY2);
  ctx.lineTo(padX + cw - singlesInset, servY2);
  ctx.moveTo(256, servY1);
  ctx.lineTo(256, servY2);
  ctx.moveTo(padX - 10, 512);
  ctx.lineTo(padX + cw + 10, 512);
  ctx.stroke();

  return finalizeTexture(c, 1, 1, true);
}

export function createRedBrickTexture(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const [c, ctx] = makeCanvas(512, 512);
  const [bc, bctx] = makeCanvas(512, 512);
  const [rc, rctx] = makeCanvas(512, 512);
  drawRedBrickMasonry(ctx, bctx, rctx, 512, 512, 32, 1856, 34);

  return {
    map: finalizeTexture(c, 2, 4, true),
    bumpMap: finalizeTexture(bc, 2, 4, false),
    roughnessMap: finalizeTexture(rc, 2, 4, false),
  };
}

export function createGroundDetailMaps(): {
  colorMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
} {
  const size = 512;
  const [c, ctx] = makeCanvas(size, size);
  const [nc, nctx] = makeCanvas(size, size);
  const rand = seededRand(909);

  // Height field for tangent-space grass/earth/gravel micro-relief
  const hField = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2;
      const v = (y / size) * Math.PI * 2;
      const macro =
        Math.sin(u * 4 + v * 3) * 0.25 +
        Math.cos(u * 7 - v * 5) * 0.2 +
        Math.sin(u * 13 + v * 11) * 0.15;
      hField[y * size + x] = 0.5 + macro * 0.35 + (rand() - 0.5) * 0.35;
    }
  }

  // Neutral-bright base for multiplicative splatting
  ctx.fillStyle = 'rgb(212, 216, 206)';
  ctx.fillRect(0, 0, size, size);

  // Draw crisp organic grass-blade flecks & soil/grit grains (wrapped seamlessly)
  for (let i = 0; i < 11000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const ang = rand() * Math.PI * 2;
    const len = 3 + rand() * 6.5;
    const dx = Math.cos(ang) * len;
    const dy = Math.sin(ang) * len;
    const dark = rand() > 0.45;
    ctx.strokeStyle = dark
      ? `rgba(115, 132, 96, ${(0.18 + rand() * 0.24).toFixed(2)})`
      : `rgba(248, 252, 232, ${(0.16 + rand() * 0.22).toFixed(2)})`;
    ctx.lineWidth = 0.9 + rand() * 0.9;

    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        if (x + ox < -10 || x + ox > size + 10 || y + oy < -10 || y + oy > size + 10) continue;
        ctx.beginPath();
        ctx.moveTo(x + ox, y + oy);
        ctx.lineTo(x + ox + dx, y + oy + dy);
        ctx.stroke();
      }
    }

    // Imprint blade ridge into height field
    const ix = Math.floor(x) % size;
    const iy = Math.floor(y) % size;
    hField[iy * size + ix] += dark ? -0.25 : 0.35;
  }

  // Sobel tangent-space normal map from hField
  const nImg = nctx.createImageData(size, size);
  const strength = 2.6;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dX = (hField[y * size + xp] - hField[y * size + xm]) * strength;
      const dY = (hField[yp * size + x] - hField[ym * size + x]) * strength;
      let nx = -dX;
      let ny = -dY;
      let nz = 1.0;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l;
      ny /= l;
      nz /= l;
      const idx = (y * size + x) * 4;
      nImg.data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;
    }
  }
  nctx.putImageData(nImg, 0, 0);

  return {
    colorMap: finalizeTexture(c, 1, 1, true),
    normalMap: finalizeTexture(nc, 60, 66, false),
  };
}

export function createSoftGlowTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  g.addColorStop(0.32, 'rgba(255, 252, 245, 0.55)');
  g.addColorStop(0.68, 'rgba(245, 248, 255, 0.14)');
  g.addColorStop(1.0, 'rgba(245, 248, 255, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createAsphaltRoadTexture(): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const w = 256;
  const h = 512;
  const [c, ctx] = makeCanvas(w, h);
  const [rc, rctx] = makeCanvas(w, h);
  const rand = seededRand(4646);

  // Dark weathered Cotswold tarmac base
  ctx.fillStyle = '#2d3137';
  ctx.fillRect(0, 0, w, h);
  rctx.fillStyle = '#d4d4d4';
  rctx.fillRect(0, 0, w, h);

  // Subtle gravel/verge edges along outer margins
  ctx.fillStyle = '#3c4039';
  ctx.fillRect(0, 0, 14, h);
  ctx.fillRect(w - 14, 0, 14, h);
  rctx.fillStyle = '#ebebeb';
  rctx.fillRect(0, 0, 14, h);
  rctx.fillRect(w - 14, 0, 14, h);

  // Polished darker tyre tracks along both lanes
  for (const laneX of [w * 0.27, w * 0.41, w * 0.59, w * 0.73]) {
    const grad = ctx.createLinearGradient(laneX - 14, 0, laneX + 14, 0);
    grad.addColorStop(0, 'rgba(22, 25, 30, 0)');
    grad.addColorStop(0.5, 'rgba(20, 22, 27, 0.34)');
    grad.addColorStop(1, 'rgba(22, 25, 30, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(laneX - 14, 0, 28, h);

    rctx.fillStyle = 'rgba(182, 182, 182, 0.55)';
    rctx.fillRect(laneX - 9, 0, 18, h);
  }

  // Asphalt aggregate speckle
  for (let i = 0; i < 4200; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const v = rand() > 0.5 ? Math.round(58 + rand() * 34) : Math.round(28 + rand() * 18);
    ctx.fillStyle = `rgba(${v}, ${v + 1}, ${v + 4}, ${(0.18 + rand() * 0.25).toFixed(2)})`;
    ctx.fillRect(x, y, 1.5, 1.5);
  }

  // Subtle solid edge markings
  ctx.fillStyle = 'rgba(224, 224, 216, 0.52)';
  ctx.fillRect(19, 0, 4, h);
  ctx.fillRect(w - 23, 0, 4, h);

  // UK dashed white centre line (repeated cleanly in V)
  ctx.fillStyle = 'rgba(235, 235, 228, 0.78)';
  const dashCount = 4;
  const dashStep = h / dashCount;
  for (let d = 0; d < dashCount; d++) {
    ctx.fillRect(w * 0.5 - 3, d * dashStep + 22, 6, dashStep * 0.5);
  }

  const map = finalizeTexture(c, 1, 1, true);
  map.wrapS = THREE.ClampToEdgeWrapping;
  const roughnessMap = finalizeTexture(rc, 1, 1, false);
  roughnessMap.wrapS = THREE.ClampToEdgeWrapping;
  return { map, roughnessMap };
}
