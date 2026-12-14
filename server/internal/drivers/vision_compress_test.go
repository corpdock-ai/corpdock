package drivers

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"testing"
)

func TestCompressImageForVision_ShrinksLargePNG(t *testing.T) {
	// Create a synthetic 1800x1200 photo-like PNG with varied gradients & textures (>300 KB)
	img := image.NewRGBA(image.Rect(0, 0, 1800, 1200))
	var seed uint32 = 0x12345678
	nextByte := func() uint8 {
		seed ^= seed << 13
		seed ^= seed >> 17
		seed ^= seed << 5
		return uint8(seed)
	}
	for y := 0; y < 1200; y++ {
		for x := 0; x < 1800; x++ {
			img.SetRGBA(x, y, color.RGBA{
				R: nextByte(),
				G: nextByte(),
				B: nextByte(),
				A: 255,
			})
		}
	}
	var rawBuf bytes.Buffer
	if err := png.Encode(&rawBuf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}
	raw := rawBuf.Bytes()
	if len(raw) < 300*1024 {
		t.Fatalf("expected large synthetic PNG >300KB, got %d bytes", len(raw))
	}

	out, mime := CompressImageForVision(raw, "image/png")
	if mime != "image/jpeg" {
		t.Fatalf("expected image/jpeg output, got %s", mime)
	}
	if len(out) >= len(raw)/3 {
		t.Fatalf("expected compressed JPEG << raw (got %d bytes vs raw %d bytes)", len(out), len(raw))
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(out))
	if err != nil {
		t.Fatalf("decode compressed jpeg: %v", err)
	}
	if cfg.Width > visionMaxDimension || cfg.Height > visionMaxDimension {
		t.Fatalf("expected longest edge <= %d, got %dx%d", visionMaxDimension, cfg.Width, cfg.Height)
	}
}

func TestCompressImageForVision_KeepsTinyImageUntouched(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 64, 64))
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	raw := buf.Bytes()

	out, mime := CompressImageForVision(raw, "image/png")
	if mime != "image/png" || len(out) != len(raw) {
		t.Fatalf("expected tiny 64x64 PNG untouched, got mime=%s len=%d (raw=%d)", mime, len(out), len(raw))
	}
}
