package gov

import (
	"regexp"
	"sort"
	"strings"
	"sync"
)

// PolicyItem mirrors WorkBuddy Enterprise's restrict/block policy record.
type PolicyItem struct {
	ID                string   `json:"id"`
	ResourceType      string   `json:"resource_type"` // skill | model | connector | agent
	Name              string   `json:"name"`
	PolicyType        string   `json:"policy_type"` // restrict | block
	TargetResourceIDs []string `json:"target_resource_ids"`
	ScopeDeptIDs      []string `json:"scope_dept_ids"`
	ScopeUserIDs      []string `json:"scope_user_ids"`
	Enabled           bool     `json:"enabled"`
}

// ResourceDescriptor describes an enterprise asset subject to visibility + policy evaluation.
type ResourceDescriptor struct {
	ID                      string   `json:"id"`
	Name                    string   `json:"name"`
	Enabled                 bool     `json:"enabled"`
	AllowedDeptIDs          []string `json:"allowed_dept_ids"`
	AllowedUserIDs          []string `json:"allowed_user_ids"`
	CategoryAllowedDeptIDs  []string `json:"category_allowed_dept_ids,omitempty"`
	CategoryAllowedUserIDs  []string `json:"category_allowed_user_ids,omitempty"`
	ScanBlocked             bool     `json:"scan_blocked,omitempty"`
}

// ResourceAccessVerdict explains WHY a user can or cannot use a resource (WorkBuddy 权限查询).
type ResourceAccessVerdict struct {
	ResourceID       string   `json:"resource_id"`
	ResourceName     string   `json:"resource_name"`
	Allowed          bool     `json:"allowed"`
	ReasonCode       string   `json:"reason_code"`  // allowed | disabled | scan_blocked | category_hidden | scope_hidden | not_in_restrict | blocked_by_policy
	ReasonLabel      string   `json:"reason_label"` // Human-readable Chinese reason
	MatchedPolicies  []string `json:"matched_policies"`
}

// UserPrincipal represents the evaluated employee's identity & department membership.
type UserPrincipal struct {
	UserID       string
	DepartmentID string // primary dept
	DeptChain    []string
}

func containsStr(list []string, target string) bool {
	for _, s := range list {
		if s == target {
			return true
		}
	}
	return false
}

func intersectsStr(a, b []string) bool {
	if len(a) == 0 || len(b) == 0 {
		return false
	}
	set := make(map[string]struct{}, len(b))
	for _, s := range b {
		set[s] = struct{}{}
	}
	for _, s := range a {
		if _, ok := set[s]; ok {
			return true
		}
	}
	return false
}

func userMatchesScope(u UserPrincipal, deptIDs, userIDs []string) bool {
	if len(deptIDs) == 0 && len(userIDs) == 0 {
		return true // empty means all members
	}
	if containsStr(userIDs, u.UserID) {
		return true
	}
	if containsStr(deptIDs, "dept-root") {
		return true
	}
	if u.DepartmentID != "" && containsStr(deptIDs, u.DepartmentID) {
		return true
	}
	return intersectsStr(deptIDs, u.DeptChain)
}

func policyAppliesToUser(u UserPrincipal, p PolicyItem) bool {
	if !p.Enabled {
		return false
	}
	if len(p.ScopeDeptIDs) == 0 && len(p.ScopeUserIDs) == 0 {
		return false
	}
	if containsStr(p.ScopeUserIDs, u.UserID) {
		return true
	}
	if containsStr(p.ScopeDeptIDs, "dept-root") {
		return true
	}
	if u.DepartmentID != "" && containsStr(p.ScopeDeptIDs, u.DepartmentID) {
		return true
	}
	return intersectsStr(p.ScopeDeptIDs, u.DeptChain)
}

