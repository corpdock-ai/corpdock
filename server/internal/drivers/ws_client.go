package drivers

import (
	"bufio"
	"context"
	"crypto/rand"
	"crypto/sha1"
	"crypto/tls"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

const wsMagicGUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

// wsOpcode represents RFC 6455 frame opcodes.
const (
	wsOpContinuation = 0x0
	wsOpText         = 0x1
	wsOpBinary       = 0x2
	wsOpClose        = 0x8
	wsOpPing         = 0x9
	wsOpPong         = 0xA
)

// simpleWSConn is a lightweight, zero-dependency RFC 6455 WebSocket client connection
// shared by the native CDP headless-browser driver and IM outbound long-connection manager.
type simpleWSConn struct {
	conn    net.Conn
	br      *bufio.Reader
	writeMu sync.Mutex
	closed  bool
	closeMu sync.Mutex
}

func dialSimpleWS(ctx context.Context, rawURL string) (*simpleWSConn, error) {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return nil, fmt.Errorf("invalid websocket url: %w", err)
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "ws" && scheme != "wss" {
		return nil, fmt.Errorf("unsupported websocket scheme %q", u.Scheme)
	}
	hostPort := u.Host
	if !strings.Contains(hostPort, ":") {
		if scheme == "wss" {
			hostPort += ":443"
		} else {
			hostPort += ":80"
		}
	}

	dialer := &net.Dialer{Timeout: 10 * time.Second}
	var conn net.Conn
	if scheme == "wss" {
		tlsDialer := &tls.Dialer{
			NetDialer: dialer,
			Config:    &tls.Config{ServerName: u.Hostname(), MinVersion: tls.VersionTLS12},
		}
		conn, err = tlsDialer.DialContext(ctx, "tcp", hostPort)
	} else {
		conn, err = dialer.DialContext(ctx, "tcp", hostPort)
	}
	if err != nil {
		return nil, fmt.Errorf("ws dial %s: %w", u.Host, err)
	}

	if dl, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(dl)
	} else {
		_ = conn.SetDeadline(time.Now().Add(10 * time.Second))
	}

	keyBytes := make([]byte, 16)
	if _, err := rand.Read(keyBytes); err != nil {
		_ = conn.Close()
		return nil, err
	}
	secKey := base64.StdEncoding.EncodeToString(keyBytes)

	reqURI := u.RequestURI()
	if reqURI == "" {
		reqURI = "/"
	}
	reqBuf := fmt.Sprintf(
		"GET %s HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n\r\n",
		reqURI, u.Host, secKey,
	)
	if _, err := conn.Write([]byte(reqBuf)); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("ws handshake write: %w", err)
	}

	br := bufio.NewReaderSize(conn, 64*1024)
	resp, err := http.ReadResponse(br, &http.Request{Method: http.MethodGet})
	if err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("ws handshake read: %w", err)
	}
	if resp.StatusCode != http.StatusSwitchingProtocols {
		_ = conn.Close()
		return nil, fmt.Errorf("ws handshake failed: HTTP %d", resp.StatusCode)
	}
	expectedAcceptSum := sha1.Sum([]byte(secKey + wsMagicGUID))
	expectedAccept := base64.StdEncoding.EncodeToString(expectedAcceptSum[:])
	if strings.TrimSpace(resp.Header.Get("Sec-WebSocket-Accept")) != expectedAccept {
		_ = conn.Close()
		return nil, errors.New("ws handshake invalid Sec-WebSocket-Accept")
	}

	// Clear handshake deadline; callers set read/write deadlines as needed.
	_ = conn.SetDeadline(time.Time{})
	return &simpleWSConn{conn: conn, br: br}, nil
}

func (c *simpleWSConn) Close() error {
	c.closeMu.Lock()
	if c.closed {
		c.closeMu.Unlock()
		return nil
	}
	c.closed = true
	c.closeMu.Unlock()
	_ = c.writeFrame(wsOpClose, nil)
	return c.conn.Close()
}

func (c *simpleWSConn) SetReadDeadline(t time.Time) error {
	return c.conn.SetReadDeadline(t)
}

