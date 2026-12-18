package gov

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"sync"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

var (
	ErrUserDisabled       = errors.New("账号已被企业管理员停权（离职秒停生效），禁止调用智能体")
	ErrUserBudgetExceeded = errors.New("本月个人积分额度已用尽，已触发防刷爆熔断，请联系管理员提额")
	ErrWalletDepleted     = errors.New("企业主积分池余额不足（<= 0），请联系管理员在「计费与企业积分」充值")
)

type BillingEngine struct {
	store     *db.Store
	vault     *crypto.Vault
	alertMu   sync.Mutex
	alertSent map[string]time.Time
}

func NewBillingEngine(store *db.Store) *BillingEngine {
	return &BillingEngine{
		store:     store,
		alertSent: make(map[string]time.Time),
	}
}

// WithVault enables low-balance and 80%/100% employee budget alerts over Tri-IM group robots.
func (b *BillingEngine) WithVault(v *crypto.Vault) *BillingEngine {
	b.vault = v
	return b
}

// shouldFireAlert enforces a deduplication cooldown (default 6h) so repeated requests don't spam IM groups.
func (b *BillingEngine) shouldFireAlert(key string, now time.Time, cooldown time.Duration) bool {
	if b == nil {
		return false
	}
	b.alertMu.Lock()
	defer b.alertMu.Unlock()
	if b.alertSent == nil {
		b.alertSent = make(map[string]time.Time)
	}
	if len(b.alertSent) >= 256 {
		for k, ts := range b.alertSent {
			if now.Sub(ts) >= cooldown {
				delete(b.alertSent, k)
			}
		}
	}
	if prev, ok := b.alertSent[key]; ok && now.Sub(prev) < cooldown {
		return false
	}
	b.alertSent[key] = now
	return true
}

type QuotaCheckResult struct {
	UserID           string
	DepartmentID     string
	MonthlyBudgetUSD float64
	UsedBudgetUSD    float64
	WalletCredits    float64
}

// CheckAllowed runs BEFORE every LLM execution to enforce offboarding suspension,
// per-employee monthly budget circuit-breaker, and enterprise credit wallet balance.
func (b *BillingEngine) CheckAllowed(ctx context.Context, userID string) (*QuotaCheckResult, error) {
	if b == nil || b.store == nil {
		return &QuotaCheckResult{UserID: userID, DepartmentID: "dept-root"}, nil
	}
	if userID == "" {
		userID = "user-admin"
	}
	var status, deptID string
	var monthly, used float64
	if strings.HasPrefix(strings.TrimSpace(userID), "embed-guest:") {
		deptID = "dept-root"
	} else {
		err := b.store.Pool.QueryRow(ctx, `
			SELECT status, COALESCE(department_id,'dept-root'), monthly_budget_usd, used_budget_usd
			FROM users WHERE id=$1
		`, userID).Scan(&status, &deptID, &monthly, &used)
		if err == nil {
			if status != "active" {
				return nil, ErrUserDisabled
			}
		} else {
			deptID = "dept-root"
		}
	}

	var balance, creditsPerUSD float64
	creditsPerUSD = 1000.0
	if err := b.store.Pool.QueryRow(ctx, `SELECT balance_credits, COALESCE(NULLIF(credits_per_usd, 0), 1000) FROM enterprise_wallets WHERE id='wallet-default'`).Scan(&balance, &creditsPerUSD); err == nil {
		if creditsPerUSD <= 0 {
			creditsPerUSD = 1000.0
		}
		if balance <= 0 {
			return nil, ErrWalletDepleted
		}
	}
	if monthly > 0 && used >= monthly {
		return nil, fmt.Errorf("%w (已用 %.2f / 上限 %.0f 积分)", ErrUserBudgetExceeded, used*creditsPerUSD, monthly*creditsPerUSD)
	}
	return &QuotaCheckResult{
		UserID:           userID,
		DepartmentID:     deptID,
		MonthlyBudgetUSD: monthly,
		UsedBudgetUSD:    used,
		WalletCredits:    balance,
	}, nil
}

