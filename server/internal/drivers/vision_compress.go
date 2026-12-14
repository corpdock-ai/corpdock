package drivers

import (
	"bytes"
	"image"
	"image/color"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"math"
	"strings"
)

const (
	visionMaxDimension   = 1024
	visionTargetMaxBytes = 180 * 1024 // ~180 KB keeps base64 payload <250 KB so OpenAI-compat relays respond fast
)

// CompressImageForVision shrinks oversized PNG/JPEG/GIF screenshots into a crisp JPEG
// (<= 1024px longest edge, targeting <= 180 KB) using Go stdlib only.
// Small already-compact images are returned untouched.
func CompressImageForVision(raw []byte, mimeType string) ([]byte, string) {
	if len(raw) == 0 {
		return raw, mimeType
	}
	// Already small enough and standard format: avoid unnecessary re-encoding
	if len(raw) <= visionTargetMaxBytes && (mimeType == "image/jpeg" || mimeType == "image/png" || mimeType == "image/webp") {
		cfg, _, err := image.DecodeConfig(bytes.NewReader(raw))
		if err == nil && cfg.Width <= visionMaxDimension && cfg.Height <= visionMaxDimension {
			return raw, mimeType
		}
	}

	src, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		// Unsupported format (e.g., WebP without decoder): return original safely
		return raw, mimeType
	}

	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	if w <= 0 || h <= 0 {
		return raw, mimeType
	}

	// Pass 1: scale longest edge to <= 1024px, JPEG quality 80
	out := encodeFlattenedJPEG(scaleBilinear(src, visionMaxDimension), 80)
	if len(out) > visionTargetMaxBytes {
		// Pass 2: tighter 840px @ quality 74
		out2 := encodeFlattenedJPEG(scaleBilinear(src, 840), 74)
		if len(out2) > 0 && len(out2) < len(out) {
			out = out2
		}
	}
	if len(out) > visionTargetMaxBytes {
		// Pass 3: compact 720px @ quality 68
		out3 := encodeFlattenedJPEG(scaleBilinear(src, 720), 68)
		if len(out3) > 0 && len(out3) < len(out) {
			out = out3
		}
	}
	if len(out) == 0 || (len(out) >= len(raw) && w <= visionMaxDimension && h <= visionMaxDimension) {
		return raw, mimeType
	}
	return out, "image/jpeg"
}

func scaleBilinear(src image.Image, maxDim int) *image.RGBA {
	b := src.Bounds()
	sw, sh := b.Dx(), b.Dy()
	tw, th := sw, sh
	if sw > maxDim || sh > maxDim {
		if sw >= sh {
			tw = maxDim
			th = int(math.Round(float64(sh) * float64(maxDim) / float64(sw)))
		} else {
			th = maxDim
			tw = int(math.Round(float64(sw) * float64(maxDim) / float64(sh)))
		}
	}
	if tw < 1 {
		tw = 1
	}
	if th < 1 {
		th = 1
	}

	dst := image.NewRGBA(image.Rect(0, 0, tw, th))
	// Fast direct flatten onto white background when dimensions match
	if tw == sw && th == sh {
		for y := 0; y < th; y++ {
			for x := 0; x < tw; x++ {
				dst.SetRGBA(x, y, flattenOverWhite(src.At(b.Min.X+x, b.Min.Y+y)))
			}
		}
		return dst
	}

	xRatio := float64(sw-1) / float64(max(1, tw-1))
	yRatio := float64(sh-1) / float64(max(1, th-1))
	for y := 0; y < th; y++ {
		sy := float64(y) * yRatio
		y0 := int(sy)
		y1 := min(y0+1, sh-1)
		wy := sy - float64(y0)
		for x := 0; x < tw; x++ {
			sx := float64(x) * xRatio
			x0 := int(sx)
			x1 := min(x0+1, sw-1)
			wx := sx - float64(x0)

			c00 := flattenOverWhite(src.At(b.Min.X+x0, b.Min.Y+y0))
			c10 := flattenOverWhite(src.At(b.Min.X+x1, b.Min.Y+y0))
			c01 := flattenOverWhite(src.At(b.Min.X+x0, b.Min.Y+y1))
			c11 := flattenOverWhite(src.At(b.Min.X+x1, b.Min.Y+y1))

			lerp := func(v00, v10, v01, v11 uint8) uint8 {
				top := float64(v00)*(1-wx) + float64(v10)*wx
				bot := float64(v01)*(1-wx) + float64(v11)*wx
				v := math.Round(top*(1-wy) + bot*wy)
				if v < 0 {
					return 0
				}
				if v > 255 {
					return 255
				}
				return uint8(v)
			}
			dst.SetRGBA(x, y, color.RGBA{
				R: lerp(c00.R, c10.R, c01.R, c11.R),
				G: lerp(c00.G, c10.G, c01.G, c11.G),
				B: lerp(c00.B, c10.B, c01.B, c11.B),
				A: 255,
			})
		}
	}
	return dst
}

func flattenOverWhite(c color.Color) color.RGBA {
	r, g, b, a := c.RGBA()
	if a == 0xffff {
		return color.RGBA{R: uint8(r >> 8), G: uint8(g >> 8), B: uint8(b >> 8), A: 255}
	}
	if a == 0 {
		return color.RGBA{R: 255, G: 255, B: 255, A: 255}
	}
	// Composite premultiplied RGB over white (0xffff)
	inv := 0xffff - a
	rr := (r + inv) >> 8
	gg := (g + inv) >> 8
	bb := (b + inv) >> 8
	return color.RGBA{R: uint8(min(rr, 255)), G: uint8(min(gg, 255)), B: uint8(min(bb, 255)), A: 255}
}

func encodeFlattenedJPEG(img image.Image, quality int) []byte {
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: quality}); err != nil {
		return nil
	}
	return buf.Bytes()
}

func normalizeVisionMime(mt string) string {
	mt = strings.ToLower(strings.TrimSpace(mt))
	if mt == "" || !strings.HasPrefix(mt, "image/") {
		return "image/png"
	}
	return mt
}
