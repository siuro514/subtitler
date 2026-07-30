/**
 * RGBA -> I420 conversion using the BT.709 matrix, limited range.
 *
 * Why this exists: handing a canvas to `new VideoFrame(...)` produces a frame
 * tagged as sRGB, and Chrome's encoder then converts it with the **BT.601**
 * matrix and writes `smpte170m` into the SPS VUI. For HD sources (which are
 * BT.709) that mis-tags the output — players that trust the tag show slightly
 * off colours, and players that assume HD == BT.709 show a clearly visible
 * shift. Converting here lets us build the frame from a buffer and state the
 * colour space explicitly instead.
 *
 * Coefficients are 16.16 fixed point, derived from BT.709 luma weights
 * (0.2126 / 0.7152 / 0.0722) scaled to limited range (219/255 for luma,
 * 224/255 for chroma). Each row sums to ~0 for chroma and ~219/255 for luma, so
 * results land inside [16,235] for Y and [16,240] for U/V without clamping.
 */

// Y = 16 + (0.2126 R + 0.7152 G + 0.0722 B) * 219/255
const YR = 11969
const YG = 40254
const YB = 4064
// U = 128 + (B - Y') * (224/255) / 1.8556
const UR = -6596
const UG = -22192
const UB = 28784
// V = 128 + (R - Y') * (224/255) / 1.5748
const VR = 28784
const VG = -26146
const VB = -2640

/** Rounding offsets: 0.5 in 16.16, and in 18.14 for the 2x2-averaged chroma. */
const Y_ROUND = 1 << 15
const C_ROUND = 1 << 17

/**
 * Writes `width * height * 1.5` bytes into `out` as I420 (Y plane, then U, then
 * V). Both dimensions must be even. Walks the image in 2x2 blocks so the four
 * luma samples and the one chroma pair share a single pass over `rgba`.
 */
export function rgbaToI420Bt709(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  out: Uint8Array,
): void {
  const cw = width >> 1
  const ch = height >> 1
  const uOff = width * height
  const vOff = uOff + cw * ch

  for (let cy = 0; cy < ch; cy++) {
    const y0 = cy * 2
    const rowTop = y0 * width
    const rowBottom = rowTop + width
    for (let cx = 0; cx < cw; cx++) {
      const x0 = cx * 2
      const iTL = (rowTop + x0) << 2
      const iTR = iTL + 4
      const iBL = (rowBottom + x0) << 2
      const iBR = iBL + 4

      const rTL = rgba[iTL], gTL = rgba[iTL + 1], bTL = rgba[iTL + 2]
      const rTR = rgba[iTR], gTR = rgba[iTR + 1], bTR = rgba[iTR + 2]
      const rBL = rgba[iBL], gBL = rgba[iBL + 1], bBL = rgba[iBL + 2]
      const rBR = rgba[iBR], gBR = rgba[iBR + 1], bBR = rgba[iBR + 2]

      out[rowTop + x0] = 16 + ((YR * rTL + YG * gTL + YB * bTL + Y_ROUND) >> 16)
      out[rowTop + x0 + 1] = 16 + ((YR * rTR + YG * gTR + YB * bTR + Y_ROUND) >> 16)
      out[rowBottom + x0] = 16 + ((YR * rBL + YG * gBL + YB * bBL + Y_ROUND) >> 16)
      out[rowBottom + x0 + 1] = 16 + ((YR * rBR + YG * gBR + YB * bBR + Y_ROUND) >> 16)

      // Box-average the 2x2 block; the extra >>2 is folded into the shift.
      const r = rTL + rTR + rBL + rBR
      const g = gTL + gTR + gBL + gBR
      const b = bTL + bTR + bBL + bBR
      const ci = cy * cw + cx
      out[uOff + ci] = 128 + ((UR * r + UG * g + UB * b + C_ROUND) >> 18)
      out[vOff + ci] = 128 + ((VR * r + VG * g + VB * b + C_ROUND) >> 18)
    }
  }
}

/**
 * Whether a decoded frame should go through {@link rgbaToI420Bt709} rather than
 * being handed to the encoder as a canvas.
 *
 * The check is against the frame's *reported* colour space, which is what
 * `drawImage` used to produce the RGB we're about to convert back — matching it
 * keeps the round-trip self-consistent. It is not a claim about what the source
 * file declared: Chrome currently reports `bt709` for every H.264 frame,
 * including SD sources whose bitstream says `smpte170m`, so in practice this is
 * true for any even-sized input. The guard earns its keep if a browser starts
 * reporting BT.601 properly — then the canvas path takes over and the browser's
 * own matrix choice stays consistent end to end.
 *
 * (For a genuinely BT.601 source both paths land in the same place, ~28 dB,
 * because the mismatch happens in the decoder before we see the pixels. Fixing
 * that would mean parsing the SPS VUI and passing `colorSpace` to the decoder.)
 */
export function shouldUseBt709Path(
  colorSpace: VideoColorSpace | null,
  width: number,
  height: number,
): boolean {
  if (width % 2 !== 0 || height % 2 !== 0) return false
  return colorSpace?.matrix === 'bt709' && colorSpace.fullRange === false
}
