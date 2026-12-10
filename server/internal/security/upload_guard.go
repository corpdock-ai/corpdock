package security

import (
	"bytes"
	"fmt"
	"path/filepath"
	"strings"
)

var blockedUploadExts = map[string]bool{
	".exe": true, ".dll": true, ".msi": true, ".bat": true, ".cmd": true,
	".ps1": true, ".scr": true, ".com": true, ".vbs": true, ".hta": true,
	".pif": true, ".cpl": true, ".jar": true, ".so": true, ".dylib": true,
}

// ValidateUploadedFile rejects native executables by extension and binary magic-byte inspection
// (Windows PE "MZ", Linux ELF "\x7fELF", macOS Mach-O) to protect enterprise upload pipelines.
func ValidateUploadedFile(filename string, raw []byte) error {
	clean := filepath.Base(strings.TrimSpace(filename))
	if clean == "" || clean == "." || clean == ".." {
		return fmt.Errorf("非法文件名")
	}
	ext := strings.ToLower(filepath.Ext(clean))
	if blockedUploadExts[ext] {
		return fmt.Errorf("安全策略拦截：禁止上传可执行或脚本后门文件类型 (%s)", ext)
	}
	if len(raw) >= 4 {
		// Linux ELF
		if bytes.HasPrefix(raw, []byte{0x7f, 'E', 'L', 'F'}) {
			return fmt.Errorf("安全策略拦截：检测到 ELF 二进制可执行文件头（疑似伪装后缀）")
		}
		// macOS Mach-O (32/64-bit & universal fat binaries)
		head4 := raw[:4]
		if bytes.Equal(head4, []byte{0xfe, 0xed, 0xfa, 0xce}) ||
			bytes.Equal(head4, []byte{0xce, 0xfa, 0xed, 0xfe}) ||
			bytes.Equal(head4, []byte{0xfe, 0xed, 0xfa, 0xcf}) ||
			bytes.Equal(head4, []byte{0xcf, 0xfa, 0xed, 0xfe}) ||
			bytes.Equal(head4, []byte{0xca, 0xfe, 0xba, 0xbe}) {
			return fmt.Errorf("安全策略拦截：检测到 Mach-O 二进制可执行文件头（疑似伪装后缀）")
		}
	}
	if len(raw) >= 4 && bytes.HasPrefix(raw, []byte{'M', 'Z', 0x90, 0x00}) {
		return fmt.Errorf("安全策略拦截：检测到 Windows DOS/PE 二进制可执行文件头（疑似伪装后缀）")
	}
	if len(raw) >= 64 && raw[0] == 'M' && raw[1] == 'Z' {
		// Windows PE header ("MZ" + PE\0\0 signature pointer at offset 0x3C)
		peOff := int(raw[0x3c]) | int(raw[0x3d])<<8 | int(raw[0x3e])<<16 | int(raw[0x3f])<<24
		if peOff > 0 && peOff+4 <= len(raw) && bytes.Equal(raw[peOff:peOff+4], []byte{'P', 'E', 0, 0}) {
			return fmt.Errorf("安全策略拦截：检测到 Windows PE 可执行文件头（疑似伪装后缀）")
		}
	}
	if ext == ".pdf" && len(raw) > 0 {
		probe := raw
		if len(probe) > 1024 {
			probe = probe[:1024]
		}
		if !bytes.Contains(probe, []byte("%PDF-")) {
			return fmt.Errorf("安全策略拦截：.pdf 文件缺少合法 %%PDF- 文件头（疑似伪装或损坏文件）")
		}
	}
	return nil
}
