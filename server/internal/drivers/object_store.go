package drivers

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/config"
	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/corpdock-ai/corpdock/server/internal/security"
	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

// ObjectStorageConfig holds unified S3-compatible / Local object storage settings.
// Mirrors Tencent WeKnora's pluggable storage backends + adds RustFS (Apache-2.0) as default local S3.
type ObjectStorageConfig struct {
	Provider       string `json:"provider"` // rustfs | minio | s3 | aliyun_oss | tencent_cos | volc_tos | huawei_obs | r2 | local
	Endpoint       string `json:"endpoint"`
	Region         string `json:"region"`
	Bucket         string `json:"bucket"`
	AccessKey      string `json:"access_key"`
	SecretKeyEnc   string `json:"secret_key_encrypted,omitempty"`
	SecretKeyPlain string `json:"secret_key,omitempty"` // transient input only; never stored raw
	UseSSL         bool   `json:"use_ssl"`
	ForcePathStyle bool   `json:"force_path_style"`
	PathPrefix     string `json:"path_prefix"`
	LocalRoot      string `json:"local_root"`
	ConsoleURL     string `json:"console_url"`
}

type StorageProviderPreset struct {
	ID              string `json:"id"`
	Name            string `json:"name"`
	Category        string `json:"category"` // local_s3 | cloud_cn | cloud_global | local_fs
	LicenseOrVendor string `json:"license_or_vendor"`
	DefaultEndpoint string `json:"default_endpoint"`
	DefaultRegion   string `json:"default_region"`
	DefaultUseSSL   bool   `json:"default_use_ssl"`
	ForcePathStyle  bool   `json:"force_path_style"`
	Description     string `json:"description"`
}

// StorageProviderPresets returns the built-in 1-click switchable object storage templates.
func StorageProviderPresets() []StorageProviderPreset {
	return []StorageProviderPreset{
		{
			ID: "rustfs", Name: "RustFS (内置本地 S3 · 推荐)", Category: "local_s3",
			LicenseOrVendor: "Apache-2.0", DefaultEndpoint: "rustfs:9000", DefaultRegion: "us-east-1",
			DefaultUseSSL: false, ForcePathStyle: true,
			Description: "2026 主流开源高性能 Rust 对象存储（MinIO 社区版归档后的最佳替代），原生 S3 API + Web 控制台。",
		},
		{
			ID: "minio", Name: "MinIO (自建 S3)", Category: "local_s3",
			LicenseOrVendor: "Self-Hosted", DefaultEndpoint: "minio:9000", DefaultRegion: "us-east-1",
			DefaultUseSSL: false, ForcePathStyle: true,
			Description: "兼容企业存量自建 MinIO 集群，支持 Path-Style 访问。",
		},
		{
			ID: "aliyun_oss", Name: "阿里云 OSS (S3 兼容协议)", Category: "cloud_cn",
			LicenseOrVendor: "Alibaba Cloud", DefaultEndpoint: "oss-cn-hangzhou.aliyuncs.com", DefaultRegion: "cn-hangzhou",
			DefaultUseSSL: true, ForcePathStyle: false,
			Description: "通过阿里云 OSS 原生 S3 兼容端点（Virtual-Host 模式）无缝迁移上云，填 RAM AK/SK 即用。",
		},
		{
			ID: "tencent_cos", Name: "腾讯云 COS (S3 兼容协议)", Category: "cloud_cn",
			LicenseOrVendor: "Tencent Cloud", DefaultEndpoint: "cos.ap-shanghai.myqcloud.com", DefaultRegion: "ap-shanghai",
			DefaultUseSSL: true, ForcePathStyle: false,
			Description: "使用腾讯云 COS S3 兼容端点（Bucket 名含 -AppID 后缀），填 SecretId/SecretKey 一键切换。",
		},
		{
			ID: "volc_tos", Name: "火山引擎 TOS", Category: "cloud_cn",
			LicenseOrVendor: "Volcengine", DefaultEndpoint: "tos-s3-cn-beijing.volces.com", DefaultRegion: "cn-beijing",
			DefaultUseSSL: true, ForcePathStyle: false,
			Description: "字节火山引擎对象存储 S3 兼容端点（tos-s3-<region>.volces.com）。",
		},
		{
			ID: "huawei_obs", Name: "华为云 OBS", Category: "cloud_cn",
			LicenseOrVendor: "Huawei Cloud", DefaultEndpoint: "obs.cn-north-4.myhuaweicloud.com", DefaultRegion: "cn-north-4",
			DefaultUseSSL: true, ForcePathStyle: false,
			Description: "华为云对象存储（域名端点自动启用 Virtual-Host 寻址）。",
		},
		{
			ID: "s3", Name: "AWS S3 / 通用 S3 兼容", Category: "cloud_global",
			LicenseOrVendor: "Amazon Web Services", DefaultEndpoint: "s3.amazonaws.com", DefaultRegion: "us-east-1",
			DefaultUseSSL: true, ForcePathStyle: false,
			Description: "标准 AWS S3 或任意 S3 协议兼容云服务（Ceph RGW / DigitalOcean Spaces / Backblaze B2）。",
		},
		{
			ID: "r2", Name: "Cloudflare R2 (零出口费)", Category: "cloud_global",
			LicenseOrVendor: "Cloudflare", DefaultEndpoint: "<account_id>.r2.cloudflarestorage.com", DefaultRegion: "auto",
			DefaultUseSSL: true, ForcePathStyle: true,
			Description: "全球边缘对象存储，零流量出口费用，支持标准 S3 API Token。",
		},
		{
			ID: "local", Name: "本地磁盘目录 (Local FS)", Category: "local_fs",
			LicenseOrVendor: "Built-in", DefaultEndpoint: "", DefaultRegion: "local",
			DefaultUseSSL: false, ForcePathStyle: true,
			Description: "零额外服务依赖的本地持久化目录，适合极简开发或离线兜底。",
		},
	}
}

