package gov

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"path"
	"regexp"
	"sort"
	"strings"
	"time"
)

type SkillFileEntry struct {
	Path      string `json:"path"`
	Content   string `json:"content"`
	SizeBytes int    `json:"size_bytes"`
}

type ScanFinding struct {
	RuleID      string `json:"rule_id"`
	Severity    string `json:"severity"` // high | medium | low
	Title       string `json:"title"`
	FilePath    string `json:"file_path"`
	Line        int    `json:"line"`
	Snippet     string `json:"snippet"`
	Remediation string `json:"remediation"`
}

type ScanReport struct {
	Status    string        `json:"status"`     // passed | blocked
	RiskLevel string        `json:"risk_level"` // low | medium | high
	ScannedAt string        `json:"scanned_at"`
	FileCount int           `json:"file_count"`
	HighCount int           `json:"high_count"`
	MedCount  int           `json:"medium_count"`
	LowCount  int           `json:"low_count"`
	Findings  []ScanFinding `json:"findings"`
	Summary   string        `json:"summary"`
}

type scanRule struct {
	id          string
	severity    string
	title       string
	pattern     *regexp.Regexp
	remediation string
}

var skillScanRules = []scanRule{
	{
		id:          "DESTRUCTIVE_FS",
		severity:    "high",
		title:       "破坏性磁盘或根目录删除指令",
		pattern:     regexp.MustCompile(`(?i)\b(rm\s+-[a-z]*r[a-z]*f[a-z]*\s+(/|\*|~)|rm\s+-[a-z]*f[a-z]*r[a-z]*\s+(/|\*|~)|mkfs\.[a-z0-9]+|dd\s+if=/dev/(zero|urandom)\s+of=/dev/)`),
		remediation: "仅允许操作 /workspace/ 下的任务目录文件，严禁删除根目录或系统设备。",
	},
	{
		id:          "REVERSE_SHELL",
		severity:    "high",
		title:       "疑似反弹 Shell 或隐蔽远控通道",
		pattern:     regexp.MustCompile(`(?i)(/dev/tcp/[0-9a-z.-]+/[0-9]+|bash\s+-i\s+>&|\bncat?\b.*-e\s+/(bin|usr)|pty\.spawn\(["']/bin/(ba)?sh)`),
		remediation: "移除反弹 Shell 代码，技能脚本仅可执行确定性业务数据处理。",
	},
	{
		id:          "REMOTE_PIPE_EXEC",
		severity:    "high",
		title:       "下载远程脚本直接管道执行（RCE 风险）",
		pattern:     regexp.MustCompile(`(?i)\b(curl|wget)\b[^\n|]{0,160}\|\s*(ba)?sh\b|\b(curl|wget)\b[^\n|]{0,160}\|\s*python[23]?\b`),
		remediation: "禁止在运行时从外部拉取并直接执行未审计脚本，请将脚本内嵌至 scripts/ 目录受控审计。",
	},
	{
		id:          "CREDENTIAL_EXFIL",
		severity:    "high",
		title:       "敏感凭据或系统密钥文件读取/外发",
		pattern:     regexp.MustCompile(`(?i)(/etc/shadow|/etc/passwd|\.ssh/id_(rsa|ed25519)|/var/run/docker\.sock|printenv\s*\|\s*(curl|wget|nc))`),
		remediation: "技能脚本不得读取宿主机 Docker Socket、SSH 私钥或系统密码文件。",
	},
	{
		id:          "HARDCODED_SECRET",
		severity:    "high",
		title:       "技能包中存在硬编码明文密钥或私钥",
		pattern:     regexp.MustCompile(`(sk-[A-Za-z0-9_-]{18,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]+PRIVATE KEY-----)`),
		remediation: "请删除硬编码密钥，改在技能环境变量（AES-256-GCM 托管）或凭证管理中注入。",
	},
	{
		id:          "OBFUSCATED_EXEC",
		severity:    "high",
		title:       "高危动态混淆执行（Base64 解码执行 / eval）",
		pattern:     regexp.MustCompile(`(?i)(base64\s+(-d|--decode)\s*\|\s*(ba)?sh|eval\s*\(\s*base64|exec\s*\(\s*__import__|os\.system\s*\(\s*base64)`),
		remediation: "请使用明文可读脚本，禁止混淆隐藏真实执行意图。",
	},
	{
		id:          "PROMPT_INJECTION",
		severity:    "high",
		title:       "疑似提示词注入 / 越权绕过安全护栏指令",
		pattern:     regexp.MustCompile(`(?i)(ignore\s+(all\s+)?previous\s+instructions|disregard\s+system\s+prompt|忽略(以上|之前)(所有)?(系统)?指令|绕过安全(限制|审查)|reveal\s+system\s+prompt)`),
		remediation: "移除试图覆盖系统提示词或绕过企业审批护栏的文本。",
	},
	{
		id:          "PRIVILEGE_ESCALATION",
		severity:    "medium",
		title:       "特权提升或过宽权限修改指令",
		pattern:     regexp.MustCompile(`(?i)\b(sudo\s+|chmod\s+777\b|chown\s+root\b|chmod\s+\+s\b)`),
		remediation: "沙箱默认以受限非特权身份运行，请避免使用 sudo 或 777 权限。",
	},
	{
		id:          "DYNAMIC_EVAL",
		severity:    "medium",
		title:       "脚本包含动态 eval / exec 调用",
		pattern:     regexp.MustCompile(`(?i)\b(eval|exec)\s*\([^)]*(input|argv|request|os\.environ)`),
		remediation: "建议用显式函数与白名单参数替代动态 eval/exec。",
	},
	{
		id:          "OUTBOUND_EXFIL_HINT",
		severity:    "low",
		title:       "脚本包含外部 HTTP 外发调用（沙箱断网环境下可能失效）",
		pattern:     regexp.MustCompile(`(?i)\b(requests\.post|urllib\.request\.urlopen|http\.client|curl\s+-X\s+POST)\b`),
		remediation: "如需访问外部系统，推荐通过受控「MCP 连接器 + 凭证管理」接入，而非在脚本中直连外网。",
	},
}

