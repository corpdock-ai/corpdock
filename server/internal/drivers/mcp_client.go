package drivers

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/cloudwego/eino/schema"
)

var mcpSharedHTTPClient = &http.Client{
	Timeout: 35 * time.Second,
	Transport: &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: (&net.Dialer{
			Timeout:   5 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          32,
		MaxIdleConnsPerHost:   16,
		IdleConnTimeout:       60 * time.Second,
		TLSHandshakeTimeout:   5 * time.Second,
		ResponseHeaderTimeout: 30 * time.Second,
	},
}

// MCPToolDesc describes a single tool discovered from a remote MCP server via tools/list.
type MCPToolDesc struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	InputSchema map[string]any `json:"inputSchema"`
}

// MCPClient implements a standard Streamable HTTP MCP JSON-RPC 2.0 client (Protocol 2025-03-26).
// It seamlessly handles both application/json and text/event-stream SSE responses.
type MCPClient struct {
	Endpoint    string
	AuthToken   string
	SessionID   string
	HTTP        *http.Client
	initialized bool
}

func NewMCPClient(endpoint, authToken string) *MCPClient {
	return &MCPClient{
		Endpoint:  strings.TrimSpace(endpoint),
		AuthToken: strings.TrimSpace(authToken),
		HTTP:      mcpSharedHTTPClient,
	}
}

type rpcEnvelope struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      int             `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  any             `json:"params,omitempty"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   *struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	} `json:"error,omitempty"`
}

func (c *MCPClient) callRPC(ctx context.Context, id int, method string, params any) (json.RawMessage, error) {
	if c.Endpoint == "" {
		return nil, fmt.Errorf("empty MCP endpoint")
	}
	payload, err := json.Marshal(rpcEnvelope{
		JSONRPC: "2.0",
		ID:      id,
		Method:  method,
		Params:  params,
	})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.Endpoint, bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	if c.AuthToken != "" {
		if strings.HasPrefix(strings.ToLower(c.AuthToken), "bearer ") {
			req.Header.Set("Authorization", c.AuthToken)
		} else {
			req.Header.Set("Authorization", "Bearer "+c.AuthToken)
		}
	}
	if c.SessionID != "" {
		req.Header.Set("Mcp-Session-Id", c.SessionID)
	}

	resp, err := c.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if sid := resp.Header.Get("Mcp-Session-Id"); sid != "" {
		c.SessionID = sid
	}
	if resp.StatusCode >= 300 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return nil, fmt.Errorf("MCP HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(b)))
	}

	ct := strings.ToLower(resp.Header.Get("Content-Type"))
	var rawJSON []byte
	if strings.Contains(ct, "text/event-stream") {
		sc := bufio.NewScanner(resp.Body)
		sc.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
		for sc.Scan() {
			line := sc.Text()
			if strings.HasPrefix(line, "data:") {
				data := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
				if data != "" && strings.HasPrefix(data, "{") {
					var probe rpcEnvelope
					if json.Unmarshal([]byte(data), &probe) == nil && (len(probe.Result) > 0 || probe.Error != nil) {
						rawJSON = []byte(data)
						break
					}
				}
			}
		}
		if len(rawJSON) == 0 {
			return nil, fmt.Errorf("no JSON-RPC payload in MCP SSE stream")
		}
	} else {
		rawJSON, err = io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
		if err != nil {
			return nil, err
		}
	}

	var env rpcEnvelope
	if err := json.Unmarshal(rawJSON, &env); err != nil {
		return nil, fmt.Errorf("decode MCP JSON-RPC: %w", err)
	}
	if env.Error != nil {
		return nil, fmt.Errorf("MCP error %d: %s", env.Error.Code, env.Error.Message)
	}
	return env.Result, nil
}