// SanitizeObjectKey prevents directory traversal and normalizes slashes.
func SanitizeObjectKey(raw string) (string, error) {
	cleaned := strings.TrimSpace(strings.ReplaceAll(raw, "\\", "/"))
	cleaned = strings.TrimLeft(cleaned, "/")
	if cleaned == "" {
		return "", fmt.Errorf("object key cannot be empty")
	}
	parts := strings.Split(cleaned, "/")
	for _, p := range parts {
		if p == ".." || p == "." {
			return "", fmt.Errorf("invalid object key path segment: %q", p)
		}
	}
	return path.Clean(cleaned), nil
}

// NormalizeS3Endpoint strips http(s):// schemes and adjusts SSL flag cleanly.
func NormalizeS3Endpoint(endpoint string, useSSL bool) (string, bool) {
	ep := strings.TrimSpace(endpoint)
	if strings.HasPrefix(strings.ToLower(ep), "https://") {
		ep = ep[len("https://"):]
		useSSL = true
	} else if strings.HasPrefix(strings.ToLower(ep), "http://") {
		ep = ep[len("http://"):]
		useSSL = false
	}
	ep = strings.TrimRight(ep, "/")
	return ep, useSSL
}

// ResolveBucketLookup picks the right S3 addressing mode per provider (avoiding Aliyun OSS / Huawei OBS path-style rejection).
func ResolveBucketLookup(provider string, forcePathStyle bool) minio.BucketLookupType {
	if forcePathStyle {
		return minio.BucketLookupPath
	}
	switch provider {
	case "aliyun_oss", "tencent_cos", "huawei_obs", "volc_tos":
		return minio.BucketLookupDNS
	case "rustfs", "minio", "r2":
		return minio.BucketLookupPath
	default:
		return minio.BucketLookupAuto
	}
}

// ==================== 1. S3-COMPATIBLE OBJECT STORE (RUSTFS / MINIO / S3 / OSS / COS / R2) ====================

type S3ObjectStore struct {
	provider   string
	bucket     string
	pathPrefix string
	endpoint   string
	client     *minio.Client
	mu         sync.Mutex
	ensured    bool
}

func NewS3ObjectStore(cfg ObjectStorageConfig, secretKey string) (*S3ObjectStore, error) {
	ep, useSSL := NormalizeS3Endpoint(cfg.Endpoint, cfg.UseSSL)
	if ep == "" {
		return nil, fmt.Errorf("s3 endpoint is required for provider %s", cfg.Provider)
	}
	bucket := strings.TrimSpace(cfg.Bucket)
	if bucket == "" {
		bucket = "corpdock"
	}
	region := strings.TrimSpace(cfg.Region)
	if region == "" {
		region = "us-east-1"
	}
	lookup := ResolveBucketLookup(cfg.Provider, cfg.ForcePathStyle)

	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.ResponseHeaderTimeout = 20 * time.Second

	cli, err := minio.New(ep, &minio.Options{
		Creds:        credentials.NewStaticV4(strings.TrimSpace(cfg.AccessKey), strings.TrimSpace(secretKey), ""),
		Secure:       useSSL,
		Region:       region,
		BucketLookup: lookup,
		Transport:    tr,
	})
	if err != nil {
		return nil, fmt.Errorf("init s3 client (%s @ %s): %w", cfg.Provider, ep, err)
	}
	prefix := strings.Trim(strings.TrimSpace(cfg.PathPrefix), "/")
	return &S3ObjectStore{
		provider:   cfg.Provider,
		bucket:     bucket,
		pathPrefix: prefix,
		endpoint:   ep,
		client:     cli,
	}, nil
}