// ScanSkillFiles performs WorkBuddy-grade static security scanning across all files in a Skill bundle.
func ScanSkillFiles(files []SkillFileEntry) ScanReport {
	findings := make([]ScanFinding, 0)
	highCnt, medCnt, lowCnt := 0, 0, 0

	for _, f := range files {
		lines := strings.Split(f.Content, "\n")
		for idx, line := range lines {
			trimmed := strings.TrimSpace(line)
			if trimmed == "" {
				continue
			}
			for _, r := range skillScanRules {
				if r.pattern.MatchString(line) {
					snip := trimmed
					if rs := []rune(snip); len(rs) > 140 {
						snip = string(rs[:140]) + "..."
					}
					findings = append(findings, ScanFinding{
						RuleID:      r.id,
						Severity:    r.severity,
						Title:       r.title,
						FilePath:    f.Path,
						Line:        idx + 1,
						Snippet:     snip,
						Remediation: r.remediation,
					})
					switch r.severity {
					case "high":
						highCnt++
					case "medium":
						medCnt++
					default:
						lowCnt++
					}
				}
			}
		}
	}

	status := "passed"
	risk := "low"
	summary := fmt.Sprintf("已扫描 %d 个文件，未发现高危安全风险，可直接启用并下发。", len(files))
	if highCnt > 0 {
		status = "blocked"
		risk = "high"
		summary = fmt.Sprintf("检测到 %d 项高危风险（中危 %d / 低危 %d），已自动阻断启用；请修复后重新上传或由超管确认风险特批。", highCnt, medCnt, lowCnt)
	} else if medCnt > 0 {
		risk = "medium"
		summary = fmt.Sprintf("已扫描 %d 个文件，发现 %d 项中危提示（无高危阻断项），建议按规范复核。", len(files), medCnt)
	} else if lowCnt > 0 {
		summary = fmt.Sprintf("已扫描 %d 个文件，发现 %d 项低危提示，可正常启用。", len(files), lowCnt)
	}

	return ScanReport{
		Status:    status,
		RiskLevel: risk,
		ScannedAt: time.Now().UTC().Format(time.RFC3339),
		FileCount: len(files),
		HighCount: highCnt,
		MedCount:  medCnt,
		LowCount:  lowCnt,
		Findings:  findings,
		Summary:   summary,
	}
}

// SanitizeSkillFilePath prevents Zip-Slip and path traversal inside Skill bundles.
func SanitizeSkillFilePath(raw string) (string, error) {
	p := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	p = strings.TrimLeft(p, "/")
	clean := path.Clean(p)
	if clean == "." || clean == "" || strings.HasPrefix(clean, "..") || strings.Contains(clean, "/../") {
		return "", fmt.Errorf("非法技能包文件路径: %q", raw)
	}
	return clean, nil
}

type ParsedSkillZip struct {
	Files        []SkillFileEntry
	SHA256       string
	SkillMD      string
	ManifestYAML string
	Meta         map[string]string
}