// BudgetDowngradePolicy controls automatic graceful fallback to an economy chat model
// when an employee's monthly budget usage reaches the warning threshold (e.g. 80%).
type BudgetDowngradePolicy struct {
	Enabled         bool   `json:"enabled"`
	ThresholdPct    int    `json:"threshold_pct"`     // 50..99, default 80
	FallbackModelID string `json:"fallback_model_id"` // model_providers.id
}

// ShouldDowngradeForBudget evaluates whether an employee should be gracefully routed
// to the configured economy model to save budget without interrupting work.
func ShouldDowngradeForBudget(usedUSD, monthlyUSD float64, policy BudgetDowngradePolicy) (bool, int) {
	if !policy.Enabled || strings.TrimSpace(policy.FallbackModelID) == "" || monthlyUSD <= 0 {
		return false, 0
	}
	thresh := policy.ThresholdPct
	if thresh < 50 || thresh > 99 {
		thresh = 80
	}
	pct := int(math.Round((usedUSD / monthlyUSD) * 100))
	if pct >= thresh {
		return true, pct
	}
	return false, pct
}

// LoadBudgetDowngradePolicy reads the enterprise budget soft-fallback policy from system_settings.
func (b *BillingEngine) LoadBudgetDowngradePolicy(ctx context.Context) BudgetDowngradePolicy {
	pol := BudgetDowngradePolicy{Enabled: false, ThresholdPct: 80}
	if b == nil || b.store == nil || b.store.Pool == nil {
		return pol
	}
	var raw string
	if err := b.store.Pool.QueryRow(ctx, `SELECT value::text FROM system_settings WHERE key='billing_budget_policy'`).Scan(&raw); err == nil && raw != "" {
		_ = json.Unmarshal([]byte(raw), &pol)
	}
	if pol.ThresholdPct < 50 || pol.ThresholdPct > 99 {
		pol.ThresholdPct = 80
	}
	return pol
}

type UsageSettlement struct {
	TraceID          string
	SessionID        string
	UserID           string
	DepartmentID     string
	AgentID          string
	ModelProviderID  string
	ModelID          string
	PromptTokens     int
	CompletionTokens int
	CachedTokens     int
	TotalTokens      int
}

type SettledCost struct {
	CostUSD      float64
	CostCredits  float64
	BalanceAfter float64
}

// CalculateTokenCost computes exact USD and Enterprise Credits from token usage with cache-hit discounts.
// Negative counts are clamped to 0 and cachedTokens exceeding promptTokens safely fall back to uncached billing.
func CalculateTokenCost(promptTokens, completionTokens, cachedTokens int, inPrice, outPrice, cachePrice, creditsPerUSD float64) (costUSD float64, costCredits float64) {
	if promptTokens < 0 {
		promptTokens = 0
	}
	if completionTokens < 0 {
		completionTokens = 0
	}
	if cachedTokens < 0 {
		cachedTokens = 0
	}
	if creditsPerUSD <= 0 {
		creditsPerUSD = 1000.0
	}
	uncachedPrompt := promptTokens - cachedTokens
	if uncachedPrompt < 0 {
		uncachedPrompt = promptTokens
		cachedTokens = 0
	}
	costUSD = (float64(uncachedPrompt)*inPrice + float64(cachedTokens)*cachePrice + float64(completionTokens)*outPrice) / 1_000_000.0
	costUSD = math.Round(costUSD*1_000_000) / 1_000_000
	costCredits = math.Round(costUSD*creditsPerUSD*10000) / 10000
	return costUSD, costCredits
}