func (s *S3ObjectStore) Name() string {
	return fmt.Sprintf("%s (%s/%s)", s.provider, s.endpoint, s.bucket)
}

func (s *S3ObjectStore) Provider() string { return s.provider }

func (s *S3ObjectStore) fullKey(key string) (string, error) {
	clean, err := SanitizeObjectKey(key)
	if err != nil {
		return "", err
	}
	if s.pathPrefix != "" {
		return s.pathPrefix + "/" + clean, nil
	}
	return clean, nil
}

func (s *S3ObjectStore) stripPrefix(k string) string {
	if s.pathPrefix != "" && strings.HasPrefix(k, s.pathPrefix+"/") {
		return strings.TrimPrefix(k, s.pathPrefix+"/")
	}
	return k
}

func (s *S3ObjectStore) ensureBucket(ctx context.Context) error {
	s.mu.Lock()
	if s.ensured {
		s.mu.Unlock()
		return nil
	}
	s.mu.Unlock()

	exists, err := s.client.BucketExists(ctx, s.bucket)
	if err != nil {
		return fmt.Errorf("check bucket %q: %w", s.bucket, err)
	}
	if !exists {
		if err := s.client.MakeBucket(ctx, s.bucket, minio.MakeBucketOptions{}); err != nil {
			// Re-check in case of race or cloud pre-existing bucket
			if ok2, _ := s.client.BucketExists(ctx, s.bucket); !ok2 {
				return fmt.Errorf("create bucket %q: %w", s.bucket, err)
			}
		}
	}
	s.mu.Lock()
	s.ensured = true
	s.mu.Unlock()
	return nil
}

func (s *S3ObjectStore) Put(ctx context.Context, key string, r io.Reader, size int64, contentType string) (core.ObjectMeta, error) {
	fk, err := s.fullKey(key)
	if err != nil {
		return core.ObjectMeta{}, err
	}
	if err := s.ensureBucket(ctx); err != nil {
		return core.ObjectMeta{}, err
	}
	if contentType == "" {
		contentType = mime.TypeByExtension(filepath.Ext(fk))
		if contentType == "" {
			contentType = "application/octet-stream"
		}
	}
	info, err := s.client.PutObject(ctx, s.bucket, fk, r, size, minio.PutObjectOptions{
		ContentType: contentType,
	})
	if err != nil {
		return core.ObjectMeta{}, fmt.Errorf("s3 put %q: %w", fk, err)
	}
	return core.ObjectMeta{
		Key:          s.stripPrefix(fk),
		Size:         info.Size,
		ContentType:  contentType,
		ETag:         strings.Trim(info.ETag, `"`),
		LastModified: time.Now().UTC(),
		Provider:     s.provider,
	}, nil
}

func (s *S3ObjectStore) Get(ctx context.Context, key string) (io.ReadCloser, core.ObjectMeta, error) {
	fk, err := s.fullKey(key)
	if err != nil {
		return nil, core.ObjectMeta{}, err
	}
	obj, err := s.client.GetObject(ctx, s.bucket, fk, minio.GetObjectOptions{})
	if err != nil {
		return nil, core.ObjectMeta{}, err
	}
	st, err := obj.Stat()
	if err != nil {
		_ = obj.Close()
		return nil, core.ObjectMeta{}, err
	}
	return obj, core.ObjectMeta{
		Key:          s.stripPrefix(fk),
		Size:         st.Size,
		ContentType:  st.ContentType,
		ETag:         strings.Trim(st.ETag, `"`),
		LastModified: st.LastModified,
		Provider:     s.provider,
	}, nil
}

func (s *S3ObjectStore) Delete(ctx context.Context, key string) error {
	fk, err := s.fullKey(key)
	if err != nil {
		return err
	}
	return s.client.RemoveObject(ctx, s.bucket, fk, minio.RemoveObjectOptions{})
}