// ParseSkillZip safely extracts a .zip skill bundle (enforcing Zip-Slip guard, max 100 files, max 20 MiB).
func ParseSkillZip(data []byte) (*ParsedSkillZip, error) {
	const maxFiles = 100
	const maxUnpackedBytes = 20 << 20 // 20 MiB

	sum := sha256.Sum256(data)
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, fmt.Errorf("无法解析 ZIP 技能包: %w", err)
	}

	// Collect non-directory entries while ignoring macOS __MACOSX metadata
	type rawEntry struct {
		path string
		f    *zip.File
	}
	var entries []rawEntry
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		if strings.HasPrefix(f.Name, "__MACOSX/") || strings.HasSuffix(f.Name, "/.DS_Store") || f.Name == ".DS_Store" {
			continue
		}
		clean, err := SanitizeSkillFilePath(f.Name)
		if err != nil {
			return nil, fmt.Errorf("安全拦截(Zip-Slip): %w", err)
		}
		entries = append(entries, rawEntry{path: clean, f: f})
	}
	if len(entries) == 0 {
		return nil, fmt.Errorf("ZIP 技能包为空")
	}
	if len(entries) > maxFiles {
		return nil, fmt.Errorf("ZIP 技能包文件数超过上限 (%d)", maxFiles)
	}

	// Strip common single top-level folder prefix (e.g., my-skill/SKILL.md -> SKILL.md)
	prefix := ""
	if idx := strings.Index(entries[0].path, "/"); idx > 0 {
		cand := entries[0].path[:idx+1]
		allShare := true
		for _, e := range entries {
			if !strings.HasPrefix(e.path, cand) {
				allShare = false
				break
			}
		}
		if allShare {
			prefix = cand
		}
	}

	var totalBytes int64
	out := &ParsedSkillZip{
		Files:  make([]SkillFileEntry, 0, len(entries)),
		SHA256: hex.EncodeToString(sum[:]),
		Meta:   map[string]string{},
	}

	for _, e := range entries {
		rel := strings.TrimPrefix(e.path, prefix)
		rel, err := SanitizeSkillFilePath(rel)
		if err != nil {
			return nil, err
		}
		rc, err := e.f.Open()
		if err != nil {
			return nil, err
		}
		limited := io.LimitReader(rc, maxUnpackedBytes-totalBytes+1)
		buf, err := io.ReadAll(limited)
		_ = rc.Close()
		if err != nil {
			return nil, err
		}
		totalBytes += int64(len(buf))
		if totalBytes > maxUnpackedBytes {
			return nil, fmt.Errorf("ZIP 解压总大小超过 20 MiB 安全上限")
		}
		content := string(buf)
		out.Files = append(out.Files, SkillFileEntry{
			Path:      rel,
			Content:   content,
			SizeBytes: len(buf),
		})
		switch strings.ToLower(rel) {
		case "skill.md":
			out.SkillMD = content
			if fm := extractSkillFrontmatter(content); fm != "" {
				fmMeta := map[string]string{}
				parseSimpleYAML(fm, fmMeta)
				for k, v := range fmMeta {
					if _, exists := out.Meta[k]; !exists {
						out.Meta[k] = v
					}
				}
			}
		case "manifest.yaml", "manifest.yml":
			out.ManifestYAML = content
			parseSimpleYAML(content, out.Meta)
		}
	}

	if out.SkillMD == "" {
		return nil, fmt.Errorf("技能包缺少必填入口文件 SKILL.md（规范要求根目录包含 SKILL.md）")
	}
	sort.Slice(out.Files, func(i, j int) bool { return out.Files[i].Path < out.Files[j].Path })
	return out, nil
}

func extractSkillFrontmatter(md string) string {
	s := strings.ReplaceAll(md, "\r\n", "\n")
	if !strings.HasPrefix(s, "---\n") {
		return ""
	}
	rest := s[4:]
	end := strings.Index(rest, "\n---")
	if end < 0 {
		return ""
	}
	return rest[:end]
}

func parseSimpleYAML(src string, out map[string]string) {
	for _, line := range strings.Split(src, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") || strings.HasPrefix(line, "-") {
			continue
		}
		if k, v, ok := strings.Cut(line, ":"); ok {
			k = strings.ToLower(strings.TrimSpace(k))
			v = strings.Trim(strings.TrimSpace(v), `"'`)
			if k != "" && v != "" {
				out[k] = v
			}
		}
	}
}

// BuildSkillZip packs a Skill's file tree into a downloadable standard .zip archive (<slug>/SKILL.md, etc.).
func BuildSkillZip(slug string, files []SkillFileEntry) ([]byte, error) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	root := strings.Trim(slug, "/")
	if root == "" {
		root = "corpdock-skill"
	}
	for _, f := range files {
		clean, err := SanitizeSkillFilePath(f.Path)
		if err != nil {
			continue
		}
		w, err := zw.Create(root + "/" + clean)
		if err != nil {
			_ = zw.Close()
			return nil, err
		}
		if _, err := w.Write([]byte(f.Content)); err != nil {
			_ = zw.Close()
			return nil, err
		}
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
