package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"encoding/base64"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"vpn/internal/db"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/curve25519"
)

type wgEnv struct {
	ServerPublicKey string
	Endpoint        string
	DNS             string
	AllowedIPs      string
	NetworkCIDR     string
}

func loadWgEnv() (wgEnv, error) {
	e := wgEnv{
		ServerPublicKey: os.Getenv("WG_SERVER_PUBLIC_KEY"),
		Endpoint:        os.Getenv("WG_ENDPOINT"),
		DNS:             os.Getenv("WG_DNS"),
		AllowedIPs:      os.Getenv("WG_ALLOWED_IPS"),
		NetworkCIDR:     os.Getenv("WG_NETWORK"),
	}
	if e.ServerPublicKey == "" || e.Endpoint == "" || e.DNS == "" || e.AllowedIPs == "" || e.NetworkCIDR == "" {
		return wgEnv{}, errors.New("missing WG_* env vars (WG_SERVER_PUBLIC_KEY, WG_ENDPOINT, WG_DNS, WG_ALLOWED_IPS, WG_NETWORK)")
	}
	return e, nil
}

func genWgKeypair() (privateKeyB64 string, publicKeyB64 string, err error) {
	priv := make([]byte, 32)
	if _, err := rand.Read(priv); err != nil {
		return "", "", err
	}
	// Clamp for X25519
	priv[0] &= 248
	priv[31] = (priv[31] & 127) | 64

	pub, err := curve25519.X25519(priv, curve25519.Basepoint)
	if err != nil {
		return "", "", err
	}
	return base64.StdEncoding.EncodeToString(priv), base64.StdEncoding.EncodeToString(pub), nil
}

func allocTunnelIP(networkCIDR string, existingCount int64) (string, error) {
	ip, ipNet, err := net.ParseCIDR(networkCIDR)
	if err != nil {
		return "", fmt.Errorf("invalid WG_NETWORK: %w", err)
	}
	ip4 := ip.To4()
	if ip4 == nil {
		return "", fmt.Errorf("WG_NETWORK must be IPv4 CIDR, got: %s", networkCIDR)
	}
	ones, bits := ipNet.Mask.Size()
	if bits != 32 || ones > 30 {
		return "", fmt.Errorf("WG_NETWORK too small for allocation: %s", networkCIDR)
	}
	// Reserve: .0 network, .1 server. Start clients from .2
	offset := int(existingCount) + 2
	client := make(net.IP, len(ip4))
	copy(client, ip4)
	client[3] = byte(int(client[3]) + offset)
	if !ipNet.Contains(client) {
		return "", fmt.Errorf("WG_NETWORK out of IPs: %s", networkCIDR)
	}
	return fmt.Sprintf("%s/32", client.String()), nil
}

func buildClientConfig(privKey, tunnelIP string, env wgEnv) string {
	return fmt.Sprintf(
		"[Interface]\nPrivateKey = %s\nAddress = %s\nDNS = %s\n\n[Peer]\nPublicKey = %s\nEndpoint = %s\nAllowedIPs = %s\n",
		privKey,
		tunnelIP,
		env.DNS,
		env.ServerPublicKey,
		env.Endpoint,
		env.AllowedIPs,
	)
}

func main() {
	connStr := os.Getenv("DATABASE_URL")
	if connStr == "" {
		connStr = "postgresql://vpn:vpn_secret@localhost:5432/vpn_db?sslmode=disable"
	}

	ctx := context.Background()
	pool, err := pgxpool.New(ctx, connStr)
	if err != nil {
		log.Fatalf("db: %v", err)
	}
	defer pool.Close()

	if err := pool.Ping(ctx); err != nil {
		log.Fatalf("db ping: %v", err)
	}

	queries := db.New(pool)

	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain")
		w.Write([]byte("VPN Service"))
	})
	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		if err := pool.Ping(r.Context()); err != nil {
			http.Error(w, "db unhealthy", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"status":"ok"}`))
	})

	mux.HandleFunc("/vpn/configs", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var body struct {
			DeviceID string `json:"deviceId"`
			UserID   string `json:"userId"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			http.Error(w, "Invalid JSON", http.StatusBadRequest)
			return
		}
		if body.DeviceID == "" {
			http.Error(w, "deviceId required", http.StatusBadRequest)
			return
		}
		ctx := r.Context()
		key, err := queries.GetVpnKeyByDeviceID(ctx, body.DeviceID)
		if err != nil && err != pgx.ErrNoRows {
			log.Printf("GetVpnKeyByDeviceID: %v", err)
			http.Error(w, "Database error", http.StatusInternalServerError)
			return
		}
		config := ""
		if err == pgx.ErrNoRows {
			env, envErr := loadWgEnv()
			if envErr != nil {
				log.Printf("WG env: %v", envErr)
				http.Error(w, "WireGuard env not configured", http.StatusInternalServerError)
				return
			}

			count, err := queries.CountVpnKeys(ctx)
			if err != nil {
				log.Printf("CountVpnKeys: %v", err)
				http.Error(w, "Database error", http.StatusInternalServerError)
				return
			}

			tunnelIP, err := allocTunnelIP(env.NetworkCIDR, count)
			if err != nil {
				log.Printf("allocTunnelIP: %v", err)
				http.Error(w, "Failed to allocate tunnel IP", http.StatusInternalServerError)
				return
			}

			priv, pub, err := genWgKeypair()
			if err != nil {
				log.Printf("genWgKeypair: %v", err)
				http.Error(w, "Failed to generate keys", http.StatusInternalServerError)
				return
			}

			config = buildClientConfig(priv, tunnelIP, env)

			_, err = queries.CreateVpnKey(ctx, body.DeviceID, pub, priv, tunnelIP, &config)
			if err != nil {
				log.Printf("CreateVpnKey: %v", err)
				http.Error(w, "Failed to create config", http.StatusInternalServerError)
				return
			}
		} else if key.ConfigText != nil {
			config = *key.ConfigText
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"config": config})
	})

	port := os.Getenv("VPN_PORT")
	if port == "" {
		port = "8080"
	}
	srv := &http.Server{Addr: ":" + port, Handler: mux}

	go func() {
		log.Printf("VPN service listening on :%s", port)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("server: %v", err)
		}
	}()

	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Printf("shutdown: %v", err)
	}
}