func (c *simpleWSConn) WriteText(payload []byte) error {
	return c.writeFrame(wsOpText, payload)
}

func (c *simpleWSConn) WritePing(payload []byte) error {
	return c.writeFrame(wsOpPing, payload)
}

func (c *simpleWSConn) WritePong(payload []byte) error {
	return c.writeFrame(wsOpPong, payload)
}

// writeFrame writes a client-to-server masked RFC 6455 frame.
func (c *simpleWSConn) writeFrame(opcode byte, payload []byte) error {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()

	var maskKey [4]byte
	if _, err := rand.Read(maskKey[:]); err != nil {
		return err
	}
	n := len(payload)
	header := make([]byte, 0, 14)
	header = append(header, 0x80|(opcode&0x0F))
	switch {
	case n < 126:
		header = append(header, 0x80|byte(n))
	case n <= 65535:
		header = append(header, 0x80|126, byte(n>>8), byte(n))
	default:
		header = append(header, 0x80|127,
			byte(uint64(n)>>56), byte(uint64(n)>>48), byte(uint64(n)>>40), byte(uint64(n)>>32),
			byte(uint64(n)>>24), byte(uint64(n)>>16), byte(uint64(n)>>8), byte(n),
		)
	}
	header = append(header, maskKey[0], maskKey[1], maskKey[2], maskKey[3])

	masked := make([]byte, n)
	for i := 0; i < n; i++ {
		masked[i] = payload[i] ^ maskKey[i%4]
	}
	_ = c.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
	if _, err := c.conn.Write(header); err != nil {
		return err
	}
	if n > 0 {
		if _, err := c.conn.Write(masked); err != nil {
			return err
		}
	}
	return nil
}

// ReadMessage reads a complete WebSocket frame (reassembling fragmented text/binary messages
// and automatically replying to Ping control frames with Pong).
func (c *simpleWSConn) ReadMessage(maxBytes int64) (opcode byte, payload []byte, err error) {
	if maxBytes <= 0 {
		maxBytes = 8 << 20
	}
	var assembled []byte
	var msgOp byte
	for {
		var hdr [2]byte
		if _, err := io.ReadFull(c.br, hdr[:]); err != nil {
			return 0, nil, err
		}
		fin := (hdr[0] & 0x80) != 0
		op := hdr[0] & 0x0F
		masked := (hdr[1] & 0x80) != 0
		plen := uint64(hdr[1] & 0x7F)
		switch plen {
		case 126:
			var ext [2]byte
			if _, err := io.ReadFull(c.br, ext[:]); err != nil {
				return 0, nil, err
			}
			plen = uint64(binary.BigEndian.Uint16(ext[:]))
		case 127:
			var ext [8]byte
			if _, err := io.ReadFull(c.br, ext[:]); err != nil {
				return 0, nil, err
			}
			plen = binary.BigEndian.Uint64(ext[:])
		}
		if int64(plen) > maxBytes || int64(len(assembled))+int64(plen) > maxBytes {
			return 0, nil, fmt.Errorf("ws frame exceeds max size (%d bytes)", maxBytes)
		}
		var maskKey [4]byte
		if masked {
			if _, err := io.ReadFull(c.br, maskKey[:]); err != nil {
				return 0, nil, err
			}
		}
		buf := make([]byte, plen)
		if plen > 0 {
			if _, err := io.ReadFull(c.br, buf); err != nil {
				return 0, nil, err
			}
			if masked {
				for i := range buf {
					buf[i] ^= maskKey[i%4]
				}
			}
		}

		// Control frames may be interleaved with fragmented messages.
		switch op {
		case wsOpPing:
			_ = c.WritePong(buf)
			return wsOpPing, buf, nil
		case wsOpPong:
			return wsOpPong, buf, nil
		case wsOpClose:
			return wsOpClose, buf, io.EOF
		}

		if op != wsOpContinuation {
			msgOp = op
		}
		assembled = append(assembled, buf...)
		if fin {
			return msgOp, assembled, nil
		}
	}
}