func (s *S3ObjectStore) Stat(ctx context.Context, key string) (core.ObjectMeta, error) {
	fk, err := s.fullKey(key)
	if err != nil {
		return core.ObjectMeta{}, err
	}
	st, err := s.client.StatObject(ctx, s.bucket, fk, minio.StatObjectOptions{})
	if err != nil {
		return core.ObjectMeta{}, err
	}
	return core.ObjectMeta{
		Key:          s.stripPrefix(fk),
		Size:         st.Size,
		ContentType:  st.ContentType,
		ETag:         strings.Trim(st.ETag, `"`),
		LastModified: st.LastModified,
		Provider:     s.provider,
	}, nil
}

func (s *S3ObjectStore) List(ctx context.Context, prefix string, maxKeys int) ([]core.ObjectMeta, error) {
	if err := s.ensureBucket(ctx); err != nil {
		return nil, err
	}
	if maxKeys <= 0 {
		maxKeys = 200
	}
	fullPrefix := strings.TrimLeft(strings.TrimSpace(prefix), "/")
	if s.pathPrefix != "" {
		if fullPrefix != "" {
			fullPrefix = s.pathPrefix + "/" + fullPrefix
		} else {
			fullPrefix = s.pathPrefix + "/"
		}
	}
	items := make([]core.ObjectMeta, 0)
	for obj := range s.client.ListObjects(ctx, s.bucket, minio.ListObjectsOptions{
		Prefix:    fullPrefix,
		Recursive: true,
	}) {
		if obj.Err != nil {
			return items, obj.Err
		}
		if strings.HasSuffix(obj.Key, "/") {
			continue
		}
		ct := obj.ContentType
		if ct == "" {
			ct = mime.TypeByExtension(filepath.Ext(obj.Key))
			if ct == "" {
				ct = "application/octet-stream"
			}
		}
		items = append(items, core.ObjectMeta{
			Key:          s.stripPrefix(obj.Key),
			Size:         obj.Size,
			ContentType:  ct,
			ETag:         strings.Trim(obj.ETag, `"`),
			LastModified: obj.LastModified,
			Provider:     s.provider,
		})
		if len(items) >= maxKeys {
			break
		}
	}
	sort.Slice(items, func(i, j int) bool {
		return items[i].LastModified.After(items[j].LastModified)
	})
	return items, nil
}

func (s *S3ObjectStore) HealthCheck(ctx context.Context) error {
	hCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	return s.ensureBucket(hCtx)
}

// ==================== 2. LOCAL DISK OBJECT STORE (FALLBACK & DEV MODE) ====================

type LocalObjectStore struct {
	root string
}

func NewLocalObjectStore(root string) *LocalObjectStore {
	if strings.TrimSpace(root) == "" {
		root = "/tmp/corpdock-objects"
	}
	_ = os.MkdirAll(root, 0o755)
	return &LocalObjectStore{root: root}
}

func (l *LocalObjectStore) Name() string     { return fmt.Sprintf("local (%s)", l.root) }
func (l *LocalObjectStore) Provider() string { return "local" }

func (l *LocalObjectStore) absPath(key string) (string, string, error) {
	clean, err := SanitizeObjectKey(key)
	if err != nil {
		return "", "", err
	}
	abs := filepath.Join(l.root, filepath.FromSlash(clean))
	rel, err := filepath.Rel(l.root, abs)
	if err != nil || strings.HasPrefix(rel, "..") {
		return "", "", fmt.Errorf("path escape blocked")
	}
	return abs, clean, nil
}

func (l *LocalObjectStore) Put(ctx context.Context, key string, r io.Reader, size int64, contentType string) (core.ObjectMeta, error) {
	abs, clean, err := l.absPath(key)
	if err != nil {
		return core.ObjectMeta{}, err
	}
	if err := os.MkdirAll(filepath.Dir(abs), 0o755); err != nil {
		return core.ObjectMeta{}, err
	}
	f, err := os.Create(abs)
	if err != nil {
		return core.ObjectMeta{}, err
	}
	defer f.Close()
	n, err := io.Copy(f, r)
	if err != nil {
		return core.ObjectMeta{}, err
	}
	if contentType == "" {
		contentType = mime.TypeByExtension(filepath.Ext(clean))
		if contentType == "" {
			contentType = "application/octet-stream"
		}
	}
	return core.ObjectMeta{
		Key:          clean,
		Size:         n,
		ContentType:  contentType,
		LastModified: time.Now().UTC(),
		Provider:     "local",
	}, nil
}