// Initialize performs the standard MCP handshake.
func (c *MCPClient) Initialize(ctx context.Context) (string, error) {
	res, err := c.callRPC(ctx, 1, "initialize", map[string]any{
		"protocolVersion": "2025-03-26",
		"capabilities":    map[string]any{},
		"clientInfo":      map[string]string{"name": "corpdock", "version": "0.3.0"},
	})
	if err != nil {
		return "", err
	}
	c.initialized = true
	var initRes struct {
		ServerInfo struct {
			Name    string `json:"name"`
			Version string `json:"version"`
		} `json:"serverInfo"`
	}
	_ = json.Unmarshal(res, &initRes)
	if initRes.ServerInfo.Name != "" {
		return fmt.Sprintf("%s %s", initRes.ServerInfo.Name, initRes.ServerInfo.Version), nil
	}
	return "mcp-server", nil
}

// ListTools queries the MCP server for all live tools and their input JSON Schemas.
func (c *MCPClient) ListTools(ctx context.Context) ([]MCPToolDesc, error) {
	if !c.initialized {
		_, _ = c.Initialize(ctx)
	}
	res, err := c.callRPC(ctx, 2, "tools/list", map[string]any{})
	if err != nil {
		return nil, err
	}
	var parsed struct {
		Tools []MCPToolDesc `json:"tools"`
	}
	if err := json.Unmarshal(res, &parsed); err != nil {
		return nil, err
	}
	return parsed.Tools, nil
}

// CallTool invokes a remote MCP tool with JSON arguments and flattens text/JSON content blocks.
func (c *MCPClient) CallTool(ctx context.Context, toolName string, arguments map[string]any) (string, error) {
	if !c.initialized {
		_, _ = c.Initialize(ctx)
	}
	if arguments == nil {
		arguments = map[string]any{}
	}
	res, err := c.callRPC(ctx, 3, "tools/call", map[string]any{
		"name":      toolName,
		"arguments": arguments,
	})
	if err != nil {
		return "", err
	}
	var parsed struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
		IsError bool `json:"isError"`
	}
	if err := json.Unmarshal(res, &parsed); err != nil {
		return string(res), nil
	}
	var parts []string
	for _, blk := range parsed.Content {
		if blk.Text != "" {
			parts = append(parts, blk.Text)
		}
	}
	out := strings.Join(parts, "\n")
	if out == "" {
		out = string(res)
	}
	if parsed.IsError {
		return out, fmt.Errorf("MCP tool returned error: %s", out)
	}
	return out, nil
}

// ToEinoToolInfo converts an MCP JSON Schema tool definition into a CloudWeGo Eino ToolInfo.
func MCPToolToEinoInfo(exposedName, connectorName string, td MCPToolDesc) *schema.ToolInfo {
	params := map[string]*schema.ParameterInfo{}
	reqSet := map[string]bool{}
	if reqs, ok := td.InputSchema["required"].([]any); ok {
		for _, r := range reqs {
			if s, ok := r.(string); ok {
				reqSet[s] = true
			}
		}
	}
	if props, ok := td.InputSchema["properties"].(map[string]any); ok {
		for k, raw := range props {
			pm, ok := raw.(map[string]any)
			if !ok {
				continue
			}
			desc, _ := pm["description"].(string)
			typStr, _ := pm["type"].(string)
			dt := schema.String
			switch typStr {
			case "integer":
				dt = schema.Integer
			case "number":
				dt = schema.Number
			case "boolean":
				dt = schema.Boolean
			case "array":
				dt = schema.Array
			case "object":
				dt = schema.Object
			}
			pi := &schema.ParameterInfo{
				Type:     dt,
				Desc:     desc,
				Required: reqSet[k],
			}
			if dt == schema.Array {
				pi.ElemInfo = &schema.ParameterInfo{Type: schema.String}
			}
			params[k] = pi
		}
	}
	desc := td.Description
	if desc == "" {
		desc = fmt.Sprintf("MCP 工具 %s", td.Name)
	}
	return &schema.ToolInfo{
		Name:        exposedName,
		Desc:        fmt.Sprintf("[MCP:%s] %s", connectorName, desc),
		ParamsOneOf: schema.NewParamsOneOfByParams(params),
	}
}