// SettleUsage computes exact USD & Enterprise Credit cost using per-model token pricing,
// deducts from enterprise_wallets, increments users.used_budget_usd, and appends to billing_ledger.
func (b *BillingEngine) SettleUsage(ctx context.Context, u UsageSettlement) (SettledCost, error) {
	if b == nil || b.store == nil {
		return SettledCost{}, nil
	}
	inPrice, outPrice, cachePrice := 0.28, 0.42, 0.028 // Sensible DeepSeek-class defaults ($ / 1M tokens)
	if u.ModelProviderID != "" {
		_ = b.store.Pool.QueryRow(ctx, `
			SELECT input_price_per_1m, output_price_per_1m, cached_input_price_per_1m
			FROM model_providers WHERE id=$1
		`, u.ModelProviderID).Scan(&inPrice, &outPrice, &cachePrice)
	}
	creditsPerUSD := 1000.0
	_ = b.store.Pool.QueryRow(ctx, `SELECT credits_per_usd FROM enterprise_wallets WHERE id='wallet-default'`).Scan(&creditsPerUSD)
	if creditsPerUSD <= 0 {
		creditsPerUSD = 1000.0
	}

	costUSD, credits := CalculateTokenCost(u.PromptTokens, u.CompletionTokens, u.CachedTokens, inPrice, outPrice, cachePrice, creditsPerUSD)
	if u.TotalTokens == 0 {
		u.TotalTokens = u.PromptTokens + u.CompletionTokens
	}

	tx, err := b.store.Pool.Begin(ctx)
	if err != nil {
		return SettledCost{CostUSD: costUSD, CostCredits: credits}, err
	}
	defer tx.Rollback(ctx)

	var balanceAfter, lowAlert float64
	if err := tx.QueryRow(ctx, `
		UPDATE enterprise_wallets
		SET balance_credits = GREATEST(0, balance_credits - $1),
		    total_consumed_credits = total_consumed_credits + $1,
		    updated_at = NOW()
		WHERE id = 'wallet-default'
		RETURNING balance_credits, low_balance_alert
	`, credits).Scan(&balanceAfter, &lowAlert); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return SettledCost{CostUSD: costUSD, CostCredits: credits}, fmt.Errorf("update enterprise wallet: %w", err)
	}

	var userName string
	var userMonthly, userNewUsed float64
	if u.UserID != "" && !strings.HasPrefix(strings.TrimSpace(u.UserID), "embed-guest:") {
		if err := tx.QueryRow(ctx, `
			UPDATE users SET used_budget_usd = used_budget_usd + $2
			WHERE id=$1
			RETURNING display_name, monthly_budget_usd, used_budget_usd
		`, u.UserID, costUSD).Scan(&userName, &userMonthly, &userNewUsed); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return SettledCost{CostUSD: costUSD, CostCredits: credits}, fmt.Errorf("update user budget: %w", err)
		}
	}

	note := fmt.Sprintf("模型 %s 消耗 (%d in / %d out tokens)", u.ModelID, u.PromptTokens, u.CompletionTokens)
	_, err = tx.Exec(ctx, `
		INSERT INTO billing_ledger (
			id, wallet_id, tx_type, trace_id, session_id, user_id, department_id, agent_id,
			model_provider_id, model_id, prompt_tokens, completion_tokens, cached_tokens,
			total_tokens, cost_usd, credits_delta, balance_after, note
		) VALUES ($1,'wallet-default','consumption',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
	`, "led-"+uuid.NewString()[:8], u.TraceID, u.SessionID, u.UserID, u.DepartmentID, u.AgentID,
		u.ModelProviderID, u.ModelID, u.PromptTokens, u.CompletionTokens, u.CachedTokens,
		u.TotalTokens, costUSD, -credits, balanceAfter, note)
	if err != nil {
		return SettledCost{CostUSD: costUSD, CostCredits: credits}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return SettledCost{CostUSD: costUSD, CostCredits: credits}, err
	}

	// Non-blocking budget & low-balance soft/hard alerts to configured Tri-IM group robots (6h cooldown)
	now := time.Now()
	if lowAlert > 0 && balanceAfter <= lowAlert && b.shouldFireAlert("wallet_low", now, 6*time.Hour) {
		go BroadcastIMNotification(context.Background(), b.store, b.vault, IMOutboundMessage{
			Title:  "⚠️ 企业主积分池余额预警",
			Status: "warning",
			Source: "billing",
			MarkdownBody: fmt.Sprintf(
				"当前企业主积分池余额已降至 **%.2f 积分**（低于预警线 %.0f 积分）。\n\n余额归零后员工对话将自动触发防刷爆熔断，请管理员及时在「系统设置 → 计费与企业积分」充值。",
				balanceAfter, lowAlert,
			),
			MetaLines: []string{"CorpDock 成本风控引擎"},
		})
	}
	if u.UserID != "" && userMonthly > 0 && userNewUsed >= userMonthly*0.8 {
		level := "80%"
		title := fmt.Sprintf("⚠️ 员工月度预算达 80%% 预警 · %s", userName)
		alertKey := "user_80:" + u.UserID
		if userNewUsed >= userMonthly {
			level = "100%（已触发熔断）"
			title = fmt.Sprintf("🛑 员工月度预算已触顶熔断 · %s", userName)
			alertKey = "user_100:" + u.UserID
		}
		if b.shouldFireAlert(alertKey, now, 6*time.Hour) {
			go BroadcastIMNotification(context.Background(), b.store, b.vault, IMOutboundMessage{
				Title:  title,
				Status: "warning",
				Source: "billing",
				MarkdownBody: fmt.Sprintf(
					"**员工**：%s (`%s`)\n**本月消耗**：`%.2f / %.0f 积分`（阈值：%s）\n\n如需调整个人月度积分额度，可在「系统设置 → 计费与企业积分」一键调额。",
					userName, u.UserID, userNewUsed*creditsPerUSD, userMonthly*creditsPerUSD, level,
				),
				MetaLines: []string{"CorpDock 防刷爆省钱大盘"},
			})
		}
	}

	return SettledCost{CostUSD: costUSD, CostCredits: credits, BalanceAfter: balanceAfter}, nil
}