func (l *LocalObjectStore) Get(ctx context.Context, key string) (io.ReadCloser, core.ObjectMeta, error) {
	abs, clean, err := l.absPath(key)
	if err != nil {
		return nil, core.ObjectMeta{}, err
	}
	st, err := os.Stat(abs)
	if err != nil {
		return nil, core.ObjectMeta{}, err
	}
	f, err := os.Open(abs)
	if err != nil {
		return nil, core.ObjectMeta{}, err
	}
	ct := mime.TypeByExtension(filepath.Ext(clean))
	if ct == "" {
		ct = "application/octet-stream"
	}
	return f, core.ObjectMeta{
		Key:          clean,
		Size:         st.Size(),
		ContentType:  ct,
		LastModified: st.ModTime().UTC(),
		Provider:     "local",
	}, nil
}

func (l *LocalObjectStore) Delete(ctx context.Context, key string) error {
	abs, _, err := l.absPath(key)
	if err != nil {
		return err
	}
	if err := os.Remove(abs); err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}

func (l *LocalObjectStore) Stat(ctx context.Context, key string) (core.ObjectMeta, error) {
	abs, clean, err := l.absPath(key)
	if err != nil {
		return core.ObjectMeta{}, err
	}
	st, err := os.Stat(abs)
	if err != nil {
		return core.ObjectMeta{}, err
	}
	ct := mime.TypeByExtension(filepath.Ext(clean))
	if ct == "" {
		ct = "application/octet-stream"
	}
	return core.ObjectMeta{
		Key:          clean,
		Size:         st.Size(),
		ContentType:  ct,
		LastModified: st.ModTime().UTC(),
		Provider:     "local",
	}, nil
}

