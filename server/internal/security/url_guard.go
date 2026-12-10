package security

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

var (
	_, cgnatNet, _      = net.ParseCIDR("100.64.0.0/10")
	_, benchmarkNet, _  = net.ParseCIDR("198.18.0.0/15")
	_, carrierIPv6, _   = net.ParseCIDR("fc00::/7")
	_, linkLocalIPv6, _ = net.ParseCIDR("fe80::/10")
)

// IsRestrictedIP returns true if ip is loopback, RFC1918 private, link-local (AWS/GCP metadata 169.254.169.254),
// CGNAT, multicast, unspecified, or IPv4-mapped private IPv6.
func IsRestrictedIP(ip net.IP) bool {
	if ip == nil {
		return true
	}
	if v4 := ip.To4(); v4 != nil {
		ip = v4
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified() {
		return true
	}
	if cgnatNet != nil && cgnatNet.Contains(ip) {
		return true
	}
	if benchmarkNet != nil && benchmarkNet.Contains(ip) {
		return true
	}
	if carrierIPv6 != nil && carrierIPv6.Contains(ip) {
		return true
	}
	if linkLocalIPv6 != nil && linkLocalIPv6.Contains(ip) {
		return true
	}
	return false
}

// ValidateExternalURL enforces http/https scheme and blocks internal/private/metadata targets (SSRF guard).
func ValidateExternalURL(ctx context.Context, rawURL string, allowPrivate bool) error {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return fmt.Errorf("非法 URL: %w", err)
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return fmt.Errorf("SSRF 防护拦截：仅允许 http/https 协议，拒绝 %q", u.Scheme)
	}
	host := strings.TrimRight(strings.ToLower(strings.TrimSpace(u.Hostname())), ".")
	if host == "" {
		return fmt.Errorf("SSRF 防护拦截：缺少目标主机名")
	}
	if allowPrivate {
		return nil
	}

	if host == "localhost" || strings.HasSuffix(host, ".localhost") ||
		strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".internal") ||
		host == "metadata.google.internal" || host == "host.docker.internal" ||
		host == "postgres" || host == "corpdock-postgres" || host == "corpdock-server" ||
		host == "corpdock-web" || host == "rustfs" || host == "corpdock-rustfs" ||
		host == "docreader" || host == "corpdock-docreader" ||
		host == "searxng" || host == "corpdock-searxng" || host == "redis" {
		return fmt.Errorf("SSRF 防护拦截：禁止访问内网或本机主机 %q", host)
	}

	if ip := net.ParseIP(host); ip != nil {
		if IsRestrictedIP(ip) {
			return fmt.Errorf("SSRF 防护拦截：禁止访问内网/保留 IP %s", ip.String())
		}
		return nil
	}

	resolveCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	addrs, err := net.DefaultResolver.LookupIPAddr(resolveCtx, host)
	if err != nil {
		return fmt.Errorf("域名解析失败 (%s): %w", host, err)
	}
	if len(addrs) == 0 {
		return fmt.Errorf("域名无有效解析记录: %s", host)
	}
	for _, a := range addrs {
		if IsRestrictedIP(a.IP) {
			return fmt.Errorf("SSRF 防护拦截：域名 %s 解析到了内网/保留 IP %s", host, a.IP.String())
		}
	}
	return nil
}

// ValidateServiceEndpointURL validates admin-configured plugin endpoints (such as self-hosted RAGFlow or vLLM Rerank):
// it allows enterprise LAN/self-hosted hosts while ALWAYS blocking non-http(s) schemes and cloud metadata services
// (AWS/GCP/Azure 169.254.169.254, Alibaba Cloud 100.100.100.200, metadata.google.internal, link-local ranges).
func ValidateServiceEndpointURL(rawURL string) error {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return fmt.Errorf("非法服务地址: %w", err)
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return fmt.Errorf("SSRF 防护拦截：仅允许 http/https 协议，拒绝 %q", u.Scheme)
	}
	host := strings.TrimRight(strings.ToLower(strings.TrimSpace(u.Hostname())), ".")
	if host == "" {
		return fmt.Errorf("SSRF 防护拦截：缺少目标主机名")
	}
	if host == "metadata.google.internal" || host == "metadata.azure.internal" || host == "metadata" ||
		host == "169.254.169.254" || host == "100.100.100.200" {
		return fmt.Errorf("SSRF 防护拦截：禁止访问云厂商元数据服务 %q", host)
	}
	if host == "postgres" || host == "corpdock-postgres" ||
		host == "rustfs" || host == "corpdock-rustfs" ||
		host == "docreader" || host == "corpdock-docreader" ||
		host == "corpdock-server" || host == "corpdock-web" {
		return fmt.Errorf("SSRF 防护拦截：禁止外部连接器或插件探针访问平台内部基础设施容器 %q", host)
	}
	if ip := net.ParseIP(host); ip != nil {
		if v4 := ip.To4(); v4 != nil {
			ip = v4
		}
		if ip.String() == "169.254.169.254" || ip.String() == "100.100.100.200" {
			return fmt.Errorf("SSRF 防护拦截：禁止访问云厂商元数据 IP %s", ip.String())
		}
		if ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified() {
			return fmt.Errorf("SSRF 防护拦截：禁止访问链路本地/保留地址 %s", ip.String())
		}
		if linkLocalIPv6 != nil && linkLocalIPv6.Contains(ip) {
			return fmt.Errorf("SSRF 防护拦截：禁止访问 IPv6 链路本地地址 %s", ip.String())
		}
	}
	return nil
}

// NewSafeHTTPClient returns an http.Client hardened against SSRF, DNS rebinding, and redirect bypasses.
func NewSafeHTTPClient(timeout time.Duration, allowPrivate bool) *http.Client {
	if !allowPrivate && strings.EqualFold(os.Getenv("CORPDOCK_ALLOW_PRIVATE_FETCH"), "true") {
		allowPrivate = true
	}
	dialer := &net.Dialer{Timeout: 8 * time.Second, KeepAlive: 15 * time.Second}
	transport := &http.Transport{
		Proxy: nil, // ignore proxy env bypasses for untrusted agent fetches
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			if !allowPrivate {
				addrs, err := net.DefaultResolver.LookupIPAddr(ctx, host)
				if err != nil {
					return nil, err
				}
				var safeIP string
				for _, a := range addrs {
					if IsRestrictedIP(a.IP) {
						return nil, fmt.Errorf("SSRF 防护拦截(建连期)：拒绝连接内网 IP %s (%s)", a.IP.String(), host)
					}
					if safeIP == "" {
						safeIP = a.IP.String()
					}
				}
				if safeIP == "" {
					return nil, fmt.Errorf("无可用公网 IP: %s", host)
				}
				return dialer.DialContext(ctx, network, net.JoinHostPort(safeIP, port))
			}
			return dialer.DialContext(ctx, network, addr)
		},
	}

	return &http.Client{
		Timeout:   timeout,
		Transport: transport,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return fmt.Errorf("重定向次数超过安全上限 (5)")
			}
			return ValidateExternalURL(req.Context(), req.URL.String(), allowPrivate)
		},
	}
}