// ResetMonthlyBudgets resets used_budget_usd to 0 for a single user (when userID != "") or all users (billing cycle rollover).
func (b *BillingEngine) ResetMonthlyBudgets(ctx context.Context, userID string) (int64, error) {
	if b == nil || b.store == nil {
		return 0, nil
	}
	uid := strings.TrimSpace(userID)
	if uid != "" {
		tag, err := b.store.Pool.Exec(ctx, `UPDATE users SET used_budget_usd = 0, updated_at = NOW() WHERE id=$1`, uid)
		if err != nil {
			return 0, err
		}
		return tag.RowsAffected(), nil
	}
	tag, err := b.store.Pool.Exec(ctx, `UPDATE users SET used_budget_usd = 0, updated_at = NOW()`)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

// Recharge adds credits to the enterprise wallet and logs an immutable ledger entry.
func (b *BillingEngine) Recharge(ctx context.Context, amountCredits float64, actorID, note string) (float64, error) {
	if math.IsNaN(amountCredits) || math.IsInf(amountCredits, 0) || amountCredits <= 0 || amountCredits > 100_000_000 {
		return 0, errors.New("充值积分必须为有效正数且单次不超过 1 亿积分")
	}
	if b == nil || b.store == nil || b.store.Pool == nil {
		return 0, errors.New("数据库未初始化，无法执行积分充值")
	}
	if note == "" {
		note = fmt.Sprintf("管理员手动充值 %.0f 积分", amountCredits)
	}
	tx, err := b.store.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)

	var balanceAfter float64
	if err := tx.QueryRow(ctx, `
		UPDATE enterprise_wallets
		SET balance_credits = balance_credits + $1,
		    total_recharged_credits = total_recharged_credits + $1,
		    updated_at = NOW()
		WHERE id = 'wallet-default'
		RETURNING balance_credits
	`, amountCredits).Scan(&balanceAfter); err != nil {
		return 0, err
	}

	_, err = tx.Exec(ctx, `
		INSERT INTO billing_ledger (id, wallet_id, tx_type, user_id, department_id, credits_delta, balance_after, note)
		VALUES ($1, 'wallet-default', 'recharge', $2, 'dept-root', $3, $4, $5)
	`, "led-"+uuid.NewString()[:8], actorID, amountCredits, balanceAfter, note)
	if err != nil {
		return 0, err
	}
	return balanceAfter, tx.Commit(ctx)
}