func (l *LocalObjectStore) List(ctx context.Context, prefix string, maxKeys int) ([]core.ObjectMeta, error) {
	if maxKeys <= 0 {
		maxKeys = 200
	}
	cleanPref := strings.TrimLeft(strings.TrimSpace(prefix), "/")
	items := make([]core.ObjectMeta, 0)
	_ = filepath.WalkDir(l.root, func(p string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		rel, err := filepath.Rel(l.root, p)
		if err != nil {
			return nil
		}
		key := filepath.ToSlash(rel)
		if cleanPref != "" && !strings.HasPrefix(key, cleanPref) {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		ct := mime.TypeByExtension(filepath.Ext(key))
		if ct == "" {
			ct = "application/octet-stream"
		}
		items = append(items, core.ObjectMeta{
			Key:          key,
			Size:         info.Size(),
			ContentType:  ct,
			LastModified: info.ModTime().UTC(),
			Provider:     "local",
		})
		return nil
	})
	sort.Slice(items, func(i, j int) bool {
		return items[i].LastModified.After(items[j].LastModified)
	})
	if len(items) > maxKeys {
		items = items[:maxKeys]
	}
	return items, nil
}

func (l *LocalObjectStore) HealthCheck(ctx context.Context) error {
	return os.MkdirAll(l.root, 0o755)
}

// ==================== 3. DYNAMIC HOT-SWAPPABLE OBJECT STORE + ONE-CLICK MIGRATION ====================

// DynamicObjectStore implements core.ObjectStore with live hot-reloading from PG system_settings.
type DynamicObjectStore struct {
	mu       sync.RWMutex
	cfg      config.Config
	store    *db.Store
	vault    *crypto.Vault
	active   core.ObjectStore
	fallback *LocalObjectStore
	settings ObjectStorageConfig
}

func NewDynamicObjectStore(ctx context.Context, cfg config.Config, store *db.Store, vault *crypto.Vault) *DynamicObjectStore {
	d := &DynamicObjectStore{
		cfg:      cfg,
		store:    store,
		vault:    vault,
		fallback: NewLocalObjectStore(cfg.LocalObjectRoot),
	}
	_ = d.Reload(ctx)
	return d
}

func (d *DynamicObjectStore) defaultSettingsFromEnv() ObjectStorageConfig {
	return ObjectStorageConfig{
		Provider:       d.cfg.StorageProvider,
		Endpoint:       d.cfg.S3Endpoint,
		Region:         d.cfg.S3Region,
		Bucket:         d.cfg.S3Bucket,
		AccessKey:      d.cfg.S3AccessKey,
		UseSSL:         d.cfg.S3UseSSL,
		ForcePathStyle: d.cfg.S3ForcePathStyle,
		LocalRoot:      d.cfg.LocalObjectRoot,
		ConsoleURL:     d.cfg.S3ConsoleURL,
	}
}

func (d *DynamicObjectStore) LoadSettings(ctx context.Context) ObjectStorageConfig {
	def := d.defaultSettingsFromEnv()
	if d.store == nil {
		return def
	}
	var raw json.RawMessage
	if err := d.store.Pool.QueryRow(ctx, `SELECT value FROM system_settings WHERE key='object_storage'`).Scan(&raw); err == nil && len(raw) > 0 {
		var saved ObjectStorageConfig
		if json.Unmarshal(raw, &saved) == nil && saved.Provider != "" {
			if saved.LocalRoot == "" {
				saved.LocalRoot = def.LocalRoot
			}
			if saved.ConsoleURL == "" && saved.Provider == "rustfs" {
				saved.ConsoleURL = def.ConsoleURL
			}
			// Keep Docker env endpoint/credentials if DB still has seeded defaults without custom encrypted secret
			if saved.Provider == "rustfs" && saved.SecretKeyEnc == "" {
				if saved.Endpoint == "rustfs:9000" && d.cfg.S3Endpoint != "" {
					saved.Endpoint = d.cfg.S3Endpoint
				}
				if saved.AccessKey == "" {
					saved.AccessKey = d.cfg.S3AccessKey
				}
			}
			return saved
		}
	}
	return def
}

func (d *DynamicObjectStore) ResolveSecretKey(cfg ObjectStorageConfig) string {
	if strings.TrimSpace(cfg.SecretKeyPlain) != "" {
		return strings.TrimSpace(cfg.SecretKeyPlain)
	}
	if cfg.SecretKeyEnc != "" && d.vault != nil {
		if dec, err := d.vault.Decrypt(cfg.SecretKeyEnc); err == nil && dec != "" {
			return dec
		}
	}
	// Fallback to container env secret for built-in RustFS / MinIO default deployment
	if cfg.Provider == "rustfs" || cfg.Provider == "minio" || cfg.Provider == d.cfg.StorageProvider {
		return d.cfg.S3SecretKey
	}
	return ""
}

// maxObjectPutBytes caps single-object buffered writes in DynamicObjectStore.Put to protect server RAM.
const maxObjectPutBytes = 128 << 20

// ValidateObjectStorageConfig enforces SSRF, path-boundary, and URL-scheme checks on object storage settings
// before persisting, probing, or migrating objects.
func ValidateObjectStorageConfig(cfg ObjectStorageConfig, builtInS3Endpoint, defaultLocalRoot string) error {
	if pp := strings.TrimSpace(cfg.PathPrefix); pp != "" {
		if strings.HasPrefix(pp, "/") || strings.Contains(pp, "..") || strings.Contains(pp, "\\") {
			return fmt.Errorf("path_prefix 必须是相对路径且不能包含 .. 或反斜杠")
		}
	}
	if cu := strings.TrimSpace(cfg.ConsoleURL); cu != "" {
		low := strings.ToLower(cu)
		if !strings.HasPrefix(low, "http://") && !strings.HasPrefix(low, "https://") {
			return fmt.Errorf("console_url 仅支持 http:// 或 https:// 协议")
		}
	}
	prov := strings.ToLower(strings.TrimSpace(cfg.Provider))
	if prov == "" || prov == "local" {
		root := strings.TrimSpace(cfg.LocalRoot)
		if root == "" {
			return nil
		}
		clean := filepath.Clean(root)
		if !filepath.IsAbs(clean) || strings.Contains(root, "..") {
			return fmt.Errorf("local_root 必须是绝对路径且不能包含 ..")
		}
		allowedBases := []string{"/tmp/corpdock", "/data/corpdock", "/var/lib/corpdock"}
		if defClean := filepath.Clean(strings.TrimSpace(defaultLocalRoot)); defClean != "" && defClean != "." && filepath.IsAbs(defClean) {
			allowedBases = append(allowedBases, defClean)
		}
		allowed := false
		for _, base := range allowedBases {
			if clean == base || strings.HasPrefix(clean, base+string(filepath.Separator)) {
				allowed = true
				break
			}
		}
		if !allowed {
			return fmt.Errorf("安全边界拦截：local_root %q 必须位于允许的 CorpDock 数据目录内（如 /tmp/corpdock-objects 或 /data/corpdock）", clean)
		}
		return nil
	}

	ep, ssl := NormalizeS3Endpoint(cfg.Endpoint, cfg.UseSSL)
	if ep == "" {
		return fmt.Errorf("对象存储 endpoint 不能为空")
	}
	if strings.ContainsAny(ep, " \t\r\n@") {
		return fmt.Errorf("非法对象存储 endpoint 格式")
	}
	// Built-in local S3 containers (rustfs / minio) are permitted for their configured compose endpoint,
	// while still rejecting cloud metadata and unrelated internal services.
	builtInNorm, _ := NormalizeS3Endpoint(builtInS3Endpoint, false)
	if (prov == "rustfs" || prov == "minio") &&
		(strings.EqualFold(ep, builtInNorm) || strings.EqualFold(ep, "rustfs:9000") || strings.EqualFold(ep, "minio:9000")) {
		return nil
	}
	scheme := "http://"
	if ssl {
		scheme = "https://"
	}
	if err := security.ValidateServiceEndpointURL(scheme + ep); err != nil {
		return err
	}
	return nil
}

// ValidateConfig validates an ObjectStorageConfig against this DynamicObjectStore's configured defaults.
func (d *DynamicObjectStore) ValidateConfig(cfg ObjectStorageConfig) error {
	builtInEP := ""
	defLocal := ""
	if d != nil {
		builtInEP = d.cfg.S3Endpoint
		defLocal = d.cfg.LocalObjectRoot
	}
	return ValidateObjectStorageConfig(cfg, builtInEP, defLocal)
}

func (d *DynamicObjectStore) BuildStore(cfg ObjectStorageConfig) (core.ObjectStore, error) {
	if cfg.Provider == "" || cfg.Provider == "local" {
		root := cfg.LocalRoot
		if root == "" {
			root = d.cfg.LocalObjectRoot
		}
		return NewLocalObjectStore(root), nil
	}
	secret := d.ResolveSecretKey(cfg)
	return NewS3ObjectStore(cfg, secret)
}

func (d *DynamicObjectStore) Reload(ctx context.Context) error {
	cfg := d.LoadSettings(ctx)
	st, err := d.BuildStore(cfg)
	d.mu.Lock()
	defer d.mu.Unlock()
	d.settings = cfg
	if err != nil {
		d.active = d.fallback
		return err
	}
	d.active = st
	return nil
}

func (d *DynamicObjectStore) ActiveConfig() ObjectStorageConfig {
	d.mu.RLock()
	defer d.mu.RUnlock()
	return d.settings
}

func (d *DynamicObjectStore) current() core.ObjectStore {
	d.mu.RLock()
	st := d.active
	d.mu.RUnlock()
	if st == nil {
		return d.fallback
	}
	return st
}

func (d *DynamicObjectStore) Name() string     { return d.current().Name() }
func (d *DynamicObjectStore) Provider() string { return d.current().Provider() }

func (d *DynamicObjectStore) Put(ctx context.Context, key string, r io.Reader, size int64, contentType string) (core.ObjectMeta, error) {
	data, err := io.ReadAll(io.LimitReader(r, maxObjectPutBytes+1))
	if err != nil {
		return core.ObjectMeta{}, err
	}
	if int64(len(data)) > maxObjectPutBytes {
		return core.ObjectMeta{}, fmt.Errorf("object size exceeds %d MiB safety limit", maxObjectPutBytes>>20)
	}
	meta, err := d.current().Put(ctx, key, bytes.NewReader(data), int64(len(data)), contentType)
	if err != nil && d.current().Provider() != "local" {
		// Graceful fallback to local disk if S3 endpoint is temporarily down so user uploads never fail silently
		fbMeta, fbErr := d.fallback.Put(ctx, key, bytes.NewReader(data), int64(len(data)), contentType)
		if fbErr == nil {
			return fbMeta, nil
		}
		return core.ObjectMeta{}, err
	}
	return meta, err
}

func (d *DynamicObjectStore) Get(ctx context.Context, key string) (io.ReadCloser, core.ObjectMeta, error) {
	rc, meta, err := d.current().Get(ctx, key)
	if err == nil {
		return rc, meta, nil
	}
	if d.current().Provider() != "local" {
		if rc2, meta2, err2 := d.fallback.Get(ctx, key); err2 == nil {
			return rc2, meta2, nil
		}
	}
	return nil, core.ObjectMeta{}, err
}

func (d *DynamicObjectStore) Delete(ctx context.Context, key string) error {
	err := d.current().Delete(ctx, key)
	_ = d.fallback.Delete(ctx, key)
	return err
}

func (d *DynamicObjectStore) List(ctx context.Context, prefix string, maxKeys int) ([]core.ObjectMeta, error) {
	return d.current().List(ctx, prefix, maxKeys)
}

func (d *DynamicObjectStore) Stat(ctx context.Context, key string) (core.ObjectMeta, error) {
	meta, err := d.current().Stat(ctx, key)
	if err == nil {
		return meta, nil
	}
	if d.current().Provider() != "local" {
		if m2, err2 := d.fallback.Stat(ctx, key); err2 == nil {
			return m2, nil
		}
	}
	return core.ObjectMeta{}, err
}

func (d *DynamicObjectStore) HealthCheck(ctx context.Context) error {
	return d.current().HealthCheck(ctx)
}

// ProbeObjectStore executes a real Put -> Stat -> Get -> Delete round-trip probe against any candidate ObjectStore.
func ProbeObjectStore(ctx context.Context, st core.ObjectStore) (int64, error) {
	start := time.Now()
	pCtx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()

	if err := st.HealthCheck(pCtx); err != nil {
		return time.Since(start).Milliseconds(), fmt.Errorf("健康检查失败: %w", err)
	}
	probeKey := fmt.Sprintf("_health/probe-%d.txt", time.Now().UnixNano())
	payload := []byte("corpdock-s3-probe-ok")
	if _, err := st.Put(pCtx, probeKey, bytes.NewReader(payload), int64(len(payload)), "text/plain"); err != nil {
		return time.Since(start).Milliseconds(), fmt.Errorf("写入测试对象失败: %w", err)
	}
	rc, _, err := st.Get(pCtx, probeKey)
	if err != nil {
		_ = st.Delete(pCtx, probeKey)
		return time.Since(start).Milliseconds(), fmt.Errorf("读取测试对象失败: %w", err)
	}
	got, _ := io.ReadAll(rc)
	_ = rc.Close()
	_ = st.Delete(pCtx, probeKey)
	if string(got) != string(payload) {
		return time.Since(start).Milliseconds(), fmt.Errorf("读写一致性校验不匹配")
	}
	return time.Since(start).Milliseconds(), nil
}

// MigrationReport summarizes a one-click cross-provider migration (e.g. RustFS -> Aliyun OSS / AWS S3).
type MigrationReport struct {
	SourceProvider string   `json:"source_provider"`
	TargetProvider string   `json:"target_provider"`
	TotalFound     int      `json:"total_found"`
	MigratedCount  int      `json:"migrated_count"`
	FailedCount    int      `json:"failed_count"`
	BytesCopied    int64    `json:"bytes_copied"`
	Errors         []string `json:"errors,omitempty"`
	DurationMs     int64    `json:"duration_ms"`
}

// MigrateObjects copies all objects matching prefix from src into dst without deleting source objects.
func MigrateObjects(ctx context.Context, src, dst core.ObjectStore, prefix string) (*MigrationReport, error) {
	start := time.Now()
	objs, err := src.List(ctx, prefix, 5000)
	if err != nil {
		return nil, fmt.Errorf("list source objects: %w", err)
	}
	rep := &MigrationReport{
		SourceProvider: src.Provider(),
		TargetProvider: dst.Provider(),
		TotalFound:     len(objs),
	}
	for _, o := range objs {
		if strings.HasPrefix(o.Key, "_health/") {
			continue
		}
		rc, meta, err := src.Get(ctx, o.Key)
		if err != nil {
			rep.FailedCount++
			rep.Errors = append(rep.Errors, fmt.Sprintf("read %s: %v", o.Key, err))
			continue
		}
		data, rErr := io.ReadAll(rc)
		_ = rc.Close()
		if rErr != nil {
			rep.FailedCount++
			rep.Errors = append(rep.Errors, fmt.Sprintf("read body %s: %v", o.Key, rErr))
			continue
		}
		if _, err := dst.Put(ctx, o.Key, bytes.NewReader(data), int64(len(data)), meta.ContentType); err != nil {
			rep.FailedCount++
			rep.Errors = append(rep.Errors, fmt.Sprintf("write %s: %v", o.Key, err))
			continue
		}
		rep.MigratedCount++
		rep.BytesCopied += int64(len(data))
	}
	rep.DurationMs = time.Since(start).Milliseconds()
	return rep, nil
}