// EvaluateResourceAccess implements WorkBuddy Enterprise's exact precedence model:
//  1. Resource enabled & not scan-blocked
//  2. Category visibility scope (if any) -> orange indicator when missed
//  3. Resource own visibility scope -> gray indicator when missed
//  4. All matching Restrict ('限定') policies -> INTERSECTION (must appear in every matched restrict policy)
//  5. All matching Block ('屏蔽') policies -> UNION DENY (Block ALWAYS overrides Restrict & Default Allow)
func EvaluateResourceAccess(u UserPrincipal, resources []ResourceDescriptor, policies []PolicyItem) []ResourceAccessVerdict {
	var restrictPolicies []PolicyItem
	var blockPolicies []PolicyItem
	for _, p := range policies {
		if !policyAppliesToUser(u, p) {
			continue
		}
		switch strings.ToLower(p.PolicyType) {
		case "restrict", "whitelist":
			restrictPolicies = append(restrictPolicies, p)
		case "block", "blacklist":
			blockPolicies = append(blockPolicies, p)
		}
	}

	verdicts := make([]ResourceAccessVerdict, 0, len(resources))
	for _, r := range resources {
		v := ResourceAccessVerdict{
			ResourceID:      r.ID,
			ResourceName:    r.Name,
			Allowed:         true,
			ReasonCode:      "allowed",
			ReasonLabel:     "允许使用",
			MatchedPolicies: []string{},
		}
		if r.ScanBlocked {
			v.Allowed = false
			v.ReasonCode = "scan_blocked"
			v.ReasonLabel = "安全扫描风险阻断"
			verdicts = append(verdicts, v)
			continue
		}
		if !r.Enabled {
			v.Allowed = false
			v.ReasonCode = "disabled"
			v.ReasonLabel = "管理员已停用"
			verdicts = append(verdicts, v)
			continue
		}
		if (len(r.CategoryAllowedDeptIDs) > 0 || len(r.CategoryAllowedUserIDs) > 0) &&
			!userMatchesScope(u, r.CategoryAllowedDeptIDs, r.CategoryAllowedUserIDs) {
			v.Allowed = false
			v.ReasonCode = "category_hidden"
			v.ReasonLabel = "未命中分类可见范围"
			verdicts = append(verdicts, v)
			continue
		}
		if !userMatchesScope(u, r.AllowedDeptIDs, r.AllowedUserIDs) {
			v.Allowed = false
			v.ReasonCode = "scope_hidden"
			v.ReasonLabel = "未命中资源可见范围"
			verdicts = append(verdicts, v)
			continue
		}

		// Apply Block policies first (highest precedence: 屏蔽 > 限定)
		blocked := false
		for _, bp := range blockPolicies {
			if containsStr(bp.TargetResourceIDs, r.ID) {
				blocked = true
				v.MatchedPolicies = append(v.MatchedPolicies, "屏蔽:"+bp.Name)
			}
		}
		if blocked {
			v.Allowed = false
			v.ReasonCode = "blocked_by_policy"
			v.ReasonLabel = "被屏蔽策略禁止"
			verdicts = append(verdicts, v)
			continue
		}

		// Apply Restrict policies (exclusive intersection across all matched restrict policies)
		if len(restrictPolicies) > 0 {
			for _, rp := range restrictPolicies {
				if containsStr(rp.TargetResourceIDs, r.ID) {
					v.MatchedPolicies = append(v.MatchedPolicies, "限定放行:"+rp.Name)
				} else {
					v.Allowed = false
					v.ReasonCode = "not_in_restrict"
					v.ReasonLabel = "不在限定策略白名单内"
					v.MatchedPolicies = append(v.MatchedPolicies, "限定排他:"+rp.Name)
				}
			}
		}

		verdicts = append(verdicts, v)
	}
	return verdicts
}

// ==================== SENSITIVE DATA REDACTOR (Security Center) ====================

var (
	reCNPhone     = regexp.MustCompile(`(?m)(^|[^0-9])(1[3-9]\d)(\d{4})(\d{4})([^0-9]|$)`)
	reCNIDCard    = regexp.MustCompile(`(?m)(^|[^0-9])([1-9]\d{5})(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(\d{3}[\dXx])([^0-9]|$)`)
	reSecretToken = regexp.MustCompile(`\b(sk-[A-Za-z0-9_-]{16,}|cd_sk_[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|LTAI[A-Za-z0-9]{16,}|AKID[A-Za-z0-9]{20,})\b`)
	rePrivKey     = regexp.MustCompile(`(?s)-----BEGIN [A-Z ]+PRIVATE KEY-----.*?-----END [A-Z ]+PRIVATE KEY-----`)
)

var (
	customDLPMu    sync.RWMutex
	customDLPTerms []string
)

// SetCustomDLPTerms updates the process-wide enterprise confidential dictionary used by DLP redaction.
func SetCustomDLPTerms(terms []string) {
	cleaned := normalizeCustomTerms(terms)
	customDLPMu.Lock()
	customDLPTerms = cleaned
	customDLPMu.Unlock()
}

// GetCustomDLPTerms returns a copy of the active enterprise confidential dictionary.
func GetCustomDLPTerms() []string {
	customDLPMu.RLock()
	defer customDLPMu.RUnlock()
	out := make([]string, len(customDLPTerms))
	copy(out, customDLPTerms)
	return out
}

func normalizeCustomTerms(terms []string) []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(terms))
	for _, t := range terms {
		trimmed := strings.TrimSpace(t)
		if len([]rune(trimmed)) < 2 {
			continue
		}
		key := strings.ToLower(trimmed)
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, trimmed)
	}
	// Longest-first avoids partial masking collisions
	sort.Slice(out, func(i, j int) bool { return len(out[i]) > len(out[j]) })
	if len(out) > 200 {
		out = out[:200]
	}
	return out
}

// RedactSensitiveText masks PII (Chinese phone/ID card), secrets/private keys, and enterprise custom confidential terms.
func RedactSensitiveText(s string) (string, int) {
	out, count, _ := RedactSensitiveTextDetailed(s)
	return out, count
}

// RedactSensitiveTextDetailed returns masked text, total match count, and per-category breakdown.
func RedactSensitiveTextDetailed(s string) (string, int, map[string]int) {
	return RedactSensitiveTextWithTerms(s, nil)
}

// RedactSensitiveTextWithTerms applies built-in PII/secret redaction plus active enterprise confidential terms (and optional extra dry-run terms).
func RedactSensitiveTextWithTerms(s string, extraTerms []string) (string, int, map[string]int) {
	breakdown := map[string]int{
		"private_keys":  0,
		"secret_tokens": 0,
		"id_cards":      0,
		"phones":        0,
		"custom_terms":  0,
	}
	count := 0
	out := rePrivKey.ReplaceAllStringFunc(s, func(string) string {
		count++
		breakdown["private_keys"]++
		return "[REDACTED_PRIVATE_KEY]"
	})
	out = reSecretToken.ReplaceAllStringFunc(out, func(m string) string {
		count++
		breakdown["secret_tokens"]++
		if len(m) > 8 {
			return m[:4] + "****" + m[len(m)-4:]
		}
		return "[REDACTED_TOKEN]"
	})
	out = reCNIDCard.ReplaceAllStringFunc(out, func(m string) string {
		count++
		breakdown["id_cards"]++
		sub := reCNIDCard.FindStringSubmatch(m)
		if len(sub) >= 8 {
			return sub[1] + sub[2] + "********" + sub[6] + sub[7]
		}
		return "[REDACTED_ID]"
	})
	out = reCNPhone.ReplaceAllStringFunc(out, func(m string) string {
		count++
		breakdown["phones"]++
		sub := reCNPhone.FindStringSubmatch(m)
		if len(sub) >= 6 {
			return sub[1] + sub[2] + "****" + sub[4] + sub[5]
		}
		return "[REDACTED_PHONE]"
	})

	combinedTerms := GetCustomDLPTerms()
	if len(extraTerms) > 0 {
		combinedTerms = normalizeCustomTerms(append(combinedTerms, extraTerms...))
	}
	for _, term := range combinedTerms {
		reTerm, err := regexp.Compile("(?i)" + regexp.QuoteMeta(term))
		if err != nil {
			continue
		}
		out = reTerm.ReplaceAllStringFunc(out, func(string) string {
			count++
			breakdown["custom_terms"]++
			return "[企业保密词已脱敏]"
		})
	}
	return out, count, breakdown
}
